/**
 * Reading the chat template out of a GGUF model file.
 *
 * GGUF stores metadata as key/value pairs at the start of the file, so only the
 * header has to be read: a few megabytes at most, even for a 40 GB model. This
 * small reader handles local files; remote files go through @huggingface/gguf,
 * which fetches the header with HTTP range requests.
 */
import { normalizeNewlines } from "./lexer";
import type { TemplateBundle } from "./hub";

const MAX_HEADER_BYTES = 64 * 1024 * 1024;

/** Reads sequentially from a Blob, fetching more bytes as needed. */
class BlobReader {
  private view = new DataView(new ArrayBuffer(0));
  private base = 0;
  private pos = 0;

  constructor(private blob: Blob) {}

  private async need(bytes: number) {
    const offset = this.pos - this.base;
    if (offset + bytes <= this.view.byteLength) return;
    if (this.pos + bytes > this.blob.size || this.pos + bytes > MAX_HEADER_BYTES) {
      throw new Error("This does not look like a valid GGUF file (the header is truncated or too large).");
    }
    const size = Math.max(bytes, 2 * 1024 * 1024);
    this.view = new DataView(await this.blob.slice(this.pos, this.pos + size).arrayBuffer());
    this.base = this.pos;
  }

  async u32() {
    await this.need(4);
    const v = this.view.getUint32(this.pos - this.base, true);
    this.pos += 4;
    return v;
  }

  async u64() {
    await this.need(8);
    const v = this.view.getBigUint64(this.pos - this.base, true);
    this.pos += 8;
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("GGUF value out of range.");
    return Number(v);
  }

  async skip(bytes: number) {
    this.pos += bytes;
    if (this.pos > this.blob.size) throw new Error("GGUF header is truncated.");
  }

  async string() {
    const length = await this.u64();
    await this.need(length);
    const offset = this.view.byteOffset + (this.pos - this.base);
    const text = new TextDecoder().decode(new Uint8Array(this.view.buffer, offset, length));
    this.pos += length;
    return text;
  }
}

// GGUF value types: 0-7 and 10-12 are fixed-size numbers/bools, 8 is string, 9 is array.
const FIXED_SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

async function readValue(reader: BlobReader, type: number, keep: boolean): Promise<unknown> {
  if (type === 8) return reader.string();
  if (type === 9) {
    const itemType = await reader.u32();
    const count = await reader.u64();
    if (itemType in FIXED_SIZE) {
      await reader.skip(FIXED_SIZE[itemType] * count);
      return undefined;
    }
    const items: unknown[] = [];
    for (let i = 0; i < count; i++) {
      const item = await readValue(reader, itemType, keep);
      if (keep) items.push(item);
    }
    return keep ? items : undefined;
  }
  if (type === 4) return reader.u32();
  if (type in FIXED_SIZE) {
    await reader.skip(FIXED_SIZE[type]);
    return undefined;
  }
  throw new Error(`Unknown GGUF value type ${type}.`);
}

/** Reads the string and token-id metadata of a GGUF file. */
export async function readGgufMetadata(blob: Blob): Promise<Record<string, unknown>> {
  const reader = new BlobReader(blob);
  if ((await reader.u32()) !== 0x46554747) throw new Error("Not a GGUF file.");
  const version = await reader.u32();
  if (version < 2 || version > 3) throw new Error(`GGUF version ${version} is not supported.`);
  await reader.u64(); // tensor count
  const count = await reader.u64();
  const metadata: Record<string, unknown> = {};
  for (let i = 0; i < count; i++) {
    const key = await reader.string();
    const type = await reader.u32();
    // The vocabulary is huge; only keep it when asked for through the token ids below.
    const keep = key === "tokenizer.ggml.tokens" || !key.startsWith("tokenizer.ggml.");
    const value = await readValue(reader, type, keep);
    if (value !== undefined) metadata[key] = value;
  }
  return metadata;
}

export function bundleFromGgufMetadata(metadata: Record<string, unknown>, origin: string): TemplateBundle {
  const bundle: TemplateBundle = {
    templates: [],
    specialTokens: {},
    addBosToken: null,
    addedTokens: [],
    hasTokenizerJson: false,
    notes: [],
  };
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value !== "string") continue;
    if (key === "tokenizer.chat_template") {
      bundle.templates.unshift({ name: "default", template: normalizeNewlines(value), origin });
    } else if (key.startsWith("tokenizer.chat_template.")) {
      bundle.templates.push({ name: key.slice("tokenizer.chat_template.".length), template: normalizeNewlines(value), origin });
    }
  }
  const tokens = metadata["tokenizer.ggml.tokens"];
  if (Array.isArray(tokens)) {
    for (const [name, key] of [
      ["bos_token", "tokenizer.ggml.bos_token_id"],
      ["eos_token", "tokenizer.ggml.eos_token_id"],
      ["pad_token", "tokenizer.ggml.padding_token_id"],
      ["unk_token", "tokenizer.ggml.unknown_token_id"],
    ]) {
      const id = metadata[key];
      if (typeof id === "number" && typeof tokens[id] === "string") bundle.specialTokens[name] = tokens[id] as string;
    }
  }
  if (!bundle.templates.length) throw new Error("This GGUF file has no chat template in its metadata.");
  return bundle;
}

export async function importGgufFile(file: File): Promise<TemplateBundle> {
  return bundleFromGgufMetadata(await readGgufMetadata(file), file.name);
}

/** True for URLs on the Hugging Face Hub, the only place the user's Hub token may be sent. */
export function isHubUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && ["huggingface.co", "www.huggingface.co", "hf.co"].includes(hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * The address of the file itself. On the Hub, the page people copy from the
 * address bar (`/org/model/blob/main/x.gguf`) is a web page about the file;
 * the file is at the same path under `/resolve/`.
 */
export function ggufFileUrl(url: string): string {
  if (!isHubUrl(url)) return url;
  const parsed = new URL(url);
  parsed.pathname = parsed.pathname.replace(/^(\/[^/]+\/[^/]+)\/blob\//, "$1/resolve/");
  return parsed.href;
}

/** Reads the header of a remote GGUF file (only the first few megabytes are downloaded). */
export async function importGgufUrl(address: string, token?: string): Promise<TemplateBundle> {
  const url = ggufFileUrl(address);
  const { gguf } = await import("@huggingface/gguf");
  // A .gguf URL can point anywhere; the token goes to the Hub and nowhere else.
  const headers = token && isHubUrl(url) ? { Authorization: `Bearer ${token}` } : undefined;
  const { metadata } = await gguf(url, headers ? { additionalFetchHeaders: headers } : undefined);
  return bundleFromGgufMetadata(metadata as Record<string, unknown>, url.split("/").pop() ?? "GGUF");
}
