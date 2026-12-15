import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { claudeApi } from "../src/api.ts";
import { generate, providerFromEnv } from "../src/gateway.ts";

/** A stand-in for the Claude API on this computer. These tests don't show that the real one accepts the request. */
let server: Server;
let seen: { headers: Record<string, unknown>; body: any };
let answer: { status: number; body: unknown };
beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen = { headers: req.headers, body: JSON.parse(body) };
    res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterAll(() => { server.close(); });

const message = (text: string, stop_reason = "end_turn") => ({
  status: 200,
  body: { stop_reason, content: [{ type: "thinking", thinking: "" }, { type: "text", text }], usage: { input_tokens: 1_000, output_tokens: 100 } },
});
beforeEach(() => { answer = message('{"days":2,"minimum":"x"}'); });

const schema = z.object({ days: z.number().int().positive(), minimum: z.string() });
const ask = (model = "claude-opus-5-5") => generate(
  claudeApi("test-key", `http://127.0.0.1:${(server.address() as AddressInfo).port}`),
  { model, effort: "low", system: "Be brief.", prompt: "How long?", images: [{ id: "photo_1", mediaType: "image/jpeg", data: "AAAA", fingerprint: "f" }] },
  schema,
);

it("sends the prompt, photos and answer format, and prices the reply", async () => {
  const { output, usage } = await ask();
  expect(output).toEqual({ days: 2, minimum: "x" });
  expect(usage).toMatchObject({ inputTokens: 1_000, outputTokens: 100 });
  expect(usage.listCostUsd).toBeCloseTo(0.006);
  expect(seen.headers["x-api-key"]).toBe("test-key");
  expect(seen.body.messages[0].content.map((c: { type: string }) => c.type)).toEqual(["text", "image", "text"]);
  expect(seen.body.output_config).toEqual({
    effort: "low",
    format: {
      type: "json_schema",
      // The number range is dropped, but a field that happens to be called "minimum" is kept.
      schema: {
        type: "object", required: ["days", "minimum"], additionalProperties: false,
        properties: { days: { type: "integer" }, minimum: { type: "string" } },
      },
    },
  });
});

it("still enforces rules the API can't", async () => {
  answer = message('{"days":-2,"minimum":"x"}');
  await expect(ask()).rejects.toThrow();
});

it("reports errors, refusals and cut-off answers as failures", async () => {
  answer = { status: 429, body: { error: { message: "Slow down." } } };
  await expect(ask()).rejects.toThrow("answered 429: Slow down.");
  answer = message("", "refusal");
  await expect(ask()).rejects.toThrow("stopped early: refusal");
  answer = message('{"days":', "max_tokens");
  await expect(ask()).rejects.toThrow("stopped early: max_tokens");
});

it("won't call a model whose cost it can't work out", async () => {
  await expect(ask("claude-unknown")).rejects.toThrow("No price is known");
});

it("uses the API only when asked to", () => {
  const cli = providerFromEnv({});
  expect(providerFromEnv({ ANTHROPIC_API_KEY: "k" })).toBe(cli);
  expect(providerFromEnv({ ANTHROPIC_API_KEY: "k", SCOPECATCH_PROVIDER: "api" })).not.toBe(cli);
  expect(() => providerFromEnv({ SCOPECATCH_PROVIDER: "api" })).toThrow("needs ANTHROPIC_API_KEY");
});
