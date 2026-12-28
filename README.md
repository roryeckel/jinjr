# jinjr

**The regexr of Jinja2 chat templates for LLMs.** Paste or import a chat template, give it a conversation, and see exactly which piece of template code wrote each character of the prompt.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img alt="jinjr: pointing at a line of the prompt highlights the template expression and loop iteration that wrote it" src="docs/screenshot.png">
</picture>

A chat template is the small Jinja2 program in a model's `tokenizer_config.json` that turns messages, tools and options into the exact string the model reads. They are hard to learn and easy to get subtly wrong: whitespace control, a 5 KB template on one line, a doubled BOS token, a system prompt that silently disappears. jinjr renders templates the way `transformers` does and explains the result.

It is a static site. There is no server: templates render in your browser.

## What it does

**Render**

- Two engines side by side: real Python Jinja2 (through Pyodide), configured exactly like `transformers.apply_chat_template`, and `@huggingface/jinja`, which transformers.js and the Hub widgets use. Any disagreement between them is reported.
- Inputs as a form or as JSON: messages (including content parts, tool calls, reasoning), tools, documents, and every variable the template reads (`add_generation_prompt`, `enable_thinking`, `bos_token`, ...), detected automatically. Messages are reordered by dragging, and a field set on a message, such as its reasoning, is always shown. Setting a variable fills in a value of the right kind that the template accepts: one it compares the variable against, such as `thinking_mode` "chat" for DeepSeek but "enabled" for MiniMax.
- A variable you leave unset shows the default the template gave it in the current render, such as `enable_thinking` true for Nemotron 3 Ultra. The value is recorded while the template runs with your inputs, so it is right when it depends on other inputs; a default the render did not reach is not shown.
- `continue_final_message` is emulated the way transformers does it.
- A template that uses `tools` or `documents` as a list fails when none are passed, because transformers then passes None. The error says so and offers to pass a sample, and Explain draws such an input dashed in grey.
- A tool call's `arguments` given as a JSON string, as OpenAI clients send it, fails on a template that expects a dict: transformers passes it unchanged, while vLLM parses it before rendering. When the Python render works with the arguments parsed, the error says so and offers to parse them.

**Understand**

- **Trace.** Point at any part of the output to highlight the template code that wrote it, with its loop iteration. Point at template code to see everything it wrote.
- **Coverage.** Branches that did not run with the current inputs are faded, and loops show how many times they ran.
- **Step through.** Play the render back piece by piece.
- **Hover docs.** Every tag, filter, test, variable and delimiter explains itself, including what whitespace it strips. Behaviour that depends on the version of transformers, Jinja2, `@huggingface/jinja` or vLLM names the version it starts from and says what older versions do. The same 235 entries are a searchable reference.
- **Block guides.** Lines in the Template editor connect opening and closing tags, with the innermost block at the cursor highlighted. They also work on unformatted templates that wrap across rows.
- **Whitespace and special tokens** are drawn visibly in the output, coloured by turn, with `{% generation %}` spans marked.

**Check**

