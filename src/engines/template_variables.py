"""Which inputs a chat template reads, and the defaults it gives them: jinjr's own analysis, not part of transformers.

transformers lists a template's variables only as Jinja2 reports them
(`_get_template_variables`, which processors use to route keyword arguments);
the filtering here is jinjr's own, so it lives apart from `transformers_env.py`,
which only mirrors transformers. It parses with the same
environment, so every template that renders there also parses here.

The defaults are observed, not read off the source: the template is rendered with
the current inputs, with each place that can give a default also noting whether the
variable was undefined there and what it got instead.
A default this render did not use is not reported.

The same file runs in the browser (Pyodide) and in the test oracle (CPython).
"""

import json

import jinja2.meta
import jinja2.nodes as nodes
from jinja2 import Undefined
from jinja2.utils import missing
from jinja2.visitor import NodeTransformer

import transformers_env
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


# Instrumented templates compile in this copy of the environment. It carries the function they
# call to note a value, where no template can see it or give it another meaning.
_NOTING_ENV = ENV.overlay()


def _truth(test, name, defined):
    """Whether `test` holds given only that `name` is defined, or is not; None when that does not settle it."""
    if isinstance(test, nodes.Not):
        inner = _truth(test.node, name, defined)
        return None if inner is None else not inner
    if isinstance(test, (nodes.And, nodes.Or)):
        sides = [_truth(test.left, name, defined), _truth(test.right, name, defined)]
        decisive = isinstance(test, nodes.Or)
        if decisive in sides:
            return decisive
        return None if None in sides else not decisive
    if isinstance(test, nodes.Const):
        return bool(test.value)
    if isinstance(test, nodes.Name) and test.name == name:
        return None if defined else False
    if isinstance(test, nodes.Test) and isinstance(test.node, nodes.Name) and test.node.name == name:
        if test.name in ("defined", "undefined"):
            return defined == (test.name == "defined")
        if test.name in ("none", "true", "false") and not defined:
            return False
    return None


def _conditions(test):
    """The parts of a test that `and`, `or` and `not` combine."""
    if isinstance(test, nodes.Not):
        return _conditions(test.node)
    if isinstance(test, (nodes.And, nodes.Or)):
        return _conditions(test.left) + _conditions(test.right)
    return [test]


def _names_read(node):
    return {name.name for name in [node, *node.find_all(nodes.Name)] if isinstance(name, nodes.Name)}


def _because_undefined(test, name, branch):
    """Whether taking `branch` (True: the test held) means it was taken because `name` is undefined."""
    if_defined = _truth(test, name, True)
    if if_defined is not None:
        return if_defined is not branch  # taken either way: `true or x is undefined`
    # `x is undefined or x is none`. With a condition on anything else (`force or x is undefined`),
    # that one may be the reason.
    only_this = all(_names_read(part) == {name} for part in _conditions(test))
    return only_this and _truth(test, name, False) is branch


def _is_missing_input(value, name):
    """Whether `value` is what Jinja2 gives for `name` when nothing defines it.

    A missing attribute (`{% set mode = message.mode %}`) is undefined too, but no input.
    """
    return isinstance(value, Undefined) and value._undefined_name == name and value._undefined_obj is missing


def _bound_names(targets):
    """Names that assignment targets bind, unpacked ones included; `ns.x` binds none."""
    names = [node.name for t in targets for node in [t, *t.find_all(nodes.Name)] if isinstance(node, nodes.Name)]
    return list(dict.fromkeys(names))


