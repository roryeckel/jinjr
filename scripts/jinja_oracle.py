"""Test oracle: renders chat templates with real Jinja2, set up like transformers.

Reads one JSON request per line on stdin and writes one JSON response per line.
Requests are {"template", "context", "continue_final_message"?} or
{"op": "variables", "template", "context"?, "continue_final_message"?}.
"""

import importlib.util
import json
import pathlib
import sys

ENGINES = pathlib.Path(__file__).resolve().parent.parent / "src" / "engines"


def load(name):
    """Imports src/engines/<name>.py under its own name, so the modules there can import each other."""
    spec = importlib.util.spec_from_file_location(name, ENGINES / f"{name}.py")
    module = sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


env = load("transformers_env")
analysis = load("template_variables")

sys.stdin.reconfigure(encoding="utf-8", newline="\n")
sys.stdout.reconfigure(encoding="utf-8", newline="\n")

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    request = json.loads(line)
    if request.get("op") == "variables":
        context = request.get("context")
        response = analysis.variables_json(
            request["template"], None if context is None else json.dumps(context), request.get("continue_final_message", False)
        )
    else:
        response = env.render_json(line)
    sys.stdout.write(response.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + "\n")
    sys.stdout.flush()
