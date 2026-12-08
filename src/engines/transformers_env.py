"""Jinja2 environment that renders chat templates the way Hugging Face transformers does.

This mirrors `_compile_jinja_template` and `render_jinja_template` in
transformers/utils/chat_template_utils.py (Apache-2.0, Copyright The HuggingFace
Team), so that a template renders here exactly as it would through
`tokenizer.apply_chat_template(..., tokenize=False)`.

The same file runs in the browser (Pyodide) and in the test oracle (CPython).
"""

import json
from datetime import datetime

import jinja2
import jinja2.ext
import jinja2.meta
import jinja2.nodes as nodes
import jinja2.utils
from jinja2.ext import Extension
from jinja2.sandbox import ImmutableSandboxedEnvironment

# Last checked against transformers 5.27.0 (scripts/parity_transformers.py) on this date.
TRANSFORMERS_PARITY_DATE = "2026-12-08"

# Names a message's reasoning is passed under. The first is the one chat templates read.
_REASONING_FIELDS = ("reasoning_content", "thinking", "reasoning")
_CONTINUE_TAG = "CONTINUE_FINAL_MESSAGE_TAG "


class AssistantTracker(Extension):
    """Accepts `{% generation %}…{% endgeneration %}`; the body renders unchanged."""

    tags = {"generation"}

    def parse(self, parser):
        lineno = next(parser.stream).lineno
        body = parser.parse_statements(["name:endgeneration"], drop_needle=True)
        return jinja2.nodes.CallBlock(self.call_method("_generation_support"), [], [], body).set_lineno(lineno)

    @jinja2.pass_eval_context
    def _generation_support(self, context, caller):
        return caller()


def _raise_exception(message):
    raise jinja2.exceptions.TemplateError(message)


def _tojson(x, ensure_ascii=False, indent=None, separators=None, sort_keys=False):
    # Unlike Jinja's built-in filter this does not escape HTML characters.
    return json.dumps(x, ensure_ascii=ensure_ascii, indent=indent, separators=separators, sort_keys=sort_keys)


def _strftime_now(format):
    return datetime.now().strftime(format)


class TemplateDict:
    def __call__(self, *args, **kwargs):
        return dict(*args, **kwargs)

    def fromkeys(self, *args, **kwargs):
        return dict.fromkeys(*args, **kwargs)


class TemplateNamespace(jinja2.utils.Namespace):
    def __init__(*args, **kwargs):
        self, args = args[0], args[1:]
        attrs = dict(*args, **kwargs)
        for name in attrs:
            TemplateNamespace._check_name(name)
        jinja2.utils.Namespace.__init__(self, attrs)

    def __setitem__(self, name, value):
        TemplateNamespace._check_name(name)
        jinja2.utils.Namespace.__setitem__(self, name, value)

    @staticmethod
    def _check_name(name):
        if isinstance(name, str) and name.startswith("_"):
            raise jinja2.exceptions.SecurityError(
                f"Chat templates cannot store underscore-prefixed attributes on a namespace, but got {name!r}. "
                "Please rename the attribute."
            )


def _build_env():
    env = ImmutableSandboxedEnvironment(
        trim_blocks=True, lstrip_blocks=True, extensions=[AssistantTracker, jinja2.ext.loopcontrols]
    )
    env.filters["tojson"] = _tojson
    env.globals["raise_exception"] = _raise_exception
    env.globals["strftime_now"] = _strftime_now
    env.globals["dict"] = TemplateDict()
    env.globals["namespace"] = TemplateNamespace
    return env


ENV = _build_env()
_CACHE = {}


def compile_template(template):
    compiled = _CACHE.get(template)
    if compiled is None:
        if len(_CACHE) > 256:
            _CACHE.clear()
        compiled = _CACHE[template] = ENV.from_string(template)
    return compiled


def _prepare_messages(messages):
    """Drop None-valued keys and copy reasoning under every name templates read."""
    prepared = []
    for message in messages:
        if not isinstance(message, dict):
            raise TypeError(f"Chat messages should be dicts, but got {message!r}.")
        message = {key: value for key, value in message.items() if value is not None}
        reasoning = next((message[key] for key in _REASONING_FIELDS if message.get(key) is not None), None)
        if reasoning is not None:
            message = {"thinking": reasoning, **message, "reasoning_content": reasoning}
        prepared.append(message)
    return prepared


