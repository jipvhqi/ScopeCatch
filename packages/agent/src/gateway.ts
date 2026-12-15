/**
 * The one place ScopeCatch talks to a model. Callers describe what they want
 * and the shape of the answer; which provider answers is configuration.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { claudeApi } from "./api.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

export interface ModelImage {
  id: string;
  mediaType: string;
  /** Base64. */
  data: string;
  /** Identifies the picture even if resizing it gives slightly different bytes on another computer. */
  fingerprint: string;
}

export interface ModelRequest {
  model: string;
  effort: "low" | "medium" | "high";
  system: string;
  prompt: string;
  images: ModelImage[];
  /** JSON Schema for the answer. */
  schema: Record<string, unknown>;
}

export interface ModelReply {
  output: unknown;
  usage: { inputTokens: number; outputTokens: number; listCostUsd: number; latencyMs: number };
  /** Why a first attempt failed, if this answer came from a retry. */
  retriedAfter?: string;
}

export type Provider = (request: ModelRequest) => Promise<ModelReply>;

/** Asks for an answer matching `schema`, and checks it rather than trusting it. */
export async function generate<T extends z.ZodType>(
  provider: Provider,
  request: Omit<ModelRequest, "schema">,
  schema: T,
): Promise<{ output: z.infer<T>; usage: ModelReply["usage"] }> {
  const reply = await provider({ ...request, schema: z.toJSONSchema(schema) });
  return { output: schema.parse(reply.output), usage: reply.usage };
}

/** The slowest eval call so far took about 20 seconds. Longer than this means it has stalled. */
const CLI_TIMEOUT_MS = 90_000;

const cliResult = z.object({
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(), // missing when the call failed
  duration_ms: z.number(),
  total_cost_usd: z.number(),
  usage: z.object({
    input_tokens: z.number(),
    output_tokens: z.number(),
    cache_creation_input_tokens: z.number().default(0),
    cache_read_input_tokens: z.number().default(0),
  }),
});

/**
 * Local development provider: runs Claude Code with the developer's own login,
 * so no API key is needed. Not suitable for serving other users.
 *
 * It runs as a bare model: no tools, MCP servers, settings or project files.
 */
const callCli: Provider = async (request) => {
  const { $schema: _, ...schema } = request.schema; // the CLI rejects this label
  const args = [
    "--print", "--model", request.model, "--effort", request.effort,
    "--system-prompt", request.system, "--json-schema", JSON.stringify(schema),
    "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--safe-mode", "--strict-mcp-config", "--no-session-persistence",
  ];
  const content = [
    ...request.images.flatMap(({ id, mediaType, data }) => [
      { type: "text", text: `Site photo ${id}:` },
      { type: "image", source: { type: "base64", media_type: mediaType, data } },
    ]),
    { type: "text", text: request.prompt },
  ];
  // Drop the parent session's settings, and any API key, so runs are repeatable
  // and are never billed to an API account by surprise.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/.test(key)));
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn("claude", args, { cwd: tmpdir(), env, timeout: CLI_TIMEOUT_MS });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("error", reject);
    child.on("close", (code) =>
      out ? resolve(out) : reject(new Error(`claude exited with ${code ?? "a timeout"}: ${err.slice(0, 500)}`)));
    child.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
  });
  const last = stdout.trim().split("\n").map((line) => JSON.parse(line)).findLast((event) => event.type === "result");
  if (!last) throw new Error("claude stalled or ended without a result");
  const result = cliResult.parse(last);
  if (result.is_error || result.structured_output === undefined) {
    throw new Error(`Model call failed: ${result.result ?? "no structured output"}`);
  }
  const { usage } = result;
  return {
    output: result.structured_output,
    usage: {
      inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      outputTokens: usage.output_tokens,
      listCostUsd: result.total_cost_usd,
      latencyMs: result.duration_ms,
    },
  };
};

/**
 * Tries once more when a call stalls or dies, which the command line does now
 * and then. Answers that arrive but don't fit the schema are not retried here:
 * asking again until something passes would hide a real problem.
 */
export const withRetry = (provider: Provider): Provider => async (request) => {
  try {
    return await provider(request);
  } catch (error) {
    console.error(`Model call failed, trying once more: ${(error as Error).message}`);
    return { ...(await provider(request)), retriedAfter: (error as Error).message };
  }
};

export const claudeCli = withRetry(callCli);

/**
 * Uses the developer's own Claude login unless SCOPECATCH_PROVIDER=api. A key
 * lying around in the environment isn't enough, so nobody is billed by surprise.
 */
export function providerFromEnv(env = process.env): Provider {
  const choice = env.SCOPECATCH_PROVIDER ?? "cli";
  if (choice === "cli") return claudeCli;
  if (choice !== "api") throw new Error("SCOPECATCH_PROVIDER must be cli or api.");
  if (!env.ANTHROPIC_API_KEY) throw new Error("SCOPECATCH_PROVIDER=api needs ANTHROPIC_API_KEY.");
  return withRetry(claudeApi(env.ANTHROPIC_API_KEY));
}

/** Any change to the model, prompt, records, photos or schema gives a different key. */
const keyOf = ({ images, ...request }: ModelRequest) =>
  createHash("sha256")
    .update(JSON.stringify({ ...request, images: images.map(({ id, fingerprint }) => [id, fingerprint]) }))
    .digest("hex").slice(0, 16);

/** Saves every reply, so the same run can be replayed without a model. */
export const recording = (provider: Provider, folder: string): Provider => async (request) => {
  const reply = await provider(request);
  mkdirSync(folder, { recursive: true });
  const { model, effort } = request;
  writeFileSync(join(folder, `${keyOf(request)}.json`), `${JSON.stringify({ model, effort, ...reply }, null, 2)}\n`);
  return reply;
};

/** Uses a saved reply when there is one, and otherwise calls the model and saves its reply. */
export const recordMissing = (provider: Provider, folder: string): Provider => async (request) =>
  existsSync(join(folder, `${keyOf(request)}.json`)) ? replay(folder)(request) : recording(provider, folder)(request);

/** Answers only from saved replies. Never calls a model. */
export const replay = (folder: string): Provider => async (request) => {
  const file = join(folder, `${keyOf(request)}.json`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ModelReply;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error("No recording matches this request. The prompt, records or model changed; run again with --new or --live.");
  }
};
