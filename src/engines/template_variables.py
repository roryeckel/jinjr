"""Which inputs a chat template reads: jinjr's own analysis, not part of transformers.

transformers never lists a template's variables, so this lives apart from
`transformers_env.py`, which only mirrors transformers. It parses with the same
environment, so every template that renders there also parses here.

The same file runs in the browser (Pyodide) and in the test oracle (CPython).
"""

import json

import jinja2.meta
import jinja2.nodes as nodes

from transformers_env import ENV

# Arguments apply_chat_template always supplies; inputs even when the template reassigns them.
ALWAYS_PASSED = {"messages", "tools", "documents", "add_generation_prompt"}


def _first_uses(node, seen, hidden=frozenset()):
    """Record, per name, whether the template reads it or assigns it first.

    Names in `hidden` are local to the macro being walked (its parameters), so
    their uses say nothing about the name outside it.
    """
    if isinstance(node, nodes.Name):
        if node.name not in hidden:
            seen.setdefault(node.name, node.ctx)
        return
    if isinstance(node, (nodes.Macro, nodes.CallBlock)):
        # A macro definition binds its name, though it is not a Name node. Defaults (and
        # a call block's call) are evaluated where the tag stands; the body runs later,
        # with the parameters bound.
        if isinstance(node, nodes.Macro) and node.name not in hidden:
            seen.setdefault(node.name, "store")
        outer = [*node.defaults, node.call] if isinstance(node, nodes.CallBlock) else node.defaults
        for child in outer:
            _first_uses(child, seen, hidden)
        inner = hidden | {arg.name for arg in node.args}
        for child in node.body:
            _first_uses(child, seen, inner)
        return
    if isinstance(node, nodes.Assign):
        ordered = [node.node, node.target]  # the value is evaluated before the name is bound
    elif isinstance(node, nodes.For):
        ordered = [node.iter, node.target, node.test, *node.body, *node.else_]
    else:
        ordered = node.iter_child_nodes()
    for child in ordered:
        if child is not None:
            _first_uses(child, seen, hidden)


def variables_json(template):
    """Names a template reads but never defines, e.g. messages, tools, enable_thinking.

    Jinja2 also reports a name that is assigned inside one block and read in
    another (`{% if a %}{% set content = ... %}{% endif %}{{ content }}`), and a
    macro defined inside a block and called after it. Those are the template's
    own names, not inputs, so names whose first appearance outside any macro's
    parameters is an assignment or a macro definition are left out.
    """
    try:
        ast = ENV.parse(template)
        names = jinja2.meta.find_undeclared_variables(ast) - set(ENV.globals)
        seen = {}
        _first_uses(ast, seen)
        names = {name for name in names if seen.get(name) != "store" or name in ALWAYS_PASSED}
        return json.dumps({"ok": True, "variables": sorted(names)})
    except Exception as error:  # noqa: BLE001
        return json.dumps({"ok": False, "error": str(error), "line": getattr(error, "lineno", None)})
