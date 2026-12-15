/**
 * Keeps the renders in the store in step with the workspace: whenever the
 * template or its inputs change, both engines render again (debounced), and
 * the latest request wins.
 */
import { checkPrefixStability } from "../core/analyze/prefix";
import { guessVariables } from "../core/analyze/variables";
import { fixedByParsingArguments } from "../core/examples";
import { tracedRender } from "../core/trace";
import { buildContext } from "../core/workspace";
import { getEngines } from "../engines/pool";
import { useStore } from "./store";

let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

async function renderNow() {
  const run = ++generation;
  const { ws, analysis } = useStore.getState();
  const context = buildContext(ws);
  const engines = getEngines();
  const stale = () => run !== generation;

  if (!useStore.getState().variablesExact || engines.jinja2.status.state !== "ready") {
    useStore.setState({ variables: guessVariables(analysis), variablesExact: false });
  }

  const hf = tracedRender(engines.hf, ws.template, context, analysis).then((result) => {
    if (!stale()) useStore.setState((s) => ({ results: { ...s.results, hf: result }, resultTemplate: { ...s.resultTemplate, hf: ws.template } }));
  });

  // The Python engine takes a few seconds to load the first time; don't wait for it.
  if (engines.jinja2.status.state !== "ready") {
    await hf;
    return;
  }
  const jinja2 = engines.jinja2;
  const reference = await tracedRender(
    { id: "jinja2", render: (template, ctx) => jinja2.render(template, ctx, ws.continueFinal) },
    ws.template,
    context,
    analysis,
  );
  if (stale()) return;
  useStore.setState((s) => ({
    results: { ...s.results, jinja2: reference },
    resultTemplate: { ...s.resultTemplate, jinja2: ws.template },
    stringArguments: null,
  }));

  // A template that ran out of time would only do so again with slightly different inputs.
  const timedOut = !reference.ok && reference.timeout === true;
  // Whether parsed tool-call arguments explain the failure. Kept with the workspace it was
  // rendered from, so the hint shows only while that is still the current one.
  const explained =
    !reference.ok && !timedOut && (await fixedByParsingArguments((ctx) => jinja2.render(ws.template, ctx, ws.continueFinal), context));
  if (stale()) return;
  if (explained) useStore.setState({ stringArguments: ws });

  const [variables, flipped, prefix] = await Promise.all([
    jinja2.variables(ws.template),
    timedOut ? null : jinja2.render(ws.template, { ...context, add_generation_prompt: !context.add_generation_prompt }),
    timedOut ? null : checkPrefixStability((ctx) => jinja2.render(ws.template, ctx), context),
  ]);
  if (stale()) return;
  useStore.setState({
    flipped,
    prefix,
    // Python cannot list the variables of a template it cannot parse; estimate them
    // from the text as typed, so the list never describes an earlier version of the template.
    ...(variables ? { variables, variablesExact: true } : { variables: guessVariables(analysis), variablesExact: false }),
  });
  await hf;
}

export function scheduleRender(delay = 140) {
  clearTimeout(timer);
  timer = setTimeout(() => void renderNow(), delay);
}

export function startRenderLoop() {
  const engines = getEngines();
  for (const id of ["hf", "jinja2"] as const) {
    engines[id].onStatus((status) => {
      useStore.setState((s) => ({ engineStatus: { ...s.engineStatus, [id]: status } }));
      // A (re)started engine has no results yet: render as soon as it is ready.
      if (status.state === "ready") scheduleRender(0);
      else useStore.setState((s) => ({ results: { ...s.results, [id]: undefined } }));
    });
  }
  useStore.subscribe((state, previous) => {
    if (state.ws !== previous.ws) scheduleRender();
  });
  scheduleRender(0);
}
