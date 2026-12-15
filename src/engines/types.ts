/** Everything a chat template can see: messages, tools, flags, special tokens, … */
export type RenderContext = Record<string, unknown>;

export interface RenderSuccess {
  ok: true;
  output: string;
}

export interface RenderFailure {
  ok: false;
  /** Human-readable message, e.g. the text passed to `raise_exception`. */
  error: string;
  /** Exception class or category, e.g. `TemplateSyntaxError`. */
  kind?: string;
  /** 1-based template line, when the engine reports one. */
  line?: number;
  /** True when the render was stopped for taking too long. */
  timeout?: boolean;
}

export type RenderResult = RenderSuccess | RenderFailure;

export type EngineId = "jinja2" | "hf";

export interface Engine {
  id: EngineId;
  render(template: string, context: RenderContext): Promise<RenderResult>;
}

/**
 * The transformers version `transformers_env.py` was last checked against with
 * `pnpm parity`. Kept equal to the version named in that file's comment (a test checks).
 */
export const TRANSFORMERS_PARITY_VERSION = "5.27.0";

export const ENGINE_LABELS: Record<EngineId, string> = {
  jinja2: "Python Jinja2",
  hf: "@huggingface/jinja",
};

export const ENGINE_NOTES: Record<EngineId, string> = {
  jinja2: "Real Jinja2 running in your browser, configured like transformers' apply_chat_template.",
  hf: "The JavaScript engine used by transformers.js and the Hugging Face Hub.",
};
