"""Test oracle: renders chat templates with real Jinja2, set up like transformers.

Reads one JSON request per line on stdin and writes one JSON response per line.
Requests are {"template", "context", "continue_final_message"?} or
{"op": "variables", "template"}.
"""

import importlib.util
import json
import pathlib
import sys

ENV_FILE = pathlib.Path(__file__).resolve().parent.parent / "src" / "engines" / "transformers_env.py"
spec = importlib.util.spec_from_file_location("transformers_env", ENV_FILE)
env = importlib.util.module_from_spec(spec)
spec.loader.exec_module(env)

sys.stdin.reconfigure(encoding="utf-8", newline="\n")
sys.stdout.reconfigure(encoding="utf-8", newline="\n")

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    request = json.loads(line)
    if request.get("op") == "variables":
        response = env.variables_json(request["template"])
    else:
        response = env.render_json(line)
    sys.stdout.write(response.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + "\n")
    sys.stdout.flush()
