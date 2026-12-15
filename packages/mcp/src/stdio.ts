import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { localDb } from "@scopecatch/core";
import { createServer } from "./server.ts";

const userId = process.env.SCOPECATCH_USER;
if (!userId) {
  console.error("Set SCOPECATCH_USER to the user this server acts for, such as user_pm.");
  process.exit(1);
}
const withDb = localDb();
serveStdio(() => createServer(withDb, userId), { onerror: (error) => console.error(error) });
