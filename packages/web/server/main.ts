/** Serves the web app: npm run web. It listens on this computer only unless SCOPECATCH_HOST says otherwise. */
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { localDb } from "@scopecatch/core";
import { providerFromEnv, reviewProject } from "@scopecatch/agent";
import { createApp, type StartAgent } from "./app.ts";

const port = Number(process.env.SCOPECATCH_PORT ?? 4317);
const userId = process.env.SCOPECATCH_USER ?? "user_pm";
// There is no login, so never open this to a network. A container needs 0.0.0.0 to publish a port to its own computer.
const hostname = process.env.SCOPECATCH_HOST ?? "127.0.0.1";
const withDb = localDb();
const provider = providerFromEnv();
const model = process.env.SCOPECATCH_MODEL;

const startAgent: StartAgent = (projectId) => new Promise((resolve, reject) => {
  // Rejecting after the run has started does nothing here. Its failure is saved with the run.
  reviewProject({ withDb, userId, projectId, provider, ...(model && { model }), onStart: resolve }).catch(reject);
});

const app = createApp(withDb, userId, startAgent);
app.use("*", serveStatic({ root: fileURLToPath(new URL("../dist", import.meta.url)) }));

const server = serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`ScopeCatch is running as ${userId} at http://127.0.0.1:${port}`);
});

// Sent before a container is replaced. The process ends once any run in progress has finished and been saved.
process.once("SIGTERM", () => {
  console.log("Stopping. Any run in progress will finish first.");
  server.close();
});
