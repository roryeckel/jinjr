/**
 * Runs each Jinja engine in its own Web Worker, so a slow or looping template
 * can be stopped: when a render takes too long the worker is terminated and a
 * fresh one is started.
 *
 * The render that ran out of time is remembered and not sent again, because
 * the same template with the same inputs would only stop the new worker too.
 * Requests that were merely waiting behind it are sent to the new worker.
 */
import type { WorkerRequest, WorkerResponse } from "./protocol";
import type { Engine, EngineId, RenderContext, RenderFailure, RenderResult, TemplateVariables } from "./types";

export type EngineStatus =
  | { state: "loading" }
  | { state: "ready"; info: string }
  | { state: "failed"; error: string };

type Outstanding =
  | { kind: "render"; resolve: (result: RenderResult) => void }
  | { kind: "variables"; resolve: (answer: TemplateVariables | null) => void };

type Pending = Outstanding & {
  request: WorkerRequest;
  /** Identifies the inputs a request renders with; unset when it renders nothing. */
  inputs?: string;
};

const RENDER_TIMEOUT_MS = 4000;
/** A template that ran out of time with this many different inputs is not tried with others. */
const GIVE_UP_AFTER = 3;
const REMEMBERED_TEMPLATES = 16;

const TIMED_OUT: RenderFailure = {
  ok: false,
  error: "Stopped after 4 seconds. The template probably loops forever. Change the template or its inputs to try again.",
  kind: "Timeout",
  timeout: true,
};

/**
 * Looking for defaults takes longer than rendering, so running out of time there says
 * nothing about the render itself: the two are remembered apart.
 */
const memoryKey = (request: { type: "render" | "variables"; template: string }) =>
  `${request.type}\0${request.template}`;

export class WorkerEngine implements Engine {
  status: EngineStatus = { state: "loading" };
  private worker!: Worker;
  private ready!: Promise<boolean>;
  /** Requests the worker has not answered yet, oldest first. It answers them in that order. */
  private pending = new Map<number, Pending>();
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;
  /** Template (see `memoryKey`) → the inputs it ran out of time with. */
  private timedOut = new Map<string, Set<string>>();
  private listeners = new Set<(status: EngineStatus) => void>();

  constructor(
    readonly id: EngineId,
    private spawn: () => Worker,
    private base = "",
  ) {
    this.start();
  }

  onStatus(listener: (status: EngineStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => this.listeners.delete(listener);
  }

  private setStatus(status: EngineStatus) {
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }

  private start() {
    this.setStatus({ state: "loading" });
    const worker = (this.worker = this.spawn());
    this.ready = new Promise((resolve) => {
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const message = event.data;
        if (message.type === "ready") {
          this.setStatus({ state: "ready", info: message.info });
          resolve(true);
        } else if (message.type === "failed") {
          this.setStatus({ state: "failed", error: message.error });
          resolve(false);
        } else {
          const pending = this.pending.get(message.id);
          if (!pending) return;
          this.pending.delete(message.id);
          this.watch();
          if (message.type === "result" && pending.kind === "render") pending.resolve(message.result);
          else if (message.type === "variables" && pending.kind === "variables") pending.resolve(message.answer);
        }
      };
      worker.onerror = (event) => {
        this.setStatus({ state: "failed", error: event.message || "The engine could not start." });
        resolve(false);
      };
    });
    worker.postMessage({ type: "init", base: this.base } satisfies WorkerRequest);
  }

  /** Starts the clock for the request the worker is on now: the oldest one. */
  private watch() {
    clearTimeout(this.watchdog);
    const oldest = this.pending.keys().next();
    this.watchdog = oldest.done ? undefined : setTimeout(() => this.restart(oldest.value), RENDER_TIMEOUT_MS);
  }

  private send(id: number, entry: Pending) {
    const idle = this.pending.size === 0;
    this.pending.set(id, entry);
    try {
      this.worker.postMessage(entry.request);
    } catch (err) {
      // A request that cannot be copied to the worker (nested too deeply, say) gets no answer:
      // left pending, it would hold the queue until the watchdog blamed and restarted the worker.
      this.pending.delete(id);
      const error = `Could not send this to the engine: ${err instanceof Error ? err.message : String(err)}`;
      if (entry.kind === "render") entry.resolve({ ok: false, error, kind: "EngineError" });
      else entry.resolve(null);
      return;
    }
    // Time spent queued behind other requests does not count against this one.
    if (idle) this.watch();
  }