- **Capability matrix.** Runs ten kinds of conversation (system prompt, tools, tool calls, reasoning, images, documents, ...) through both engines and shows which work, which fail, which silently drop content and which print a message's list of content parts as raw data instead of its text.
- **Lints.** Doubled BOS, an ignored generation prompt, history rewriting that breaks prompt caching (prefix stability), `strftime_now`, constructs transformers.js cannot run, and more.
- **Diff** between engines, with and without the generation prompt, across turns, and against another template: one of the model's other named templates, the template before your edits, or, with *Compare with…*, a Library model's, a saved one, or one imported by Hub id, file or paste.
  - Both templates get the inputs you have now, each with its own model's special tokens. A template that comes without any, such as a `.jinja` file, gets the current model's. When either template reads tools or documents and none are passed, both are rendered with a sample added. The panel says which of these applies.
  - The panel shows both what the two templates write for your inputs and how the templates themselves differ. Prompts that match are said to be the same *for these inputs*: while the templates differ, others can still set them apart.
  - Both templates are also tried on the ten example conversations (the Matrix tab's), with the variables you have set (each example sets `add_generation_prompt` itself) and a sample added where either template needs one. The panel lists the ones that tell them apart, such as *Reasoning in history* for Nemotron 3 Ultra and Nano; open one to see the difference, or load it as your inputs.
  - It lists the inputs only one of the two reads, and points out one you pass that the other ignores, such as `medium_effort` for Nemotron 3 Nano. If one side fails to render, its error is shown.
  - The Jinja files are compared line by line, with or without comments and blank lines.
  - With a tokenizer loaded in the Tokens tab, both prompts are counted with it.
  - The compared template is kept across reloads, in saved templates and when you open another model, or a saved template that has none of its own.
- **Tokens.** Load the model's tokenizer to see token boundaries, ids and the count.
- **Run.** Send the conversation to a hosted model through OpenRouter with your own key, then append the reply to see how the template formats it on the next turn.

**Build and share**

- Start from a real model: the Library lists 28 models whose templates are worth reading, from Zephyr to Nemotron 3 Ultra, in one folder per family. Each template is downloaded from the Hub when you click it. A search box at the top filters saved templates, starter formats and models by name, repo or note.
- Import from the Hugging Face Hub by model id (named templates, `chat_template.jinja`, GGUF files), from a file (`.jinja`, `tokenizer_config.json`, `.gguf`, ...), or by pasting.
- Switch between a model's named templates in the header. Picking `rag` when no documents are passed, or `tool_use` when no tools are passed, swaps the starting conversation or an unedited example for the matching example, or adds a sample document or tool to a conversation you wrote. Switching away puts back what the switch changed, as long as the conversation has not changed since. Opening another model first does the same, so the sample does not follow you there. A switch leaves variables alone. Edits to a template stay with it when you switch away and come back when you return. A workspace still under the name it was opened with takes the new template's name. The model's templates, edits included, are kept across reloads and in saved templates, but not in share links.
- Opening a model keeps the conversation and `add_generation_prompt`, takes the model's special tokens, and drops other variables: flags for one model often break the next, even under a name it also reads.
- A builder that writes a clean, commented template from a few choices (ChatML, header tokens, `[INST]` blocks or turn markers; system prompt, tools, reasoning, BOS).
- **Format** in the Template header (`Shift+Alt+F`, or `Shift+Option+F` on Mac) expands compact templates, indents nested blocks by four spaces and standardises spacing inside tags. It keeps a blank line between sections and can add Jinja `-` trim markers to keep new indentation out of the prompt. Where whitespace matters, some text stays inline. If the checks find a change to what either engine would read, the template stays untouched. Undo the whole edit with `Ctrl+Z` (`Cmd+Z` on Mac).
- Copy the template or the output with the button in its pane's header.
- Save templates in the browser, export as `.jinja`, `chat_template.json`, a patched `tokenizer_config.json` or a Python snippet, and share a link that carries the template and inputs in the URL. A template being compared goes with it: one from the Hub as its repo, name and commit, any other as its text.
- Like file imports, saved and shared templates open with LF line endings so the editor and both engines start from the same text. This leaves line endings in messages and other inputs alone.
- Eight guided lessons, from the messages loop to tool calls and the generation mask.

**Layout**

- Drag the dividers between panes to resize them: one between each pair of neighbours, and one beside the side panel. A double click puts a divider back, and the arrow keys move a focused one. The layout is kept in the browser.
- Drag a pane by its header to move it. The place it will take is shown while you hold it:
  - on the middle of another pane, the two swap;
  - on an edge of another pane, it takes that half of the pane's place;
  - on an edge of the workspace, it takes that whole side, such as the template at full height on the left.

  Escape gives the drag up. The grip before a pane's title opens a menu for the keyboard: swap with another pane, move to a whole side, or reset the layout. Placing a pane on the edge of a single other pane needs a pointer. Settings has the same reset. It puts the panes back; a divider that was there all along keeps the size you gave it, while one that a move took away starts again at its usual size.
- With three or four panes in one row, each can be made narrower than a pane normally can. In a pane made very small, header controls that wrap onto many rows scroll, so that they never take more than half of it.
- Only one thing is dragged at a time. A second finger does not start a second drag, and taking up a divider while a pane is held lets go of the pane.
- On a touchscreen, drag a pane by its grip or its title in any direction. From an empty part of its header, start sideways: a swipe up or down there scrolls the header's controls.
- On a phone or a narrow window the panes stack in their usual order, whatever the arrangement, each as tall as its content, up to most of the screen.
- The GitHub mark in the header opens this repository.

## How the trace works

Neither engine reports which template code produced which output, so jinjr instruments the template source instead:

1. A lexer that follows Jinja2's rules splits the template into text, `{{ }}`, `{% %}` and `{# #}` segments.
2. jinjr applies Jinja2's whitespace control (`trim_blocks`, `lstrip_blocks`, `-` and `+`) itself, so each text segment is known exactly as it will be emitted.
3. It writes a second template in which every segment is wrapped in private-use marker characters, and renders both.
4. The markers in the second output give the trace. As a guard, that output with the markers removed must equal the clean render character for character. If it does not, jinjr retries with less instrumentation and, failing that, shows the output without a trace rather than a wrong one. Templates that capture their own output (`{% set x %}…{% endset %}`, macros) get one more check: the trace must take the same branches and loop iterations as a render whose captures hold no markers, because a marker can make an empty capture look non-empty.

Because this works on the template text, it is the same for both engines.

## How faithful is it?

- `src/engines/transformers_env.py` mirrors the environment in `transformers/utils/chat_template_utils.py`. `pnpm parity` renders every template in the corpus with both and fails on any difference. It was last run against transformers 5.27.0: 649 cases, all identical, including one per template with tool-call arguments as a JSON string.
- The lexer and whitespace rules are fuzzed against real Jinja2 with 2,000 random templates.
- The formatter checks the instructions and the literal text that survives whitespace control in every branch, including branches the current inputs skip. The tests also compare prompts before and after formatting on both engines across the model corpus.
- The tracer is run over the templates of 51 popular models in ten scenarios; every render that succeeds must be traced exactly.
- Every example in the reference and every lesson solution is rendered against real Jinja2 in the test suite.

The corpus is downloaded on demand (`pnpm corpus`) and is not part of this repository, because each template belongs to its model's licence.

## Privacy

- Templates and conversations stay in your browser. Saved templates live in IndexedDB, settings in local storage.
- A share link contains the template and inputs, compressed into the part of the URL after `#`, which browsers do not send to servers. It also contains the text of a template being compared, unless that came from the Hub. Whoever opens the link sees that text labelled *From a link*, since its title is only what the link says. Opening a link downloads nothing: a compared Hub template is fetched when you press its Load button in the Diff tab.
- Importing a model, choosing one to compare with or loading a tokenizer contacts `huggingface.co`. Importing a `.gguf` file by URL contacts the host in that URL and asks it for only the start of the file (a server that ignores the request sends all of it). An optional Hugging Face token is sent only to the Hugging Face Hub (`huggingface.co`, `www.huggingface.co`, `hf.co`).
- Opening the Run tab fetches OpenRouter's public model list. Your key is sent to `openrouter.ai` only when you press Send, along with the conversation and its tools, or with the rendered prompt when you press Send raw prompt.

## Development

Requires Node 22+ and pnpm. The tests also need Python (the version in `.python-version`) in a project venv at `.venv`. They use it, never the `python3` on your PATH, so they check against the same Jinja2 as the app's Pyodide.

```bash
pnpm install
```

```bash
uv venv && uv pip install --python .venv -r requirements-test.txt
```

Without uv: `python -m venv .venv`, then `.venv/bin/pip install -r requirements-test.txt` (`.venv\Scripts\pip` on Windows). To use another interpreter, set `JINJR_PYTHON` to its path.

```bash
pnpm dev
```

| Command | What it does |
|---|---|
| `pnpm dev` | Development server |
| `pnpm build` | Type-check and build the static site into `dist/` |
| `pnpm test` | Unit and differential tests (Vitest, needs the `.venv` above) |
| `pnpm e2e` | Browser tests against the production build (Playwright) |
| `pnpm corpus` | Download the model templates used by the corpus tests |
| `pnpm parity` | Compare the Python engine with `transformers` installed in the `.venv` (`uv pip install --python .venv transformers`) |
| `node scripts/social-preview.mjs` | Render `design/social-preview/social-preview.html` to the repository's social preview PNG (needs Playwright's Chromium from `pnpm e2e`) |
| `node scripts/set-version.mjs` | Bump or check the version in `package.json` (used by the release workflows) |

