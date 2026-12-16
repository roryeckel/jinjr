import { create } from "zustand";
import type { PrefixReport } from "../core/analyze/prefix";
import { inputsForTemplate, parseInputsChange, sameConversation, switchUntouched, type InputsChange } from "../core/examples";
import type { TemplateBundle } from "../core/hub";
import { decodeShare } from "../core/share";
import { analyze, type Analysis, type TracedRender } from "../core/trace";
import { defaultWorkspace, fromShared, templateTitle, toSaved, workspaceFromBundle, type SharedWorkspace, type Workspace } from "../core/workspace";
import type { EngineStatus } from "../engines/pool";
import type { EngineId, RenderResult, TemplateDefault } from "../engines/types";
import type { LoadedTokenizer } from "../tokenizer/tokenize";

export type SideTab = "explain" | "trace" | "matrix" | "lints" | "diff" | "tokens" | "run";
export type LeftTab = "library" | "learn" | "reference";
export type DialogId = "import" | "compare" | "builder" | "settings";
export type DiffMode = "engines" | "generation" | "prefix" | "template";

/** What the Diff tab shows; kept here so it is still there after a look at another tab. */
export interface DiffView {
  mode: DiffMode;
  /** One of this model's own templates to compare with, by name; null for the compared model, or the first one when there is none. */
  sibling: string | null;
  /** Which parts of the template comparison are unfolded: what the templates write, for the examples too, and their own text. */
  outputOpen: boolean;
  examplesOpen: boolean;
  sourceOpen: boolean;
  ignoreComments: boolean;
}
export type EnginePref = "auto" | EngineId;
export type Theme = "system" | "light" | "dark";

/** A template segment (and optionally one exact output span) the pointer is on. */
export interface Focus {
  seg: number;
  span?: number;
  from: "editor" | "output" | "panel";
}

export interface Settings {
  theme: Theme;
  enginePref: EnginePref;
  showWhitespace: boolean;
  showTurns: boolean;
  hfToken: string;
  openRouterKey: string;
}

interface State extends Settings {
  ws: Workspace;
  /** Static analysis of the current template. */
  analysis: Analysis;
  results: Partial<Record<EngineId, TracedRender>>;
  /** The template the results were rendered from; they are stale while it differs from ws.template. */
  resultTemplate: Partial<Record<EngineId, string>>;
  /** Variables the template reads; exact once the Python engine has answered. */
  variables: string[];
  variablesExact: boolean;
  /** Values the template gave variables that are not passed, in a render with the current inputs. */
  defaults: Record<string, TemplateDefault>;
  /** The same render with add_generation_prompt flipped, for the lints. */
  flipped: RenderResult | null;
  prefix: PrefixReport | null;
  /**
   * The workspace whose Python render failed and succeeds with tool-call arguments
   * parsed from JSON strings. The hint holds only while it is still the current one.
   */
  stringArguments: Workspace | null;
  engineStatus: Record<EngineId, EngineStatus>;

  /** Template range picked in the Lints or Explain tab. */
  lintRange: [number, number] | null;
  /** Token count the Tokens tab last computed, with the output it was computed for. */
  tokenCount: { repo: string; count: number; output: string } | null;
  /** The tokenizer loaded in the Tokens tab. Opening a model with another one, or another revision, unloads it. */
  tokenizer: LoadedTokenizer | null;
  diff: DiffView;

  hover: Focus | null;
  pinned: Focus | null;
  /** Position of the trace scrubber (index into trace events), or null when not stepping. */
  step: number | null;

  sideTab: SideTab;
  leftTab: LeftTab | null;
  dialog: DialogId | null;
  toast: string | null;
  /** Active lesson, and the workspace to return to when leaving it. */
  lessonId: string | null;
  lessonBackup: Workspace | null;
  /** The saved template the workspace was opened from or last saved as: the one Save updates. */
  savedId: string | null;
  /**
   * The last switch between a model's named templates in the header, to undo on
   * switching away. Kept across reloads and lessons; any other change to the
   * conversation clears it, so it never undoes inputs the user set. It is used
   * only while the selected template has the name it switched to. Opening a
   * model undoes it first (see `openBundle`), and then forgets it.
   */
  templateSwitch: InputsChange | null;

