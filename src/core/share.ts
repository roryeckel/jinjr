/** Share links: the whole workspace, compressed into the URL fragment. Nothing is uploaded. */
import LZString from "lz-string";

const PREFIX = "#w=";

export function encodeShare(data: unknown): string {
  return PREFIX + LZString.compressToEncodedURIComponent(JSON.stringify(data));
}

export function decodeShare<T>(hash: string): T | null {
  if (!hash.startsWith(PREFIX)) return null;
  try {
    const json = LZString.decompressFromEncodedURIComponent(hash.slice(PREFIX.length));
    return json ? (JSON.parse(json) as T) : null;
  } catch {
    return null;
  }
}
