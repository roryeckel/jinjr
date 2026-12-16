import type { RenderContext, RenderResult, TemplateVariables } from "./types";

export type WorkerRequest =
  | { type: "init"; base: string }
  | { type: "render"; id: number; template: string; context: RenderContext; continueFinal?: boolean | string }
  /** With a context, the template is also rendered to see which defaults it uses. */
  | { type: "variables"; id: number; template: string; context: RenderContext | null; continueFinal?: boolean | string };

export type WorkerResponse =
  | { type: "ready"; info: string }
  | { type: "failed"; error: string }
  | { type: "result"; id: number; result: RenderResult }
  | { type: "variables"; id: number; answer: TemplateVariables | null };
