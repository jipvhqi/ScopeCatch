import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, expect, it } from "vitest";
import { listProjects, localDb, resetAndSeed } from "@scopecatch/core";

const folder = mkdtempSync(join(tmpdir(), "scopecatch-"));
const dataDir = join(folder, "pglite");
const client = new Client({ name: "test", version: "1.0.0" });

beforeAll(async () => {
  await localDb(dataDir)(resetAndSeed);
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../src/stdio.ts", import.meta.url))],
    env: { SCOPECATCH_USER: "user_pm", SCOPECATCH_DATA_DIR: dataDir },
  }));
});
afterAll(async () => {
  await client.close();
  rmSync(folder, { recursive: true, force: true });
});

it("runs as a real process and shares the database with other processes", async () => {
  const calls = Array.from({ length: 4 }, () => client.callTool({ name: "list_projects", arguments: {} }));
  const direct = Array.from({ length: 4 }, () => localDb(dataDir)((db) => listProjects(db, "org_alder")));
  for (const result of await Promise.all(calls)) expect(result.isError ?? false).toBe(false);
  for (const projects of await Promise.all(direct)) expect(projects).toHaveLength(4);
}, 30_000);
