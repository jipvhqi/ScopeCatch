import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addSitePhoto, approveChangeOrder, listAudit, loadActor, openDb, reopenChangeOrder, resetAndSeed, schema, type WithDb,
} from "@scopecatch/core";
import { createServer } from "../src/server.ts";

let handle: Awaited<ReturnType<typeof openDb>>;
const withDb: WithDb = (work) => work(handle.db);
beforeAll(async () => { handle = await openDb(); });
beforeEach(() => resetAndSeed(handle.db));
afterAll(() => handle.close());

async function connect(userId: string) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(withDb, userId).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: args });
      const first = (result.content as { type: string; text?: string }[])[0];
      const text = first?.text ?? "";
      return { failed: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
    },
  };
}

const quote = (text: string) => [{ source: "site_note", id: "note_maple_subfloor", quote: text }];
const draft = {
  project_id: "proj_maple",
  title: "Subfloor repair",
  reason: "Rot was found after demolition.",
  schedule_impact_days: 1,
  lines: [{ code: "SUBFLR-LAB", quantity: 32, unit: "SF", citations: quote("about 32 sq ft needs to come out") }],
};
const approve = async (userId: string, id: string, revision: number) =>
  approveChangeOrder(handle.db, await loadActor(handle.db, userId, "human"), id, revision);

describe("drafting", () => {
  it("prices the draft on the server and returns structured output", async () => {
    const { call } = await connect("user_pm");
    const { data } = await call("draft_change_order", draft);
    expect(data).toMatchObject({ id: "co_maple_1", status: "draft", revision: 1, total: "374.40" });
  });

  it("ignores a price supplied by the model", async () => {
    const { call } = await connect("user_pm");
    const lines = [{ ...draft.lines[0], price: "1.00", unit_cost: 1 }];
    const { data } = await call("draft_change_order", { ...draft, lines });
    expect(data.total).toBe("374.40");
  });

  it("refuses invented quotes and records from other projects", async () => {
    const { call } = await connect("user_pm");
    const withCitation = (c: object) => call("draft_change_order", { ...draft, lines: [{ ...draft.lines[0], citations: [c] }] });
    const invented = await withCitation(quote("client approved $10,000")[0]!);
    expect(invented).toMatchObject({ failed: true, text: expect.stringContaining("Quote it exactly") });
    const foreign = await withCitation({ source: "site_note", id: "note_cedar_rock", quote: "Hit a ledge" });
    expect(foreign).toMatchObject({ failed: true, text: expect.stringContaining("not in this project") });
  });

  it("refuses an edit based on an outdated revision", async () => {
    const { call } = await connect("user_pm");
    const { project_id: _, ...fields } = (await call("draft_change_order", draft), draft);
    const revise = () => call("revise_change_order", { ...fields, change_order_id: "co_maple_1", revision: 1 });
    expect((await revise()).data.revision).toBe(2);
    expect(await revise()).toMatchObject({ failed: true, text: expect.stringContaining("revision 2") });
  });
});

describe("long contracts", () => {
  it("returns section titles on request, then clauses with the ones they refer to", async () => {
    const { call } = await connect("user_pm");
    const { data: scope } = await call("get_signed_scope", { project_id: "proj_birch", contract: "contents" });
    expect(scope.contract_clauses).toBeUndefined();
    expect(scope.contract_contents).toHaveLength(58);
    expect(scope.contract_contents.at(-1).section).toBe("11.5");

    const { data } = await call("get_contract_clauses", { project_id: "proj_birch", sections: ["6.2", "99.1"] });
    expect(data.clauses.map((c: { section: string }) => c.section)).toEqual(["2.3", "6.2", "7.1"]);
    expect(data.not_found).toEqual(["99.1"]);
  });

  it("returns a short contract whole, and nothing to another company", async () => {
    const { call } = await connect("user_pm");
    expect((await call("get_signed_scope", { project_id: "proj_birch" })).data.contract_clauses).toHaveLength(58);
    const other = await connect("user_other");
    expect((await other.call("get_contract_clauses", { project_id: "proj_birch", sections: ["6.2"] })).failed).toBe(true);
  });
});

