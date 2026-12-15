import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Embedder, WithDb } from "@scopecatch/core";
import { createServer } from "@scopecatch/mcp";
import { DEFAULT_MODEL, generate, type ModelImage, type ModelReply, type Provider } from "./gateway.ts";
import { selectSections } from "./contract.ts";
import { reviewSchema, SYSTEM, type Review } from "./prompt.ts";
import { findDelays } from "./schedule.ts";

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

export type Usage = ModelReply["usage"];

export interface BillingResult {
  review: Review;
  /** The saved draft, or null when nothing was billable. */
  changeOrder: DraftedChangeOrder | null;
  /** Reasons the server refused earlier drafts in this run. */
  refusals: string[];
  usage: Usage;
}

export interface ScheduleResult {
  /** Saved proposals, waiting for a person to apply them. */
  proposed: { id: string; taskId: string; addedWorkDays: number; cause: string; finishIfApplied: string }[];
  questions: string[];
  refusals: string[];
  usage: Usage;
}

interface RunOptions {
  withDb: WithDb;
  userId: string;
  projectId: string;
  provider: Provider;
  model?: string;
  /** Show the billing specialist how similar past situations went. On by default. */
  memory?: boolean;
  /** Turns text into vectors for searching past jobs. Defaults to a model on this computer. */
  embed?: Embedder;
}

/**
 * Runs both specialists at once. They answer different questions about the same
 * notes: a rain delay moves the finish date but isn't billable, and new work can
 * be billable without causing a delay. If the schedule specialist fails, the
 * billing result is still returned, along with the error.
 */
export async function reviewProject(options: RunOptions): Promise<{
  billing: BillingResult;
  schedule: ScheduleResult | { error: string };
}> {
  const [billing, schedule] = await Promise.allSettled([reviewBilling(options), reviewSchedule(options)]);
  if (billing.status === "rejected") throw billing.reason;
  return {
    billing: billing.value,
    schedule: schedule.status === "fulfilled" ? schedule.value : { error: String(schedule.reason) },
  };
}

/** Finds lost work days and saves each as a proposal. Code works out what moves. */
export async function reviewSchedule(options: RunOptions): Promise<ScheduleResult> {
  const { provider, projectId, model = DEFAULT_MODEL } = options;
  return withClient(options, async (client) => {
    const { metered, usage } = meter(provider);
    const schedule = await read(client, "get_schedule", { project_id: projectId });
    const notes = await read(client, "list_site_notes", { project_id: projectId });
    const found = await findDelays(metered, model, [
      section("schedule", schedule.tasks),
      section("recorded_delays", schedule.delays),
      section("site_notes", notes),
    ].join("\n\n"));

    const result: ScheduleResult = { proposed: [], questions: found.questions, refusals: [], usage };
    for (const delay of found.delays) {
      const saved = await callTool(client, "propose_delay", { project_id: projectId, ...delay });
      if (!saved.ok) {
        result.refusals.push(saved.text);
        continue;
      }
      const { id, finish_if_applied } = JSON.parse(saved.text);
      result.proposed.push({
        id, taskId: delay.task_id, addedWorkDays: delay.added_work_days, cause: delay.cause, finishIfApplied: finish_if_applied,
      });
    }
    return result;
  });
}

/**
 * Reviews one project and saves a draft change order if one is needed.
 *
 * Code decides the steps; the model makes one judgment. The steps never vary,
 * so letting the model choose its own tool calls would add cost and ways to
 * fail without adding ability.
 */
export async function reviewBilling(options: RunOptions & {
  /** "contents" treats the contract as too long to send whole. Used to test that path. */
  contract?: "auto" | "contents";
}): Promise<BillingResult> {
  const { projectId, provider, model = DEFAULT_MODEL, contract = "auto", memory = true } = options;
  return withClient(options, async (client) => {
    const { metered, usage } = meter(provider);
    const { records, images } = await gatherRecords(client, projectId, metered, contract, memory);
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
  });
}

/**
 * Connects through MCP like any other client, so the agent gets the same
 * permissions, checks and audit log, and no private route to the data.
 */
async function withClient<T>({ withDb, userId, embed }: RunOptions, work: (client: Client) => Promise<T>): Promise<T> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createServer(withDb, userId, embed);
  await server.connect(serverSide);
  const client = new Client({ name: "scopecatch-agent", version: "0.1.0" });
  await client.connect(clientSide);
  try {
    return await work(client);
  } finally {
    await client.close();
    await server.close();
  }
}

/** Adds up the usage of every call made through the returned provider. */
function meter(provider: Provider): { metered: Provider; usage: Usage } {
  const usage: Usage = { inputTokens: 0, outputTokens: 0, listCostUsd: 0, latencyMs: 0 };
  return {
    usage,
    metered: async (request) => {
      const reply = await provider(request);
      for (const key of Object.keys(usage) as (keyof Usage)[]) usage[key] += reply.usage[key];
      return reply;
    },
  };
}

const section = (tag: string, value: unknown) => `<${tag}>\n${JSON.stringify(value, null, 1)}\n</${tag}>`;

async function callTool(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const first = result.content[0];
  return { ok: !result.isError, text: first?.type === "text" ? first.text : "" };
}

async function read(client: Client, name: string, args: Record<string, unknown>) {
  const { ok, text } = await callTool(client, name, args);
  if (!ok) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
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

/** Searches once per note, so one note's situation doesn't blur another's. */
async function gatherPastJobs(client: Client, notes: { body: string }[]): Promise<string[]> {
  const found = new Map<string, unknown>();
  for (const { body } of notes) {
    // Job names stay behind: they identify other clients, and the model writes to this one.
    for (const { id, job: _, ...rest } of await read(client, "search_past_jobs", { query: body })) found.set(id, rest);
  }
  if (found.size === 0) return [];
  return [
    section("past_jobs", [...found.values()]),
    `The past jobs come from a similarity search, so some may be irrelevant. They show how similar situations went before, not what to do now. This project's contract decides what is billable, even if a past job was handled differently. Never take a quantity from a past job or mention one to the client. If a past job describes the same kind of work and shows a cost or step that was missed, ask about that one thing, in one short question, unless the records already answer it. Past jobs are not a reason to ask anything else: otherwise ask exactly what you would have asked without them.`,
  ];
}

async function gatherRecords(
  client: Client, projectId: string, provider: Provider, contract: "auto" | "contents", memory: boolean,
) {
  const scope = await read(client, "get_signed_scope", { project_id: projectId, contract });
  const notes = await read(client, "list_site_notes", { project_id: projectId });
  const photos: { id: string }[] = await read(client, "list_site_photos", { project_id: projectId });
  const orders: { id: string }[] = await read(client, "list_change_orders", { project_id: projectId });
  const catalog: Record<string, unknown>[] = await read(client, "search_cost_catalog", {});
  const existing = [];
  for (const { id } of orders) {
    const { internal: _, ...order } = await read(client, "get_change_order", { change_order_id: id });
    existing.push(order);
  }
  // Internal costs aren't needed to judge scope, so the model never sees them.
  const codes = catalog.map(({ internal_unit_cost: _, ...item }) => item);

  const images = await gatherPhotos(client, photos);

  if (scope.contract_contents) {
    const sections = await selectSections(provider, scope.contract_contents, section("site_notes", notes), images);
    const { clauses } = await read(client, "get_contract_clauses", { project_id: projectId, sections });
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
    ...(memory ? await gatherPastJobs(client, notes) : []),
    "Review this project.",
  ].join("\n\n");
  return { records, images };
}