  /**
   * Stops a stuck worker and starts a new one. The request it was working on
   * fails; the ones queued behind it are sent again once the new worker is up.
   */
  private restart(stuckId: number) {
    this.worker.terminate();
    clearTimeout(this.watchdog);
    const stuck = this.pending.get(stuckId);
    const waiting = [...this.pending].filter(([id]) => id !== stuckId);
    this.pending.clear();

    if (stuck && stuck.request.type !== "init" && stuck.inputs !== undefined) this.remember(memoryKey(stuck.request), stuck.inputs);
    if (stuck?.kind === "render") stuck.resolve(TIMED_OUT);
    else stuck?.resolve(null);

    this.start();
    void this.ready.then((ok) => {
      for (const [id, entry] of waiting) {
        if (entry.kind === "variables") {
          const { request, inputs } = entry;
          if (!ok) entry.resolve(null);
          else if (request.type === "variables" && inputs !== undefined && this.gaveUp(memoryKey(request), inputs)) {
            this.send(id, { ...entry, request: { ...request, context: null }, inputs: undefined });
          } else this.send(id, entry);
        } else if (!ok) {
          entry.resolve({ ok: false, error: "The engine stopped before this could render.", kind: "EngineError" });
        } else if (entry.request.type === "render" && this.gaveUp(memoryKey(entry.request), entry.inputs ?? "")) {
          entry.resolve(TIMED_OUT);
        } else this.send(id, entry);
      }
    });
  }

  /** True when rendering this would only stop the worker again. */
  private gaveUp(key: string, inputs: string): boolean {
    const seen = this.timedOut.get(key);
    return seen !== undefined && (seen.has(inputs) || seen.size >= GIVE_UP_AFTER);
  }

  private remember(key: string, inputs: string) {
    let seen = this.timedOut.get(key);
    if (!seen) {
      if (this.timedOut.size >= REMEMBERED_TEMPLATES) this.timedOut.delete(this.timedOut.keys().next().value!);
      this.timedOut.set(key, (seen = new Set()));
    }
    seen.add(inputs);
  }

  async render(template: string, context: RenderContext, continueFinal?: boolean | string): Promise<RenderResult> {
    if (!(await this.ready)) {
      return { ok: false, error: this.status.state === "failed" ? this.status.error : "Engine unavailable", kind: "EngineError" };
    }
    const inputs = JSON.stringify([context, continueFinal ?? false]);
    if (this.gaveUp(memoryKey({ type: "render", template }), inputs)) return TIMED_OUT;
    return new Promise((resolve) => {
      const request: WorkerRequest = { type: "render", id: this.nextId++, template, context, continueFinal };
      this.send(request.id, { kind: "render", resolve, request, inputs });
    });
  }

  /**
   * Variables the template reads, and with a context the defaults it gives those that are not
   * passed; null when this engine cannot tell. Inputs that ran out of time are not rendered again.
   */
  async variables(template: string, context: RenderContext | null, continueFinal?: boolean | string): Promise<TemplateVariables | null> {
    if (!(await this.ready)) return null;
    const key = JSON.stringify([context, continueFinal ?? false]);
    const renders = context !== null && !this.gaveUp(memoryKey({ type: "variables", template }), key);
    const inputs = renders ? key : undefined;
    return new Promise((resolve) => {
      const request: WorkerRequest = { type: "variables", id: this.nextId++, template, context: renders ? context : null, continueFinal };
      this.send(request.id, { kind: "variables", resolve, request, inputs });
    });
  }
}

let engines: { jinja2: WorkerEngine; hf: WorkerEngine } | null = null;

/** The two engines, started on first use. */
export function getEngines() {
  engines ??= {
    hf: new WorkerEngine("hf", () => new Worker(new URL("./hfjinja.worker.ts", import.meta.url), { type: "module" })),
    jinja2: new WorkerEngine(
      "jinja2",
      () => new Worker(new URL("./pyodide.worker.ts", import.meta.url), { type: "module" }),
      new URL("pyodide/", document.baseURI).href,
    ),
  };
  return engines;
}
