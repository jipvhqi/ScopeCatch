/**
 * Calls the Claude API with a key. This is the provider for a server, where
 * nobody is logged in to Claude Code.
 *
 * It is plain HTTP rather than the official SDK because ScopeCatch makes one
 * kind of request. Streaming or tool calls would be a reason to switch.
 */
import { z } from "zod";
import type { Provider } from "./gateway.ts";

/**
 * US dollars per million tokens, at list price. The API reports tokens, not
 * cost, and the spending limits need a cost. A model with no price here is refused.
 * Haiku's price is for prompts of up to 100,000 tokens, and it rises beyond that.
 */
const PRICES: Record<string, { input: number; output: number; upTo?: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, upTo: 100_000 },
};
const HAIKU_LONG = { input: 0.5, output: 2.5 };

const MAX_TOKENS = 16_000;
const TIMEOUT_MS = 90_000;

const reply = z.object({
  stop_reason: z.string(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
});
const failure = z.object({ error: z.object({ message: z.string() }) });

/**
 * The API accepts only part of JSON Schema, so number ranges and similar rules
 * are left out. Nothing is lost: `generate` checks every answer against the full schema.
 */
const UNSUPPORTED = new Set([
  "$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "maxItems",
]);
export function supportedSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(supportedSchema);
  if (typeof schema !== "object" || schema === null) return schema;
  return Object.fromEntries(Object.entries(schema).filter(([key]) => !UNSUPPORTED.has(key)).map(([key, value]) =>
    // Under "properties", the keys are field names, not rules.
    [key, key === "properties"
      ? Object.fromEntries(Object.entries(value as object).map(([name, field]) => [name, supportedSchema(field)]))
      : supportedSchema(value)]));
}

export const claudeApi = (apiKey: string, baseUrl = "https://api.anthropic.com"): Provider => async (request) => {
  const price = PRICES[request.model];
  if (!price) throw new Error(`No price is known for ${request.model}, so its spending couldn't be limited. Add it to api.ts.`);
  const started = Date.now();
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2026-10-21" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model: request.model,
      max_tokens: MAX_TOKENS,
      system: request.system,
      output_config: { effort: request.effort, format: { type: "json_schema", schema: supportedSchema(request.schema) } },
      messages: [{
        role: "user",
        content: [
          ...request.images.flatMap(({ id, mediaType, data }) => [
            { type: "text", text: `Site photo ${id}:` },
            { type: "image", source: { type: "base64", media_type: mediaType, data } },
          ]),
          { type: "text", text: request.prompt },
        ],
      }],
    }),
  });
  if (!response.ok) {
    const problem = failure.safeParse(await response.json().catch(() => null));
    throw new Error(`The Claude API answered ${response.status}: ${problem.success ? problem.data.error.message : response.statusText}`);
  }
  const { stop_reason, content, usage } = reply.parse(await response.json());
  // "refusal" and "max_tokens" arrive as successful responses with an unusable answer.
  if (stop_reason !== "end_turn") throw new Error(`The model stopped early: ${stop_reason}`);
  const text = content.filter((block) => block.type === "text").map((block) => block.text ?? "").join("");

  const { input, output } = price.upTo && usage.input_tokens > price.upTo ? HAIKU_LONG : price;
  return {
    output: JSON.parse(text),
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      listCostUsd: (usage.input_tokens * input + usage.output_tokens * output) / 1_000_000,
      latencyMs: Date.now() - started,
    },
  };
};
