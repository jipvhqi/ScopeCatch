/** Serves the review screen on this computer only: npm run web */
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { localDb } from "@scopecatch/core";
import { createApp } from "./app.ts";

const port = Number(process.env.SCOPECATCH_PORT ?? 4317);
const userId = process.env.SCOPECATCH_USER ?? "user_pm";
const app = createApp(localDb(), userId);
app.use("*", serveStatic({ root: fileURLToPath(new URL("../dist", import.meta.url)) }));

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`Review change orders as ${userId} at http://127.0.0.1:${port}`);
});
