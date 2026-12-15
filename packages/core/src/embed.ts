import { fileURLToPath } from "node:url";

/** Turns each text into a vector of 384 numbers. Similar meanings give similar vectors. */
export type Embedder = (texts: string[], kind: "query" | "passage") => Promise<number[][]>;

const MODEL = "Xenova/bge-small-en-v1.5";
/** This model was trained to expect this prefix on searches, but not on stored text. */
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";
const MODEL_CACHE = fileURLToPath(new URL("../../../.data/models", import.meta.url));

let loading: ReturnType<typeof load> | undefined;
async function load() {
  // Loaded only when needed, because the library is large and slow to start.
  const { env, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = MODEL_CACHE;
  return pipeline("feature-extraction", MODEL, { dtype: "q8" });
}

/**
 * Runs on this computer, so notes and job history aren't sent anywhere. The
 * first use downloads the model (about 33 MB) from Hugging Face.
 */
export const localEmbedder: Embedder = async (texts, kind) => {
  const model = await (loading ??= load());
  const output = await model(texts.map((t) => (kind === "query" ? QUERY_PREFIX + t : t)), { pooling: "cls", normalize: true });
  return output.tolist() as number[][];
};