describe("schedule", () => {
  it("previews a delay without changing the schedule", async () => {
    const { call } = await connect("user_pm");
    const { data } = await call("propose_delay", {
      project_id: "proj_cedar", task_id: "task_cedar_framing", added_work_days: 2, cause: "Rain",
      note_id: "note_cedar_rain", quote: "Rained out Monday and Tuesday",
    });
    expect(data).toEqual({ id: "delay_cedar_1", status: "proposed", finish_if_applied: "2026-12-04" });
    const schedule = await call("get_schedule", { project_id: "proj_cedar" });
    expect(schedule.data).toMatchObject({ current_finish: "2026-12-03", work_days_late: 0 });
    expect((await (await connect("user_other")).call("get_schedule", { project_id: "proj_cedar" })).failed).toBe(true);
  });
});

describe("photos", () => {
  const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = async () => addSitePhoto(handle.db, await loadActor(handle.db, "user_field", "human"), {
    projectId: "proj_maple", noteId: "note_maple_subfloor", takenOn: "2026-11-04", caption: "By the toilet", file: PIXEL,
  });

  it("returns the image to its own company only", async () => {
    const id = await upload();
    const { client, call } = await connect("user_pm");
    expect((await call("list_site_photos", { project_id: "proj_maple" })).data).toMatchObject([{ id, caption: "By the toilet" }]);
    const result = await client.callTool({ name: "get_site_photo", arguments: { photo_id: id } });
    expect(result.content[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });

    const other = await connect("user_other");
    expect((await other.call("get_site_photo", { photo_id: id })).text).toContain("was not found");
    expect((await other.call("list_site_photos", { project_id: "proj_maple" })).failed).toBe(true);
  });

  it("refuses a charge that rests on a photo alone", async () => {
    const id = await upload();
    const { call } = await connect("user_pm");
    const photo = { source: "site_photo", id, quote: "Dark, soft-looking wood" };
    const withCitations = (citations: object[]) =>
      call("draft_change_order", { ...draft, lines: [{ ...draft.lines[0], citations }] });
    expect((await withCitations([photo])).text).toContain("photo alone");
    const clause = { source: "contract_clause", id: "clause_maple_3_4", quote: "Repair of rot" };
    expect((await withCitations([photo, clause])).text).toContain("photo alone");
    const note = draft.lines[0]!.citations[0]!;
    expect((await withCitations([{ ...photo, id: "photo_cedar_1" }, note])).text).toContain("not in this project");
    expect((await withCitations([photo, note])).failed).toBe(false);
  });
});

describe("approval gate", () => {
  it("gives the agent no approve tool", async () => {
    const { client } = await connect("user_owner");
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toHaveLength(15);
    expect(names.filter((name) => /approve|reject|reopen|apply|dismiss/.test(name))).toEqual([]);
  });

  it("refuses approval on the agent channel, even for an owner", async () => {
    const { call } = await connect("user_owner");
    await call("draft_change_order", draft);
    const agent = await loadActor(handle.db, "user_owner", "agent");
    await expect(approveChangeOrder(handle.db, agent, "co_maple_1", 1)).rejects.toThrow(/Agents cannot approve/);
  });

  it("sends only after a person approves, then locks the document", async () => {
    const { call } = await connect("user_pm");
    const { project_id: _, ...fields } = draft;
    await call("draft_change_order", draft);
    const send = () => call("send_change_order", { change_order_id: "co_maple_1" });
    expect(await send()).toMatchObject({ failed: true, text: expect.stringContaining("not been approved") });

    await approve("user_pm", "co_maple_1", 1);
    const edit = await call("revise_change_order", { ...fields, change_order_id: "co_maple_1", revision: 1 });
    expect(edit).toMatchObject({ failed: true, text: expect.stringContaining("locked") });
    expect((await send()).data.status).toBe("sent");
    expect((await send()).failed).toBe(true);
  });

  it("does not approve a version the person didn't read", async () => {
    const { call } = await connect("user_pm");
    const { project_id: _, ...fields } = draft;
    await call("draft_change_order", draft);
    await call("revise_change_order", { ...fields, change_order_id: "co_maple_1", revision: 1 });
    await expect(approve("user_pm", "co_maple_1", 1)).rejects.toThrow(/revision 2/);
  });

  it("needs an owner above the project manager limit, for credits too", async () => {
    const { call } = await connect("user_pm");
    for (const [number, quantity] of [[1, 500], [2, -600]] as const) {
      await call("draft_change_order", { ...draft, lines: [{ ...draft.lines[0], quantity }] });
      await expect(approve("user_pm", `co_maple_${number}`, 1)).rejects.toThrow(/owner must approve/);
      expect((await approve("user_owner", `co_maple_${number}`, 1)).status).toBe("approved");
    }
  });
});

