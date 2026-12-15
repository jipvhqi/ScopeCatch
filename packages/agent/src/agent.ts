import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { WithDb } from "@scopecatch/core";
import { createServer } from "@scopecatch/mcp";
import { DEFAULT_MODEL, generate, type ModelImage, type ModelReply, type Provider } from "./gateway.ts";
import { selectSections } from "./contract.ts";
import { reviewSchema, SYSTEM, type Review } from "./prompt.ts";

/** A run stops rather than silently skipping photos beyond this. */
const MAX_PHOTOS = 20;

/** How many times the model may correct a draft that the server refused. */
const MAX_CORRECTIONS = 2;

export interface DraftedChangeOrder {
  id: string;
  total: string;
  schedule_impact_days: number | null;
  lines: { code: string | null; description: string; quantity: number; unit: string; price: string }[];
}

export interface AgentResult {
  review: Review;
  /** The saved draft, or null when nothing was billable. */
  changeOrder: DraftedChangeOrder | null;
  /** Reasons the server refused earlier drafts in this run. */
  refusals: string[];
  usage: ModelReply["usage"];
}

/**
 * Reviews one project and saves a draft change order if one is needed.
 *
 * Code decides the steps; the model makes one judgment. The steps never vary,
 * so letting the model choose its own tool calls would add cost and ways to
 * fail without adding ability.
 */
export async function reviewProject(options: {
  withDb: WithDb;
  userId: string;
  projectId: string;
  provider: Provider;
  model?: string;
  /** "contents" treats the contract as too long to send whole. Used to test that path. */
  contract?: "auto" | "contents";
}): Promise<AgentResult> {
  const { withDb, userId, projectId, provider, model = DEFAULT_MODEL, contract = "auto" } = options;
  // Goes through MCP like any other client, so it gets the same permissions,
  // checks and audit log, and no private route to the data.
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createServer(withDb, userId);
  await server.connect(serverSide);
  const client = new Client({ name: "scopecatch-agent", version: "0.1.0" });
  await client.connect(clientSide);

  try {
    const usage = { inputTokens: 0, outputTokens: 0, listCostUsd: 0, latencyMs: 0 };
    const metered: Provider = async (request) => {
      const reply = await provider(request);
      for (const key of Object.keys(usage) as (keyof typeof usage)[]) usage[key] += reply.usage[key];
      return reply;
    };
    const { records, images } = await gatherRecords(client, projectId, metered, contract);
    const refusals: string[] = [];
    let prompt = records;
    for (;;) {
      const reply = await generate(metered, { model, effort: "medium", system: SYSTEM, prompt, images }, reviewSchema);
      const review = reply.output;
      if (!review.change_order) return { review, changeOrder: null, refusals, usage };

      const draft = await callTool(client, "draft_change_order", { project_id: projectId, ...review.change_order });
      if (draft.ok) return { review, changeOrder: JSON.parse(draft.text) as DraftedChangeOrder, refusals, usage };

      refusals.push(draft.text);
      if (refusals.length > MAX_CORRECTIONS) {
        throw new Error(`The server refused every draft. Last reason: ${draft.text}`);
      }
      prompt = `${records}\n\n<refused_review>\n${JSON.stringify(review)}\n</refused_review>\n\nThe server refused that change order: ${draft.text}\nReturn the full review again with the problem fixed.`;
    }
  } finally {
    await client.close();
    await server.close();
  }
}

async function callTool(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const first = result.content[0];
  return { ok: !result.isError, text: first?.type === "text" ? first.text : "" };
}

async function gatherPhotos(client: Client, photos: { id: string }[]): Promise<ModelImage[]> {
  if (photos.length > MAX_PHOTOS) {
    throw new Error(`This project has ${photos.length} photos, and a review can read at most ${MAX_PHOTOS}.`);
  }
  const images: ModelImage[] = [];
  for (const { id } of photos) {
    const { content, isError } = await client.callTool({ name: "get_site_photo", arguments: { photo_id: id } });
    const [details, image] = content;
    if (isError || details?.type !== "text" || image?.type !== "image") throw new Error(`Could not read photo ${id}`);
    const { original_sha256: fingerprint } = JSON.parse(details.text) as { original_sha256: string };
    images.push({ id, mediaType: image.mimeType, data: image.data, fingerprint });
  }
  return images;
}

async function gatherRecords(client: Client, projectId: string, provider: Provider, contract: "auto" | "contents") {
  const read = async (name: string, args: Record<string, unknown>) => {
    const { ok, text } = await callTool(client, name, args);
    if (!ok) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  const scope = await read("get_signed_scope", { project_id: projectId, contract });
  const notes = await read("list_site_notes", { project_id: projectId });
  const photos: { id: string }[] = await read("list_site_photos", { project_id: projectId });
  const orders: { id: string }[] = await read("list_change_orders", { project_id: projectId });
  const catalog: Record<string, unknown>[] = await read("search_cost_catalog", {});
  const existing = [];
  for (const { id } of orders) {
    const { internal: _, ...order } = await read("get_change_order", { change_order_id: id });
    existing.push(order);
  }
  // Internal costs aren't needed to judge scope, so the model never sees them.
  const codes = catalog.map(({ internal_unit_cost: _, ...item }) => item);

  const section = (tag: string, value: unknown) => `<${tag}>\n${JSON.stringify(value, null, 1)}\n</${tag}>`;
  const images = await gatherPhotos(client, photos);

  if (scope.contract_contents) {
    const sections = await selectSections(provider, scope.contract_contents, section("site_notes", notes), images);
    const { clauses } = await read("get_contract_clauses", { project_id: projectId, sections });
    const shown = new Set(clauses.map((c: { section: string }) => c.section));
    scope.contract_clauses = clauses;
    // Name what was left out, so a missing clause can be noticed instead of assumed away.
    scope.contract_clauses_not_shown = scope.contract_contents.filter((c: { section: string }) => !shown.has(c.section));
    scope.contract_clauses_note =
      "This contract is long, so only the clauses that looked relevant are shown. If one that isn't shown could change a decision, mark that finding needs_information and name the section.";
    delete scope.contract_contents;
  }
  const records = [
    section("cost_catalog", codes),
    section("signed_scope", scope),
    section("existing_change_orders", existing),
    section("site_notes", notes),
    section("site_photos", photos),
    "Review this project.",
  ].join("\n\n");
  return { records, images };
}
