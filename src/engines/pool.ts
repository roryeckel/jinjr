/**
 * Runs each Jinja engine in its own Web Worker, so a slow or looping template
 * can be stopped: when a render takes too long the worker is terminated and a
 * fresh one is started.
 */
import type { WorkerRequest, WorkerResponse } from "./protocol";
import type { Engine, EngineId, RenderContext, RenderResult } from "./types";

export type EngineStatus =
  | { state: "loading" }
  | { state: "ready"; info: string }
  | { state: "failed"; error: string };

type Pending =
  | { kind: "render"; resolve: (result: RenderResult) => void; timer: ReturnType<typeof setTimeout> }
  | { kind: "variables"; resolve: (variables: string[] | null) => void; timer: ReturnType<typeof setTimeout> };

const RENDER_TIMEOUT_MS = 4000;

export class WorkerEngine implements Engine {
  status: EngineStatus = { state: "loading" };
  private worker!: Worker;
  private ready!: Promise<boolean>;
  private pending = new Map<number, Pending>();
  private nextId = 1;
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
          clearTimeout(pending.timer);
          if (message.type === "result" && pending.kind === "render") pending.resolve(message.result);
          else if (message.type === "variables" && pending.kind === "variables") pending.resolve(message.variables);
        }
      };
      worker.onerror = (event) => {
        this.setStatus({ state: "failed", error: event.message || "The engine could not start." });
        resolve(false);
      };
    });
    worker.postMessage({ type: "init", base: this.base } satisfies WorkerRequest);
  }

  /** Stops a stuck worker, fails everything it was doing, and starts a new one. */
  private restart(reason: string) {
    this.worker.terminate();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      if (pending.kind === "render") pending.resolve({ ok: false, error: reason, kind: "Timeout", timeout: true });
      else pending.resolve(null);
    }
    this.pending.clear();
    this.start();
  }

  async render(template: string, context: RenderContext, continueFinal?: boolean | string): Promise<RenderResult> {
    if (!(await this.ready)) {
      return { ok: false, error: this.status.state === "failed" ? this.status.error : "Engine unavailable", kind: "EngineError" };
    }
    return new Promise((resolve) => {
      const id = this.nextId++;
      const timer = setTimeout(
        () => this.restart("Stopped after 4 seconds. The template probably loops forever."),
        RENDER_TIMEOUT_MS,
      );
      this.pending.set(id, { kind: "render", resolve, timer });
      this.worker.postMessage({ type: "render", id, template, context, continueFinal } satisfies WorkerRequest);
    });
  }

  /** Variables the template reads; null when this engine cannot tell. */
  async variables(template: string): Promise<string[] | null> {
    if (!(await this.ready)) return null;
    return new Promise((resolve) => {
      const id = this.nextId++;
      const timer = setTimeout(() => this.restart("Stopped after 4 seconds."), RENDER_TIMEOUT_MS);
      this.pending.set(id, { kind: "variables", resolve, timer });
      this.worker.postMessage({ type: "variables", id, template } satisfies WorkerRequest);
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