  patchWs(patch: Partial<Workspace>): void;
  /**
   * Loads a different workspace. Unless it is a lesson's own workspace, this
   * also ends the active lesson: what was loaded is now the user's work, to be
   * saved like any other and not swapped for the pre-lesson backup later.
   *
   * `savedId` names the saved template the workspace is a copy of, if any.
   * A lesson leaves it alone: it still belongs to the workspace put back afterwards.
   */
  replaceWs(ws: Workspace, options?: { lesson?: boolean; savedId?: string | null }): void;
  /**
   * Switches to another of the model's named templates, fitting the inputs to it
   * (see `inputsForTemplate`). Edits to the template switched away from are kept
   * with it and come back on switching to it again. A workspace still under the
   * name it was opened with is renamed after the new template.
   */
  switchTemplate(name: string): void;
  /**
   * Opens a model's templates (from the Hub, a file or a paste), keeping the
   * conversation. A switch that is untouched is undone first, so the sample tool
   * or document it added does not follow into the next model, where it could
   * decide which template opens.
   */
  openBundle(bundle: TemplateBundle): void;
  set(patch: Partial<State>): void;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  setDiff(patch: Partial<DiffView>): void;
  notify(message: string): void;
}

const WS_KEY = "jinjr:workspace";
const SAVED_ID_KEY = "jinjr:savedId";
const SWITCH_KEY = "jinjr:templateSwitch";
const SETTINGS_KEY = "jinjr:settings";

const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  enginePref: "auto",
  showWhitespace: true,
  showTurns: true,
  hfToken: "",
  openRouterKey: "",
};

/** By value: the JSON tab writes new arrays even when only a variable was edited. */
const conversationChanged = (a: Workspace, b: Workspace) =>
  (a.messages !== b.messages || a.tools !== b.tools || a.documents !== b.documents) && !sameConversation(a, b);

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** The repo whose tokenizer a workspace uses. */
export const tokenizerRepoOf = (ws: Workspace) => ws.tokenizer.repo ?? ws.source?.repo;
/** Says when two workspaces use the same tokenizer: the same repo at the same revision. */
export const tokenizerKey = (ws: Workspace) => JSON.stringify([tokenizerRepoOf(ws), ws.source?.revision]);

