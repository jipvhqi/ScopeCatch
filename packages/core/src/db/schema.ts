import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["owner", "project_manager", "field"]);
export const projectKind = pgEnum("project_kind", ["remodel", "new_construction", "interior_design"]);
export const unit = pgEnum("unit", ["SF", "LF", "EA", "HR", "CY", "SQ"]);
export const costCategory = pgEnum("cost_category", ["labor", "material", "subcontract"]);
export const estimateStatus = pgEnum("estimate_status", ["draft", "signed", "superseded"]);
export const changeOrderStatus = pgEnum("change_order_status", [
  "draft",
  "approved", // approved internally by the contractor
  "sent",
  "accepted", // accepted by the client
  "declined",
  "void",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const orgs = pgTable("orgs", {
  id: text().primaryKey(),
  name: text().notNull(),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: text().primaryKey(),
  orgId: text("org_id").notNull().references(() => orgs.id),
  name: text().notNull(),
  role: userRole().notNull(),
});

export const projects = pgTable(
  "projects",
  {
    id: text().primaryKey(),
    orgId: text("org_id").notNull().references(() => orgs.id),
    name: text().notNull(),
    kind: projectKind().notNull(),
    clientName: text("client_name").notNull(),
    markupBps: integer("markup_bps").notNull(),
    taxBps: integer("tax_bps").notNull(),
    returnMarkupOnCredits: boolean("return_markup_on_credits").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("projects_org_idx").on(t.orgId),
    check("projects_rates_nonnegative", sql`${t.markupBps} >= 0 and ${t.taxBps} >= 0`),
  ],
);

export const costItems = pgTable(
  "cost_items",
  {
    id: text().primaryKey(),
    orgId: text("org_id").notNull().references(() => orgs.id),
    code: text().notNull(),
    name: text().notNull(),
    category: costCategory().notNull(),
    unit: unit().notNull(),
    unitCostCents: integer("unit_cost_cents").notNull(),
    taxable: boolean().notNull(),
  },
  (t) => [
    uniqueIndex("cost_items_org_code_uq").on(t.orgId, t.code),
    check("cost_items_cost_nonnegative", sql`${t.unitCostCents} >= 0`),
  ],
);

export const estimates = pgTable(
  "estimates",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    version: integer().notNull(),
    status: estimateStatus().notNull(),
    signedOn: date("signed_on"),
  },
  (t) => [
    uniqueIndex("estimates_project_version_uq").on(t.projectId, t.version),
    // "The signed scope" must be unambiguous: at most one per project.
    uniqueIndex("estimates_one_signed_uq").on(t.projectId).where(sql`${t.status} = 'signed'`),
    check("estimates_signed_has_date", sql`${t.status} <> 'signed' or ${t.signedOn} is not null`),
  ],
);

/**
 * Lines copy cost, markup and tax status from the catalog and project rather
 * than joining to them, so a later catalog change can't rewrite a signed price.
 */
const pricedLineColumns = () => ({
  id: text().primaryKey(),
  position: integer().notNull(),
  costItemId: text("cost_item_id").references(() => costItems.id),
  description: text().notNull(),
  area: text(),
  unit: unit().notNull(),
  quantityMilli: integer("quantity_milli").notNull(),
  unitCostCents: integer("unit_cost_cents").notNull(),
  markupBps: integer("markup_bps").notNull(),
  taxable: boolean().notNull(),
});

export const estimateLines = pgTable(
  "estimate_lines",
  {
    ...pricedLineColumns(),
    estimateId: text("estimate_id").notNull().references(() => estimates.id),
  },
  (t) => [
    uniqueIndex("estimate_lines_position_uq").on(t.estimateId, t.position),
    check("estimate_lines_quantity_positive", sql`${t.quantityMilli} > 0`),
  ],
);

export const contractClauses = pgTable(
  "contract_clauses",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    section: text().notNull(),
    title: text().notNull(),
    body: text().notNull(),
  },
  (t) => [uniqueIndex("contract_clauses_section_uq").on(t.projectId, t.section)],
);