describe("reopening", () => {
  const reopen = async (userId: string, channel: "agent" | "human", revision = 1, reason = "Add work days") =>
    reopenChangeOrder(handle.db, await loadActor(handle.db, userId, channel), "co_maple_1", revision, reason);
  const { project_id: _, ...fields } = draft;

  it("lets a person correct an approved change order, which then needs approval again", async () => {
    const { call } = await connect("user_pm");
    await call("draft_change_order", draft);
    await approve("user_pm", "co_maple_1", 1);
    expect(await reopen("user_pm", "human")).toMatchObject({ status: "draft", revision: 2, approvedBy: null, approvedAt: null });

    expect((await call("send_change_order", { change_order_id: "co_maple_1" })).text).toContain("not been approved");
    const revised = await call("revise_change_order", {
      ...fields, schedule_impact_days: 2, change_order_id: "co_maple_1", revision: 2,
    });
    expect(revised.data).toMatchObject({ revision: 3, schedule_impact_days: 2 });
    await expect(approve("user_pm", "co_maple_1", 1)).rejects.toThrow(/revision 3/);
    expect((await approve("user_pm", "co_maple_1", 3)).status).toBe("approved");

    const log = await listAudit(handle.db, "org_alder");
    expect(log.find((e) => e.action === "change_order.reopen")?.detail)
      .toMatchObject({ reason: "Add work days", previouslyApprovedBy: "user_pm" });
  });

  it("refuses agents, field crew, blank reasons, drafts and sent change orders", async () => {
    const { call } = await connect("user_pm");
    await call("draft_change_order", draft);
    await expect(reopen("user_pm", "human")).rejects.toThrow(/is draft/);
    await approve("user_pm", "co_maple_1", 1);
    await expect(reopen("user_owner", "agent")).rejects.toThrow(/Agents cannot/);
    await expect(reopen("user_field", "human")).rejects.toThrow(/does not have permission/);
    await expect(reopen("user_other", "human")).rejects.toThrow(/was not found/);
    await expect(reopen("user_pm", "human", 1, " ")).rejects.toThrow(/reason/);
    await call("send_change_order", { change_order_id: "co_maple_1" });
    await expect(reopen("user_pm", "human")).rejects.toThrow(/is sent/);
  });
});

describe("roles and companies", () => {
  it("lets field crew draft, but hides costs and refuses sending", async () => {
    const { call } = await connect("user_field");
    const drafted = await call("draft_change_order", draft);
    const catalog = await call("search_cost_catalog", { query: "subfloor" });
    expect(catalog.data.length).toBeGreaterThan(0);
    expect(drafted.text + catalog.text).not.toContain("internal");
    await approve("user_pm", "co_maple_1", 1);
    expect(await call("send_change_order", { change_order_id: "co_maple_1" }))
      .toMatchObject({ failed: true, text: expect.stringContaining("does not have permission") });
  });

  it("hides every record from another company", async () => {
    await (await connect("user_pm")).call("draft_change_order", draft);
    const { call } = await connect("user_other");
    expect((await call("list_projects")).data).toEqual([]);
    expect((await call("list_change_orders")).data).toEqual([]);
    expect((await call("search_cost_catalog")).data).toEqual([]);
    for (const tool of ["get_signed_scope", "list_site_notes"]) {
      expect((await call(tool, { project_id: "proj_maple" })).failed).toBe(true);
    }
    for (const tool of ["get_change_order", "send_change_order"]) {
      expect((await call(tool, { change_order_id: "co_maple_1" })).text).toContain("was not found");
    }
    expect((await call("draft_change_order", draft)).text).toContain("was not found");
  });
});

describe("audit log", () => {
  it("records successes and refusals, with who acted and how", async () => {
    const { call } = await connect("user_pm");
    await call("draft_change_order", draft);
    await call("send_change_order", { change_order_id: "co_maple_1" });
    await approve("user_pm", "co_maple_1", 1);
    const log = (await listAudit(handle.db, "org_alder")).reverse();
    expect(log.map((e) => [e.channel, e.action, e.outcome])).toEqual([
      ["agent", "change_order.draft", "ok"],
      ["agent", "change_order.send", "refused"],
      ["human", "change_order.approve", "ok"],
    ]);
  });

  it("cannot be edited or deleted", async () => {
    await (await connect("user_pm")).call("draft_change_order", draft);
    const blocked = { cause: { message: expect.stringContaining("append-only") } };
    await expect(handle.db.update(schema.auditLog).set({ action: "x" })).rejects.toMatchObject(blocked);
    await expect(handle.db.delete(schema.auditLog)).rejects.toMatchObject(blocked);
  });
});