class _DefaultRecorder(NodeTransformer):
    """Makes a template note the defaults it gives `inputs`, without changing its output.

    This only marks the places where a default can be given. Whether one was is decided while
    the template runs, by whether the variable was undefined there.
    """

    def __init__(self, inputs):
        self.inputs = set(inputs)  # shrinks inside a scope that binds one of the names itself
        self.branches = []  # (test, whether it held) of the `if` branches around the current node
        self.scope = 0
        self.parents = {0: None}  # scope -> the scope around it

    def _note(self, kind, name, value, lineno):
        note = nodes.Call(
            nodes.EnvironmentAttribute("jinjr_note"),
            [nodes.Const(kind), nodes.Const(name), nodes.Const(self.scope), nodes.Name(name, "load"), value],
            [],
            None,
            None,
        )
        return note.set_lineno(lineno)

    def _visit_all(self, children):
        visited = []
        for child in children:
            result = self.visit(child)
            if isinstance(result, list):
                visited.extend(result)
            elif result is not None:
                visited.append(result)
        return visited

    def _visit_scope(self, children, bound=()):
        """Visits nodes whose assignments stay among them; names in `bound` are not the inputs there."""
        outer = self.scope, self.inputs
        self.scope, self.inputs = len(self.parents), self.inputs - set(bound)
        self.parents[self.scope] = outer[0]
        visited = self._visit_all(children)
        self.scope, self.inputs = outer
        return visited

    def _visit_callable(self, node):
        count = len(node.defaults)
        # Merely reading one of the last three makes a macro accept other arguments than it did.
        bound = [*(arg.name for arg in node.args), "varargs", "kwargs", "caller"]
        visited = self._visit_scope([*node.defaults, *node.body], bound)
        node.defaults, node.body = visited[:count], visited[count:]
        return node

    def visit_Macro(self, node):
        return self._visit_callable(node)

    def visit_CallBlock(self, node):
        node.call = self.visit(node.call)
        return self._visit_callable(node)

    def visit_For(self, node):
        bound = _bound_names([node.target])
        node.iter = self.visit(node.iter)
        if node.test is not None:
            node.test = self._visit_scope([node.test], bound)[0]
        node.body = self._visit_scope(node.body, bound)
        node.else_ = self._visit_scope(node.else_)
        return node

    def visit_With(self, node):
        node.values = self._visit_all(node.values)
        node.body = self._visit_scope(node.body, _bound_names(node.targets))
        return node

    def visit_Block(self, node):
        node.body = self._visit_scope(node.body)
        return node

    visit_Scope = visit_Block  # what `{% autoescape %}` parses to

    def visit_FilterBlock(self, node):
        node.filter = self.visit(node.filter)
        node.body = self._visit_scope(node.body)
        return node

    def visit_Filter(self, node):
        """`x | default(V)`"""
        node = self.generic_visit(node)
        if node.name in ("default", "d") and isinstance(node.node, nodes.Name) and node.node.name in self.inputs:
            return self._note("default", node.node.name, node, node.lineno)
        return node

    def visit_Or(self, node):
        """`x or 'V'`; without a literal at the end it may as well be a condition"""
        first = node
        while isinstance(first, nodes.Or):
            first = first.left
        # In `x or '' or y`, only the whole chain gives a value.
        link = node
        while isinstance(link, nodes.Or):
            link.right = self.visit(link.right)
            if not isinstance(link.left, nodes.Or):
                link.left = self.visit(link.left)
                break
            link = link.left
        if isinstance(first, nodes.Name) and first.name in self.inputs and isinstance(node.right, nodes.Literal):
            return self._note("default", first.name, node, node.lineno)
        return node

    def visit_CondExpr(self, node):
        """`x if x is defined else V`, or the other way round"""
        for kept, other, branch in (("expr1", "expr2", False), ("expr2", "expr1", True)):
            name, value = getattr(node, kept), getattr(node, other)
            if not isinstance(name, nodes.Name) or name.name not in self.inputs or value is None:
                continue
            if _because_undefined(node.test, name.name, branch):
                node = self.generic_visit(node)
                setattr(node, other, self._note("default", name.name, getattr(node, other), node.lineno))
                return node
        return self.generic_visit(node)

    def visit_If(self, node):
        # An `elif`, and the last `else`, run only when the tests before them did not hold.
        depth, test = len(self.branches), node.test
        node.test = self.visit(node.test)
        self.branches.append((test, True))
        node.body = self._visit_all(node.body)
        self.branches[-1] = (test, False)
        for branch in node.elif_:
            test = branch.test
            branch.test = self.visit(branch.test)
            self.branches.append((test, True))
            branch.body = self._visit_all(branch.body)
            self.branches[-1] = (test, False)
        node.else_ = self._visit_all(node.else_)
        del self.branches[depth:]
        return node

    def visit_Assign(self, node):
        """`{% set x = V %}`: a default if it runs because x is undefined, otherwise an overwrite."""
        names = [name for name in _bound_names([node.target]) if name in self.inputs]
        defaulted = {name for name in names if any(_because_undefined(test, name, held) for test, held in self.branches)}
        if isinstance(node, nodes.AssignBlock):
            if node.filter is not None:
                node.filter = self.visit(node.filter)
            node.body = self._visit_scope(node.body)
        else:
            first = node.node
            while isinstance(first, nodes.Or):
                first = first.left
            # `{% set x = x or V %}`
            if first is not node.node and isinstance(first, nodes.Name) and first.name in names:
                defaulted.add(first.name)
            node.node = self.visit(node.node)

        def statement(kind, name):
            return nodes.ExprStmt(self._note(kind, name, nodes.Const(name in defaulted), node.lineno)).set_lineno(node.lineno)

        return [*(statement("before", n) for n in names), node, *(statement("after", n) for n in reversed(names))]

    visit_AssignBlock = visit_Assign


