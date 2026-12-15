/** Serves the review screen on this computer only: npm run web */
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { localDb } from "@scopecatch/core";
import { claudeCli, reviewProject } from "@scopecatch/agent";
import { createApp, type StartAgent } from "./app.ts";

const port = Number(process.env.SCOPECATCH_PORT ?? 4317);
const userId = process.env.SCOPECATCH_USER ?? "user_pm";
const withDb = localDb();
const model = process.env.SCOPECATCH_MODEL;

const startAgent: StartAgent = (projectId) => new Promise((resolve, reject) => {
  // Rejecting after the run has started does nothing here. Its failure is saved with the run.
  reviewProject({ withDb, userId, projectId, provider: claudeCli, ...(model && { model }), onStart: resolve }).catch(reject);
});

const app = createApp(withDb, userId, startAgent);
app.use("*", serveStatic({ root: fileURLToPath(new URL("../dist", import.meta.url)) }));

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`ScopeCatch is running as ${userId} at http://127.0.0.1:${port}`);
});