export const scheduleTasks = pgTable(
  "schedule_tasks",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    name: text().notNull(),
    startsOn: date("starts_on").notNull(),
    workDays: integer("work_days").notNull(),
  },
  (t) => [
    index("schedule_tasks_project_idx").on(t.projectId),
    check("schedule_tasks_days_positive", sql`${t.workDays} > 0`),
  ],
);

export const taskDependencies = pgTable(
  "task_dependencies",
  {
    taskId: text("task_id").notNull().references(() => scheduleTasks.id),
    dependsOnId: text("depends_on_id").notNull().references(() => scheduleTasks.id),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.dependsOnId] }),
    check("task_dependencies_not_self", sql`${t.taskId} <> ${t.dependsOnId}`),
  ],
);

export const siteNotes = pgTable(
  "site_notes",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    authorId: text("author_id").notNull().references(() => users.id),
    notedOn: date("noted_on").notNull(),
    body: text().notNull(),
  },
  (t) => [index("site_notes_project_idx").on(t.projectId)],
);

const bytea = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

/** Cleaned-up copies only: resized, re-encoded, and with location data removed. */
export const sitePhotos = pgTable(
  "site_photos",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    noteId: text("note_id").references(() => siteNotes.id),
    uploadedBy: text("uploaded_by").notNull().references(() => users.id),
    takenOn: date("taken_on").notNull(),
    caption: text().notNull(),
    mediaType: text("media_type").notNull(),
    data: bytea().notNull(),
    /** Hash of the file as uploaded. Spots duplicates and identifies the image in eval recordings. */
    originalSha256: text("original_sha256").notNull(),
  },
  (t) => [uniqueIndex("site_photos_original_uq").on(t.projectId, t.originalSha256)],
);

/**
 * Why a change order line exists. For written records `quote` is checked word
 * for word. For photos it is the model's description, which can't be checked.
 */
export interface Citation {
  source: "site_note" | "site_photo" | "estimate_line" | "contract_clause";
  id: string;
  quote: string;
}

export const changeOrders = pgTable(
  "change_orders",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    number: integer().notNull(),
    /** Goes up on every edit, so an approval can name the exact version reviewed. */
    revision: integer().notNull().default(1),
    title: text().notNull(),
    reason: text().notNull(),
    status: changeOrderStatus().notNull().default("draft"),
    /** Null means nobody has estimated it, which is different from no impact. */
    scheduleImpactDays: integer("schedule_impact_days"),
    createdAt: createdAt(),
    approvedBy: text("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("change_orders_project_number_uq").on(t.projectId, t.number),
    // Last line of defense: no code path can send an unapproved change order.
    check(
      "change_orders_approval_required",
      sql`${t.status} in ('draft', 'void') or (${t.approvedBy} is not null and ${t.approvedAt} is not null)`,
    ),
  ],
);

export const changeOrderLines = pgTable(
  "change_order_lines",
  {
    ...pricedLineColumns(),
    changeOrderId: text("change_order_id").notNull().references(() => changeOrders.id),
    citations: jsonb().$type<Citation[]>().notNull(),
  },
  (t) => [
    uniqueIndex("change_order_lines_position_uq").on(t.changeOrderId, t.position),
    // Negative quantities are credits for removed work.
    check("change_order_lines_quantity_nonzero", sql`${t.quantityMilli} <> 0`),
  ],
);

export const delayStatus = pgEnum("delay_status", ["proposed", "applied", "dismissed"]);

/**
 * Work days lost on a task. The planned schedule is never edited: the current
 * one is the plan plus every applied delay, so it can always be explained.
 */
export const scheduleDelays = pgTable(
  "schedule_delays",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    taskId: text("task_id").notNull().references(() => scheduleTasks.id),
    addedWorkDays: integer("added_work_days").notNull(),
    cause: text().notNull(),
    noteId: text("note_id").notNull().references(() => siteNotes.id),
    quote: text().notNull(),
    status: delayStatus().notNull().default("proposed"),
    decidedBy: text("decided_by").references(() => users.id),
  },
  (t) => [
    index("schedule_delays_project_idx").on(t.projectId),
    check("schedule_delays_days_positive", sql`${t.addedWorkDays} > 0`),
    check("schedule_delays_decided_by", sql`${t.status} = 'proposed' or ${t.decidedBy} is not null`),
  ],
);

