import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { localEmbedder, type Embedder } from "@scopecatch/core";

const FILE = new URL("../recordings/embeddings.json", import.meta.url);
const saved: Record<string, string> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};

const encode = (vector: number[]) => Buffer.from(new Float32Array(vector).buffer).toString("base64");
const decode = (text: string) => {
  const bytes = Buffer.from(text, "base64");
  return [...new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))];
};

/**
 * Reuses saved vectors, so replaying an eval needs no model download and finds
 * the same past jobs on every computer. New texts are embedded and saved.
 */
export const recordedEmbedder: Embedder = async (texts, kind) => {
  const keys = texts.map((text) => createHash("sha256").update(`${kind}:${text}`).digest("hex").slice(0, 16));
  const missing = [...new Set(texts.filter((_, i) => !saved[keys[i]!]))];
  if (missing.length > 0) {
    const vectors = await localEmbedder(missing, kind);
    for (const [i, text] of texts.entries()) {
      const at = missing.indexOf(text);
      if (at >= 0) saved[keys[i]!] = encode(vectors[at]!);
    }
    writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(Object.entries(saved).sort()), null, 1)}\n`);
  }
  return keys.map((key) => decode(saved[key]!));
};
