"""Which inputs a chat template reads: jinjr's own analysis, not part of transformers.

transformers lists a template's variables only as Jinja2 reports them
(`_get_template_variables`, which processors use to route keyword arguments);
the filtering here is jinjr's own, so it lives apart from `transformers_env.py`,
which only mirrors transformers. It parses with the same
environment, so every template that renders there also parses here.

The same file runs in the browser (Pyodide) and in the test oracle (CPython).
"""

import json

import jinja2.meta
import jinja2.nodes as nodes

from transformers_env import ENV

# Arguments apply_chat_template always supplies; inputs even when the template reassigns them.
ALWAYS_PASSED = {"messages", "tools", "documents", "add_generation_prompt"}


def _first_uses(node, seen):
    """Record, per name, whether the template reads it or assigns it first."""
    if isinstance(node, nodes.Name):
        seen.setdefault(node.name, node.ctx)
        return
    if isinstance(node, (nodes.Macro, nodes.CallBlock)):
        # A macro definition binds its name, though it is not a Name node; a call block's
        # call runs where the tag stands.
        if isinstance(node, nodes.Macro):
            seen.setdefault(node.name, "store")
        else:
            _first_uses(node.call, seen)
        # The defaults and the body run when the macro is called, in a scope of their own:
        # the parameters, and whatever the body sets or defines, are local to it. Only what
        # it reads from outside says anything about the template's own names.
        local = {arg.name: "param" for arg in node.args}
        for child in [*node.defaults, *node.body]:
            _first_uses(child, local)
        for name, ctx in local.items():
            if ctx == "load":
                seen.setdefault(name, "load")
        return
    if isinstance(node, nodes.Assign):
        ordered = [node.node, node.target]  # the value is evaluated before the name is bound
    elif isinstance(node, nodes.For):
        ordered = [node.iter, node.target, node.test, *node.body, *node.else_]
    else:
        ordered = node.iter_child_nodes()
    for child in ordered:
        if child is not None:
            _first_uses(child, seen)


def variables_json(template):
    """Names a template reads but never defines, e.g. messages, tools, enable_thinking.

    Jinja2 also reports a name that is assigned inside one block and read in
    another (`{% if a %}{% set content = ... %}{% endif %}{{ content }}`), and a
    macro defined inside a block and called after it. Those are the template's
    own names, not inputs, so names whose first appearance in the template's
    own scope is an assignment or a macro definition are left out. Names a
    macro binds (its parameters, and what its body sets) belong to the macro.
    """
    try:
        ast = ENV.parse(template)
        names = jinja2.meta.find_undeclared_variables(ast) - set(ENV.globals)
        seen = {}
        _first_uses(ast, seen)
        # An input is read before anything binds it: in the template's own scope, or by a
        # macro that does not bind it itself. Jinja2 also reports names only macros bind.
        names = {name for name in names if seen.get(name) == "load" or name in ALWAYS_PASSED}
        return json.dumps({"ok": True, "variables": sorted(names)})
    except Exception as error:  # noqa: BLE001
        return json.dumps({"ok": False, "error": str(error), "line": getattr(error, "lineno", None)})
