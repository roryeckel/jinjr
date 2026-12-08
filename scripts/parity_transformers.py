"""Checks jinjr's Python engine against the real transformers library.

Reads render cases (one JSON object per line, from `scripts/parity-cases.ts`)
on stdin, renders each with `src/engines/transformers_env.py` and with
`transformers.utils.chat_template_utils.render_jinja_template`, and fails if
the two ever disagree: different text, or one raising where the other renders.

    pnpm exec tsx scripts/parity-cases.ts | python scripts/parity_transformers.py
"""

import copy
import importlib.util
import json
import pathlib
import sys

import transformers
from transformers.utils.chat_template_utils import render_jinja_template

ENV_FILE = pathlib.Path(__file__).resolve().parent.parent / "src" / "engines" / "transformers_env.py"
spec = importlib.util.spec_from_file_location("transformers_env", ENV_FILE)
ours = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ours)


def attempt(fn):
    try:
        return "ok", fn()
    except Exception as error:  # noqa: BLE001
        return "error", f"{type(error).__name__}: {error}"


def render_theirs(case):
    context = copy.deepcopy(case["context"])
    rendered, _ = render_jinja_template(
        conversations=[context.pop("messages", [])],
        tools=context.pop("tools", None),
        documents=context.pop("documents", None),
        chat_template=case["template"],
        continue_final_message=case.get("continue_final_message", False),
        add_generation_prompt=bool(context.pop("add_generation_prompt", False)),
        **context,
    )
    return rendered[0]


def render_ours(case):
    return ours.render(case["template"], copy.deepcopy(case["context"]), case.get("continue_final_message", False))


sys.stdin.reconfigure(encoding="utf-8")
total = rendered = raised = 0
failures = []
for line in sys.stdin:
    if not line.strip():
        continue
    case = json.loads(line)
    total += 1
    mine, theirs = attempt(lambda: render_ours(case)), attempt(lambda: render_theirs(case))
    if mine[0] == "ok" and theirs[0] == "ok":
        rendered += 1
        if mine[1] != theirs[1]:
            at = next((i for i, (a, b) in enumerate(zip(mine[1], theirs[1])) if a != b), min(len(mine[1]), len(theirs[1])))
            failures.append(f"{case['id']}: output differs at {at}: ours {mine[1][at:at + 60]!r}, theirs {theirs[1][at:at + 60]!r}")
    elif mine[0] != theirs[0]:
        failures.append(f"{case['id']}: ours {mine[0]} ({mine[1][:120]!r}), theirs {theirs[0]} ({theirs[1][:120]!r})")
    else:
        raised += 1
        # Same failure, compared by exception type: the wording of a few messages differs by version.
        if mine[1].split(":")[0] != theirs[1].split(":")[0]:
            failures.append(f"{case['id']}: ours raised {mine[1][:120]!r}, theirs {theirs[1][:120]!r}")

print(f"transformers {transformers.__version__}: {total} cases, {rendered} rendered by both, {raised} rejected by both")
for failure in failures:
    print("MISMATCH", failure)
sys.exit(1 if failures or not total else 0)