# JavaScript reads larger integers as a different number.
_MAX_SAFE_INTEGER = 2**53 - 1
# Characters of JSON one value, and one render, may note. Writing a value out can take far longer
# than rendering with it: a long one in a loop, or a small one that holds the same list many times.
_VALUE_LIMIT = 20_000
_NOTE_BUDGET = 2_000_000
_ENCODER = json.JSONEncoder(ensure_ascii=False, allow_nan=False)


def _to_json(value):
    """`value` as JSON; raises ValueError as soon as it gets too long."""
    parts, size = [], 0
    for part in _ENCODER.iterencode(value):
        parts.append(part)
        size += len(part)
        if size > _VALUE_LIMIT:
            raise ValueError("too long to show")
    return "".join(parts)


def _safe_int(digits):
    if abs(int(digits)) > _MAX_SAFE_INTEGER:
        raise ValueError("too large for JavaScript")
    return int(digits)


def _fractional(digits):
    if float(digits).is_integer():
        raise ValueError("JavaScript writes 1.0 as 1")
    return float(digits)


class _Notes:
    """What an instrumented render noted about the inputs it was not passed."""

    def __init__(self):
        self.given = {}  # name -> scope -> the distinct defaults it got there, as JSON (None: not expressible)
        self.overwritten = {}  # the same, for values it got that are not defaults
        self.counts = {}  # name -> defaults noted so far
        self.pending = []  # assignments under way: (was x undefined, defaults noted before)
        self.budget = _NOTE_BUDGET

    def note(self, kind, name, scope, current, value):
        if kind == "default":
            if _is_missing_input(current, name) and not isinstance(value, Undefined):
                self.counts[name] = self.counts.get(name, 0) + 1
                self._add(self.given, name, scope, value)
        elif kind == "before":
            self.pending.append((_is_missing_input(current, name), self.counts.get(name, 0)))
        else:
            was_undefined, count = self.pending.pop()
            # `{% set x = x | default(V) | upper %}`: V is the default, and is noted already.
            if not isinstance(current, Undefined) and self.counts.get(name, 0) == count:
                self._add(self.given if value and was_undefined else self.overwritten, name, scope, current)
        return value

    def _add(self, notes, name, scope, value):
        texts = notes.setdefault(name, {}).setdefault(scope, set())
        if None in texts:
            return
        # As text, now: the template may change a list or dict later.
        text = None
        if self.budget > 0:
            try:
                text = _to_json(value)
                self.budget -= len(text)
                # A value that JSON turns into another one, such as a dict with numbers for keys, is not shown.
                if json.loads(text, parse_int=_safe_int, parse_float=_fractional) != value:
                    text = None
            except (TypeError, ValueError, RecursionError):
                text = None
        texts.add(text)

    def defaults(self, parents):
        """{name: {"value": ...}}, or {name: {}} when the render gave it several values or one JSON cannot hold."""
        found = {}
        for name, scopes in sorted(self.given.items()):
            texts = set().union(*scopes.values())
            # An overwrite counts where the default was given or around it; one further in stays there.
            reach = set()
            for scope in scopes:
                while scope is not None:
                    reach.add(scope)
                    scope = parents[scope]
            for scope, values in self.overwritten.get(name, {}).items():
                if scope in reach:
                    texts |= values
            text = next(iter(texts))
            found[name] = {"value": json.loads(text)} if len(texts) == 1 and text is not None else {}
        return found