export const runStatus = pgEnum("run_status", ["running", "succeeded", "failed"]);
export const runSpecialist = pgEnum("run_specialist", ["billing", "schedule"]);
export const stepKind = pgEnum("step_kind", ["model", "tool"]);

/** What an agent run concluded. Parts are missing if that specialist failed. */
export interface RunOutcome {
  billing?: {
    photos: { id: string; shows: string }[];
    findings: { recordId: string; summary: string; decision: "billable" | "not_billable" | "needs_information"; explanation: string }[];
    questions: string[];
    /** Why the server refused earlier drafts. */
    refusals: string[];
  };
  schedule?: {
    delays: { id: string; cause: string; addedWorkDays: number; finishIfApplied: string }[];
    questions: string[];
    refusals: string[];
  };
}

/** One review of one project by the agent. */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: text().primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id),
    userId: text("user_id").notNull().references(() => users.id),
    /** Stays "running" if the program is stopped partway. */
    status: runStatus().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    changeOrderId: text("change_order_id").references(() => changeOrders.id),
    error: text(),
    outcome: jsonb().$type<RunOutcome>().notNull().default({}),
  },
  (t) => [index("agent_runs_project_idx").on(t.projectId), index("agent_runs_change_order_idx").on(t.changeOrderId)],
);

/**
 * One model call or tool call. Tool results are not kept: some hold internal
 * costs, and whatever the model was shown is already in its prompt.
 */
export const agentSteps = pgTable(
  "agent_steps",
  {
    runId: text("run_id").notNull().references(() => agentRuns.id),
    position: integer().notNull(),
    specialist: runSpecialist().notNull(),
    kind: stepKind().notNull(),
    /** The tool's name, or the model's ID. */
    name: text().notNull(),
    /** Milliseconds after the run began. */
    startedMs: integer("started_ms").notNull(),
    durationMs: integer("duration_ms").notNull(),
    error: text(),
    /** What was sent: tool arguments, or the model's instructions, prompt and photo IDs. */
    input: jsonb().$type<Record<string, unknown>>().notNull(),
    /** The model's answer. Null for tools and failed calls. */
    output: jsonb().$type<unknown>(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** Millionths of a dollar at API list prices. */
    listCostMicros: integer("list_cost_micros"),
  },
  (t) => [primaryKey({ columns: [t.runId, t.position] })],
);

export const pastJobOutcome = pgEnum("past_job_outcome", ["billed", "not_billed", "declined"]);

/** What happened before in similar situations. Added to whenever a change order is sent or rejected. */
export const pastJobs = pgTable(
  "past_jobs",
  {
    id: text().primaryKey(),
    orgId: text("org_id").notNull().references(() => orgs.id),
    changeOrderId: text("change_order_id").references(() => changeOrders.id),
    job: text().notNull(),
    closedOn: date("closed_on").notNull(),
    situation: text().notNull(),
    handling: text().notNull(),
    outcome: pastJobOutcome().notNull(),
    /** Of the situation only, which searched better than including the handling. Filled in on first search. */
    embedding: vector({ dimensions: 384 }),
  },
  (t) => [index("past_jobs_org_idx").on(t.orgId)],
);

export const actorChannel = pgEnum("actor_channel", ["agent", "human"]);
export const auditOutcome = pgEnum("audit_outcome", ["ok", "refused"]);

/** Append-only: a database trigger rejects updates and deletes. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    orgId: text("org_id").notNull().references(() => orgs.id),
    userId: text("user_id").notNull().references(() => users.id),
    channel: actorChannel().notNull(),
    action: text().notNull(),
    target: text().notNull(),
    outcome: auditOutcome().notNull(),
    detail: jsonb().$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index("audit_log_org_idx").on(t.orgId, t.id)],
);