def render(template, context, continue_final_message=False):
    """Render `template` with `context` (a dict holding messages, tools, kwargs, special tokens…)."""
    compiled = compile_template(template)
    context = dict(context)
    messages = _prepare_messages(context.pop("messages", None) or [])
    tools = context.pop("tools", None)
    documents = context.pop("documents", None)
    add_generation_prompt = bool(context.pop("add_generation_prompt", False))

    final_message = None
    if continue_final_message:
        if add_generation_prompt:
            raise ValueError(
                "continue_final_message and add_generation_prompt are not compatible. Use continue_final_message "
                "when you want the model to continue the final message, and add_generation_prompt when you want "
                "to add a header that will prompt it to start a new assistant message instead."
            )
        if not messages:
            raise ValueError("continue_final_message is set but the conversation is empty!")
        field = continue_final_message if isinstance(continue_final_message, str) else "content"
        final_message = messages[-1].get(field)
        if final_message is None:
            raise ValueError(f'continue_final_message is set but the final message has no "{field}" to continue!')
        fields = [field]
        if field in _REASONING_FIELDS:
            fields = [f for f in _REASONING_FIELDS if messages[-1].get(f) == final_message]
        if not any(f in template for f in fields):
            raise ValueError(
                f'continue_final_message is set to "{field}" but this is not an accepted field in the chat_template'
            )
        if isinstance(final_message, (list, tuple)):
            for block in reversed(final_message):
                if "text" in block:
                    final_message = block["text"]
                    block["text"] = block["text"] + _CONTINUE_TAG
                    break
            else:
                raise ValueError(
                    "continue_final_message is set but we could not find any text to continue in the final message!"
                )
        else:
            for f in fields:
                messages[-1][f] = messages[-1][f] + _CONTINUE_TAG

    rendered = compiled.render(
        messages=messages, tools=tools, documents=documents, add_generation_prompt=add_generation_prompt, **context
    )

    if continue_final_message:
        tag = _CONTINUE_TAG.strip()
        if final_message.strip() not in rendered or tag not in rendered:
            raise ValueError(
                "continue_final_message is set but the final message does not appear in the chat after applying "
                "the chat template! This can happen if the chat template deletes portions of the final message."
            )
        tag_loc = rendered.rindex(tag)
        if rendered[tag_loc : tag_loc + len(_CONTINUE_TAG)] == _CONTINUE_TAG:
            rendered = rendered[:tag_loc]
        else:
            rendered = rendered[:tag_loc].rstrip()
    return rendered


def _template_line(error):
    """Line of the template an exception came from, if Jinja recorded one."""
    line = getattr(error, "lineno", None)
    tb = error.__traceback__
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == "<template>":
            line = tb.tb_lineno
        tb = tb.tb_next
    return line


def render_json(payload):
    """JSON in, JSON out: {"template", "context", "continue_final_message"?} → {"ok", "output"} or {"ok", "error", …}."""
    request = json.loads(payload)
    try:
        output = render(request["template"], request.get("context") or {}, request.get("continue_final_message", False))
        return json.dumps({"ok": True, "output": output}, ensure_ascii=False)
    except RecursionError:
        return json.dumps({"ok": False, "error": "Maximum recursion depth exceeded", "kind": "RecursionError"})
    except Exception as error:  # noqa: BLE001 - every failure is reported to the UI
        message = str(error) or type(error).__name__
        return json.dumps(
            {"ok": False, "error": message, "kind": type(error).__name__, "line": _template_line(error)},
            ensure_ascii=False,
        )


# Arguments apply_chat_template always supplies; inputs even when the template reassigns them.
ALWAYS_PASSED = {"messages", "tools", "documents", "add_generation_prompt"}


def _first_uses(node, seen):
    """Record, per name, whether the template reads it or assigns it first."""
    if isinstance(node, nodes.Name):
        seen.setdefault(node.name, node.ctx)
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
    another (`{% if a %}{% set content = ... %}{% endif %}{{ content }}`).
    Those are the template's own variables, not inputs, so names whose first
    appearance is an assignment are left out.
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