_instrumented = (None, None, None)  # the last template, its instrumented form and scopes: often only the inputs change


def _instrument(template, names):
    global _instrumented
    if _instrumented[0] != template:
        recorder = _DefaultRecorder(names - ALWAYS_PASSED)
        ast = recorder.visit(ENV.parse(template))
        ast.set_environment(_NOTING_ENV)
        _instrumented = (template, _NOTING_ENV.from_string(ast), recorder.parents)
    return _instrumented[1:]


def observe_defaults(template, names, context, continue_final_message=False):
    """Renders an instrumented `template` and returns (defaults, output).

    The output is None when the render fails; defaults it used before that still count.
    Inputs the context holds are left out: they did not need a default.
    """
    notes, parents, output = _Notes(), {}, None
    compile_template = transformers_env.compile_template
    try:
        compiled, parents = _instrument(template, names)
        _NOTING_ENV.jinjr_note = notes.note
        # The real render(), with only the compiled template exchanged, so the inputs are prepared the same way.
        transformers_env.compile_template = lambda _template: compiled
        output = transformers_env.render(template, context, continue_final_message)
    except Exception:  # noqa: BLE001 - the main render reports what is wrong with the template
        pass
    finally:
        transformers_env.compile_template = compile_template
    return {name: value for name, value in notes.defaults(parents).items() if name not in context}, output


def variables_json(template, context=None, continue_final_message=False):
    """Names a template reads but never defines, e.g. messages, tools, enable_thinking.

    Jinja2 also reports a name that is assigned inside one block and read in
    another (`{% if a %}{% set content = ... %}{% endif %}{{ content }}`), and a
    macro defined inside a block and called after it. Those are the template's
    own names, not inputs, so names whose first appearance in the template's
    own scope is an assignment or a macro definition are left out. Names a
    macro binds (its parameters, and what its body sets) belong to the macro.

    With `context` (the render's inputs, as JSON), also the defaults the template
    gives the ones it was not passed, and the output of the render that found them
    (None if it failed): they describe another render only if its output is the same.
    """
    try:
        ast = ENV.parse(template)
        names = jinja2.meta.find_undeclared_variables(ast) - set(ENV.globals)
        seen = {}
        _first_uses(ast, seen)
        # An input is read before anything binds it: in the template's own scope, or by a
        # macro that does not bind it itself. Jinja2 also reports names only macros bind.
        names = {name for name in names if seen.get(name) == "load" or name in ALWAYS_PASSED}
        defaults, output = {}, None
        if context:
            defaults, output = observe_defaults(template, names, json.loads(context), continue_final_message)
        return json.dumps({"ok": True, "variables": sorted(names), "defaults": defaults, "output": output})
    except Exception as error:  # noqa: BLE001
        return json.dumps({"ok": False, "error": str(error), "line": getattr(error, "lineno", None)})