function initialWorkspace(): { ws: Workspace; savedId: string | null; templateSwitch: InputsChange | null; fromLink?: boolean } {
  const shared = decodeShare<SharedWorkspace>(location.hash);
  if (shared) {
    history.replaceState(null, "", location.pathname + location.search);
    return { ws: fromShared(shared, { fromLink: true }), savedId: null, templateSwitch: null, fromLink: true };
  }
  const stored = readJson<SharedWorkspace>(WS_KEY);
  const savedId = readJson<unknown>(SAVED_ID_KEY);
  const templateSwitch = parseInputsChange(readJson<unknown>(SWITCH_KEY));
  return stored
    ? { ws: fromShared(stored), savedId: typeof savedId === "string" ? savedId : null, templateSwitch }
    : { ws: defaultWorkspace(), savedId: null, templateSwitch: null };
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useStore = create<State>((set, get) => {
  const { ws, savedId, templateSwitch, fromLink } = initialWorkspace();
  // A link that holds a comparison opens on it: nothing else on the page says it is there.
  const showCompare = fromLink === true && ws.compare !== null;
  return {
    ...DEFAULT_SETTINGS,
    ...(readJson<Partial<Settings>>(SETTINGS_KEY) ?? {}),
    ws,
    analysis: analyze(ws.template),
    results: {},
    resultTemplate: {},
    variables: [],
    variablesExact: false,
    defaults: {},
    flipped: null,
    prefix: null,
    stringArguments: null,
    engineStatus: { jinja2: { state: "loading" }, hf: { state: "loading" } },
    lintRange: null,
    tokenCount: null,
    tokenizer: null,
    diff: { mode: showCompare ? "template" : "engines", sibling: null, outputOpen: true, examplesOpen: true, sourceOpen: true, ignoreComments: false },
    hover: null,
    pinned: null,
    step: null,
    sideTab: showCompare ? "diff" : "explain",
    leftTab: null,
    dialog: null,
    toast: null,
    lessonId: null,
    lessonBackup: null,
    templateSwitch,
    savedId,

    patchWs: (patch) => {
      const { ws, lessonId } = get();
      const next = { ...ws, ...patch };
      set({
        ws: next,
        // Any other change to the conversation makes it the user's: a switch must not undo it later.
        ...(!lessonId && conversationChanged(ws, next) ? { templateSwitch: null } : {}),
        ...(patch.template !== undefined ? { analysis: analyze(next.template), hover: null, pinned: null, step: null, lintRange: null } : {}),
      });
    },
    replaceWs: (next, options) =>
      set((state) => ({
        // A lesson sets the conversation aside, not what is compared with: that stays when one starts and, as it is by then, when it ends.
        ws: options?.lesson || next === state.lessonBackup ? { ...next, compare: state.ws.compare } : next,
        // Loading a model keeps the conversation; a lesson sets the user's aside and gives it back.
        // Anything else loaded during a lesson keeps the lesson's conversation, which no switch set.
        ...(options?.lesson || next === state.lessonBackup || (!state.lessonId && !conversationChanged(state.ws, next))
          ? {}
          : { templateSwitch: null }),
        analysis: analyze(next.template),
        results: {},
        resultTemplate: {},
        defaults: {},
        hover: null,
        pinned: null,
        step: null,
        flipped: null,
        prefix: null,
        stringArguments: null,
        lintRange: null,
        tokenCount: null,
        ...(tokenizerKey(next) === tokenizerKey(state.ws) ? {} : { tokenizer: null }),
        ...(options?.lesson ? {} : { lessonId: null, lessonBackup: null, savedId: options?.savedId ?? null }),
      })),
    switchTemplate: (name) => {
      const { ws, templateSwitch, patchWs, notify } = get();
      const from = ws.source?.templateName;
      const current = ws.siblings.find((t) => t.name === from);
      // Edits stay with the template they were made to.
      const edited = current !== undefined && current.template !== ws.template;
      const siblings = edited ? ws.siblings.map((t) => (t === current ? { ...t, template: ws.template } : t)) : ws.siblings;
      const next = siblings.find((t) => t.name === name);
      if (!next || name === from) return;
      const label = ws.source?.repo ?? ws.source?.origin;
      const generated = label !== undefined && from !== undefined && ws.name === templateTitle(label, from);
      const fit = inputsForTemplate(name, ws, templateSwitch, from);
      patchWs({
        template: next.template,
        siblings,
        source: { ...ws.source, templateName: name, origin: next.origin },
        ...(generated ? { name: templateTitle(ws.source?.repo ?? next.origin, name) } : {}),
        ...fit.patch,
      });
      // After the patch, which clears the record when it changes the conversation.
      set({ templateSwitch: fit.change });
      const kept = edited ? `Kept your edits to ${from}: they come back when you switch to it` : null;
      const note = [fit.note, kept].filter(Boolean).join(". ");
      if (note) notify(note);
    },
    openBundle: (bundle) => {
      const { ws, templateSwitch, lessonId, replaceWs } = get();
      // During a lesson the conversation is the lesson's, which no switch set.
      const undo =
        !lessonId && templateSwitch && templateSwitch.to === ws.source?.templateName && switchUntouched(templateSwitch, ws)
          ? templateSwitch.previous
          : {};
      replaceWs(workspaceFromBundle(bundle, { ...ws, ...undo }));
      set({ templateSwitch: null });
    },
    set: (patch) => set(patch),
    setSetting: (key, value) => {
      set({ [key]: value } as Pick<State, typeof key>);
      const { theme, enginePref, showWhitespace, showTurns, hfToken, openRouterKey } = get();
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ theme, enginePref, showWhitespace, showTurns, hfToken, openRouterKey }),
      );
    },
    setDiff: (patch) => set((state) => ({ diff: { ...state.diff, ...patch } })),
    notify: (message) => {
      clearTimeout(toastTimer);
      set({ toast: message });
      toastTimer = setTimeout(() => set({ toast: null }), 3200);
    },
  };
});

// Keep the working copy across reloads (lessons are temporary and are not saved).
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((state, previous) => {
  const changed = state.ws !== previous.ws || state.savedId !== previous.savedId || state.templateSwitch !== previous.templateSwitch;
  if (!changed || state.lessonId) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(WS_KEY, JSON.stringify(toSaved(state.ws)));
      localStorage.setItem(SAVED_ID_KEY, JSON.stringify(state.savedId));
      localStorage.setItem(SWITCH_KEY, JSON.stringify(state.templateSwitch));
    } catch {
      // storage full or unavailable: the session still works
    }
  }, 400);
});

/** The engine whose result is shown: Python once it has rendered, the JS engine until then. */
export function activeEngineId(state: Pick<State, "enginePref" | "results">): EngineId {
  if (state.enginePref !== "auto") return state.enginePref;
  return state.results.jinja2 ? "jinja2" : "hf";
}

export function useActiveResult(): { engine: EngineId; result: TracedRender | undefined; fresh: boolean } {
  const engine = useStore(activeEngineId);
  const result = useStore((s) => s.results[engine]);
  const fresh = useStore((s) => s.resultTemplate[engine] === s.ws.template);
  return { engine, result, fresh };
}

/** The trace of the shown result, when it belongs to the current template. */
export function currentTrace(state: Pick<State, "enginePref" | "results" | "resultTemplate" | "ws">) {
  const engine = activeEngineId(state);
  const result = state.results[engine];
  return result?.ok && state.resultTemplate[engine] === state.ws.template ? result.trace : null;
}
