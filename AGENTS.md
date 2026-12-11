# AGENTS.md

Read the [README](README.md) first for development commands, layout, privacy and releases. Keep it current rather than repeating it here.

## Working rules

- Use pnpm. Before calling a change done, run `pnpm typecheck` and `pnpm test`. Also run `pnpm e2e` for changes that can affect browser behaviour or the production build.
- Keep `src/core/` free of UI code.
- A trace must be exact or absent. Do not weaken the tracer's checks: the marker-stripped render must equal the clean render, and templates that capture their own output must take the same branches and loop iterations as a render without markers. For trace changes, also run the corpus tests with the corpus downloaded (`pnpm corpus`); without it they skip.
- `src/engines/transformers_env.py` mirrors `transformers`' chat template environment. Change it only to follow transformers, run `pnpm parity`, and say which transformers version it was checked against.
- `src/engines/template_variables.py` is jinjr's own analysis of which inputs a template reads, not part of transformers. It may change without following transformers. Keep it out of `transformers_env.py`.
- Keep jinjr static and client-only. Do not send data anywhere beyond what the README's Privacy section describes.
- When a user-facing feature changes, update the README and `public/llms.txt` with it.
- Keep build output, the vendored Pyodide runtime (`public/pyodide/`) and the downloaded model corpus out of Git.
