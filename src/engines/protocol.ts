import type { RenderContext, RenderResult } from "./types";

export type WorkerRequest =
  | { type: "init"; base: string }
  | { type: "render"; id: number; template: string; context: RenderContext; continueFinal?: boolean | string }
  | { type: "variables"; id: number; template: string };

export type WorkerResponse =
  | { type: "ready"; info: string }
  | { type: "failed"; error: string }
  | { type: "result"; id: number; result: RenderResult }
  | { type: "variables"; id: number; variables: string[] | null };
