import { renderHfJinja } from "./hfjinja";
import type { WorkerRequest, WorkerResponse } from "./protocol";

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === "init") {
    self.postMessage({ type: "ready", info: "@huggingface/jinja" } satisfies WorkerResponse);
  } else if (request.type === "render") {
    const result = renderHfJinja(request.template, request.context);
    self.postMessage({ type: "result", id: request.id, result } satisfies WorkerResponse);
  } else {
    self.postMessage({ type: "variables", id: request.id, variables: null } satisfies WorkerResponse);
  }
};
