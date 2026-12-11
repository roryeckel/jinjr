/**
 * Loading the example conversations into a workspace, and fitting the inputs to
 * a model's named template (`rag`, `tool_use`) when the user switches to one.
 */
import { SAMPLE_DOCUMENT, SCENARIOS, WEATHER_TOOL, type Scenario } from "./analyze/scenarios";
import { defaultWorkspace, type Message, type Workspace } from "./workspace";

type Inputs = Pick<Workspace, "messages" | "tools" | "documents" | "vars">;

/** The inputs a scenario sets. Other variables the user set are kept; add_generation_prompt is the scenario's. */
export function scenarioPatch(scenario: Scenario, vars: Record<string, unknown>): Inputs {
  const { messages, tools, documents, ...scenarioVars } = scenario.context;
  const kept = Object.fromEntries(Object.entries(vars).filter(([key]) => key !== "add_generation_prompt"));
  return {
    messages: messages as Message[],
    tools: (tools as unknown[] | undefined) ?? null,
    documents: (documents as unknown[] | undefined) ?? null,
    vars: { ...kept, ...scenarioVars },
  };
}

const conversation = (inputs: Pick<Workspace, "messages" | "tools" | "documents">) =>
  JSON.stringify([inputs.messages, inputs.tools, inputs.documents]);

/** True while the conversation is still the starting sample or one of the examples, unedited. */
export function isExampleInputs(ws: Pick<Workspace, "messages" | "tools" | "documents">): boolean {
  const current = conversation(ws);
  return (
    current === conversation(defaultWorkspace()) ||
    SCENARIOS.some((scenario) => current === conversation(scenarioPatch(scenario, {})))
  );
}

/** What a named template needs that templates without it do not: transformers' own names. */
const NEEDS: Record<string, { field: "documents" | "tools"; scenario: string; sample: unknown; what: string }> = {
  rag: { field: "documents", scenario: "documents", sample: SAMPLE_DOCUMENT, what: "a sample document" },
  tool_use: { field: "tools", scenario: "tools", sample: WEATHER_TOOL, what: "a sample tool" },
};

/**
 * A switch in the header: the template switched to, the inputs it set (none
 * when the template needed nothing) and what they replaced, so switching away
 * can put them back.
 */
export interface InputsChange {
  to: string;
  applied: Partial<Inputs>;
  previous: Partial<Inputs>;
}

const pick = (ws: Inputs, keys: string[]): Partial<Inputs> =>
  Object.fromEntries(keys.map((key) => [key, ws[key as keyof Inputs]]));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the named template needs added to these inputs, or null when it needs nothing. */
function fitFor(name: string, ws: Inputs): { patch: Partial<Inputs>; note: string } | null {
  const need = NEEDS[name];
  if (!need || ws[need.field] !== null) return null;
  const scenario = SCENARIOS.find((s) => s.id === need.scenario)!;
  if (isExampleInputs(ws)) {
    return { patch: scenarioPatch(scenario, ws.vars), note: `Loaded the ${scenario.title} example for the ${name} template` };
  }
  return { patch: { [need.field]: [need.sample] }, note: `Passed ${need.what}: the ${name} template reads ${need.field}` };
}

/**
 * Takes away what switching to `from` would have added, when the user has not
 * changed it: its own example becomes the starting conversation again, and its
 * sample input leaves a conversation the user wrote. Used only when the user did
 * not arrive at `from` through the header, as when the Library picks tool_use by
 * itself because tools are passed. Other examples, and tools the user wrote, stay.
 */
function leave(from: string, ws: Inputs): { patch: Partial<Inputs>; note: string } | null {
  const need = NEEDS[from];
  if (!need) return null;
  const scenario = SCENARIOS.find((s) => s.id === need.scenario)!;
  if (conversation(ws) === conversation(scenarioPatch(scenario, {}))) {
    const { messages, tools, documents } = defaultWorkspace();
    return { patch: { messages, tools, documents }, note: `Replaced the ${scenario.title} example with the starting conversation` };
  }
  if (!isExampleInputs(ws) && same(ws[need.field], [need.sample])) {
    return { patch: { [need.field]: null }, note: `Took away ${need.what}, which came with the ${from} template` };
  }
  return null;
}

/**
 * The input change for switching from the template named `from` to the one
 * named `name`. `note` is null when the inputs stay as they are.
 *
 * 1. If the user came to `from` through the header (`last`), what that switch set
 *    is put back as it was, unless the user has changed it since:
 *    default → tool_use → default ends where it started.
 *    Otherwise, what `from` would have added and is still untouched is taken away.
 * 2. If `name` reads documents or tools and none are passed, an unedited example
 *    is swapped for the matching one, and a conversation the user wrote gets
 *    only the missing input.
 *
 * `change` is what to pass as `last` on the next switch.
 */
export function inputsForTemplate(
  name: string,
  ws: Inputs,
  last: InputsChange | null = null,
  from?: string,
): { patch: Partial<Inputs>; note: string | null; change: InputsChange } {
  const viaHeader = last !== null && last.to === from;
  const intact = viaHeader && Object.entries(last.applied).every(([key, value]) => same(ws[key as keyof Inputs], value));
  const restore = intact ? last.previous : {};
  const restored = { ...ws, ...restore };
  const left = from && from !== name && !viaHeader ? leave(from, restored) : null;
  const base = { ...restored, ...left?.patch };
  const fit = fitFor(name, base);
  const restoring = Object.keys(restore).length > 0;
  return {
    patch: { ...restore, ...left?.patch, ...fit?.patch },
    note: fit?.note ?? left?.note ?? (restoring ? "Put back the inputs from before the last template switch" : null),
    change: { to: name, applied: fit?.patch ?? {}, previous: pick(base, Object.keys(fit?.patch ?? {})) },
  };
}