The first `dev` or `build` copies the Pyodide runtime into `public/pyodide`, so the built site is self-contained and needs no CDN.

### Layout

```
src/core/        Lexer, whitespace rules, instrumentation, trace decoding, analysis. No UI code.
src/engines/     The two engines, their Web Workers, the transformers-equivalent environment and the analysis of variables and their defaults.
src/state/       Store and render loop.
src/ui/          React interface.
src/lessons/     Guided lessons.
tests/           Unit, fuzz, corpus and builder tests.
e2e/             Playwright tests.
design/          Logo sources and the social preview.
```

### Hosting

`dist/` is a plain static site with relative paths, so it runs from any folder on any static host. Every release also carries the built site as a zip.

`public/llms.txt` is served next to the page as `llms.txt`. It tells AI assistants what jinjr is and how a share link is built, so they can help someone use it. Keep it in step with the README when features change.

## Releasing

Nothing is deployed on a push. The site on GitHub Pages changes only when a release is published, in three steps with two human decisions. Versions follow [semver](https://semver.org).

1. **Prepare.** Run the *Release prepare* workflow from the Actions tab and choose `patch`, `minor` or `major` (or type an exact version such as `1.0.0-rc.1`). It bumps `package.json` on a `release/vX.Y.Z` branch and opens the release PR.
2. **Merge the release PR** (decision 1). *Release draft* runs the full test suite on the merge commit and creates a draft release `vX.Y.Z` with generated notes. A draft creates no tag and deploys nothing.
3. **Publish the draft** (decision 2). *Release publish* builds the site from the tag, attaches it to the release as `jinjr-X.Y.Z.zip` and deploys it to GitHub Pages. Prereleases get the zip but are not deployed.

If a step fails, *Release draft* and *Release publish* can be re-run by hand from the Actions tab with a version or tag.

One-time repository setup:

- **Settings → Pages:** set the source to "GitHub Actions".
- **Settings → Environments → github-pages → Deployment branches and tags:** add the tag rule `v*`. By default this environment accepts deployments from the default branch only, and a release deploys from its tag.
- **Settings → Actions → General:** enable "Allow GitHub Actions to create and approve pull requests", so *Release prepare* can open the PR.
- Optional: add a `RELEASE_PAT` secret (fine-grained token for this repo with Contents and Pull requests read/write). GitHub does not start CI on a PR opened with the default token; with the PAT, CI also runs on the release PR itself. Without it, the suite still runs on the merge commit before anything is drafted.

## Licence

Apache License 2.0. See [LICENSE](LICENSE), and [NOTICE](NOTICE) for the copyright notice and third-party code. The built site carries them as `LICENSE.txt` and `NOTICE.txt`, with `THIRD_PARTY_LICENSES.txt`, which the build generates for every bundled package and the Pyodide runtime.
