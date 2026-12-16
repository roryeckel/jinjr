import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkerEngine } from "../src/engines/pool";
import type { WorkerRequest, WorkerResponse } from "../src/engines/protocol";

/**
 * A stand-in for a Web Worker that answers in order, one request at a time,
 * and never answers templates that contain "LOOP" (nor anything after them).
 */
class FakeWorker {
  static started = 0;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  received: WorkerRequest[] = [];
  private stuck = false;
  private terminated = false;

  constructor() {
    FakeWorker.started++;
  }

  private answer(message: WorkerResponse) {
    queueMicrotask(() => !this.terminated && this.onmessage?.({ data: message } as MessageEvent<WorkerResponse>));
  }

  postMessage(request: WorkerRequest) {
    this.received.push(request);
    if (request.type === "init") return this.answer({ type: "ready", info: "fake" });
    if (this.stuck) return;
    // Looking for defaults renders the template too; listing names alone does not.
    const slow = request.type === "render" ? "LOOP" : "SLOW DEFAULTS";
    if (request.template.includes(slow) && (request.type === "render" || request.context)) {
      this.stuck = true;
      return;
    }
    if (request.type === "variables") return this.answer({ type: "variables", id: request.id, answer: { variables: [], defaults: {}, output: null } });
    this.answer({ type: "result", id: request.id, result: { ok: true, output: request.template } });
  }

  terminate() {
    this.terminated = true;
  }
}

const newEngine = () => new WorkerEngine("hf", () => new FakeWorker() as unknown as Worker);

describe("worker engine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWorker.started = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("renders through the worker", async () => {
    const engine = newEngine();
    await expect(engine.render("hello", {})).resolves.toEqual({ ok: true, output: "hello" });
  });

  it("fails a request that cannot be sent to the worker, without holding up the next one", async () => {
    const engine = newEngine();
    await engine.render("warm up", {});
    const spy = vi.spyOn(FakeWorker.prototype, "postMessage").mockImplementationOnce(() => {
      throw new DOMException("could not be cloned", "DataCloneError");
    });
    await expect(engine.render("deep", {})).resolves.toMatchObject({ ok: false, kind: "EngineError", error: expect.stringContaining("could not be cloned") });
    spy.mockRestore();
    await expect(engine.render("next", {})).resolves.toEqual({ ok: true, output: "next" });
    // Nothing was left for the watchdog to blame: no restart.
    await vi.advanceTimersByTimeAsync(5000);
    expect(FakeWorker.started).toBe(1);
  });

  it("stops a render that takes too long and does not send it again", async () => {
    const engine = newEngine();
    const first = engine.render("LOOP", { messages: [] });
    await vi.advanceTimersByTimeAsync(4100);
    await expect(first).resolves.toMatchObject({ ok: false, timeout: true });
    expect(FakeWorker.started).toBe(2);

    // The same template and inputs would only stop the new worker too.
    await expect(engine.render("LOOP", { messages: [] })).resolves.toMatchObject({ ok: false, timeout: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeWorker.started).toBe(2);

    // Anything else still renders.
    await expect(engine.render("fine", { messages: [] })).resolves.toEqual({ ok: true, output: "fine" });
  });

  it("gives up on a template that keeps running out of time", async () => {
    const engine = newEngine();
    for (const n of [1, 2, 3]) {
      const attempt = engine.render("LOOP", { n });
      await vi.advanceTimersByTimeAsync(4100);
      await expect(attempt).resolves.toMatchObject({ timeout: true });
    }
    expect(FakeWorker.started).toBe(4);
    await expect(engine.render("LOOP", { n: 4 })).resolves.toMatchObject({ timeout: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeWorker.started).toBe(4);
  });

  it("re-sends requests that were only waiting behind the stuck one", async () => {
    const engine = newEngine();
    const stuck = engine.render("LOOP", {});
    const waiting = engine.render("after", {});
    const variables = engine.variables("after", {});
    await vi.advanceTimersByTimeAsync(4100);
    await expect(stuck).resolves.toMatchObject({ timeout: true });
    await expect(waiting).resolves.toEqual({ ok: true, output: "after" });
    await expect(variables).resolves.toEqual({ variables: [], defaults: {}, output: null });
  });

  it("lists variables without rendering again for inputs that ran out of time looking for defaults", async () => {
    const engine = newEngine();
    // The second is already waiting when the first runs out of time.
    const both = [engine.variables("SLOW DEFAULTS", {}), engine.variables("SLOW DEFAULTS", {})];
    await vi.advanceTimersByTimeAsync(4100);
    const names = { variables: [], defaults: {}, output: null };
    await expect(Promise.all(both)).resolves.toEqual([null, names]);
    await expect(engine.variables("SLOW DEFAULTS", {})).resolves.toEqual(names);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeWorker.started).toBe(2);
  });

  it("still renders a template that ran out of time looking for defaults", async () => {
    const engine = newEngine();
    for (const n of [1, 2, 3]) {
      const attempt = engine.variables("SLOW DEFAULTS", { n });
      await vi.advanceTimersByTimeAsync(4100);
      await expect(attempt).resolves.toBeNull();
    }
    await expect(engine.render("SLOW DEFAULTS", { n: 1 })).resolves.toEqual({ ok: true, output: "SLOW DEFAULTS" });
  });

  it("does not count time spent in the queue against a request", async () => {
    const engine = newEngine();
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => engine.render(`t${i}`, {})));
    expect(results.every((r) => r.ok)).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeWorker.started).toBe(1);
  });
});
