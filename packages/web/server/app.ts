import { Hono, type Context } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import {
  approveChangeOrder, getSitePhoto, listPeople, loadActor, RefusedError, rejectChangeOrder, reopenChangeOrder,
  type Actor, type Db, type WithDb,
} from "@scopecatch/core";
import { runItems, runView, type RunItem, type RunView } from "./run-views.ts";
import { queueView, reviewView, type QueueItem, type Review } from "./views.ts";

export interface Me { name: string; role: Actor["role"] }
export type QueueResponse = { me: Me; orders: QueueItem[]; runs: RunItem[] };
export type { RunItem, RunView, Step } from "./run-views.ts";
export type { Evidence, Piece, QueueItem, Review } from "./views.ts";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * The person is fixed when the server starts, and requests can't choose another.
 * Requests act on the human channel, so this API must never be given to the agent.
 */
export function createApp(withDb: WithDb, userId: string): Hono {
  const app = new Hono();
  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'"], frameAncestors: ["'none'"] },
    xFrameOptions: "DENY", // no other page can frame this one and trick someone into clicking Approve
  }));

  // There is no login yet, so other websites open in the same browser must be kept out.
  app.use(async (c, next) => {
    const host = c.req.header("host") ?? "";
    if (!LOCAL_HOSTS.has(host.split(":")[0]!)) return c.json({ error: "Open this app at 127.0.0.1." }, 403);
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      if (!origin || origin !== `http://${host}`) return c.json({ error: "This request came from another site." }, 403);
    }
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof RefusedError) return c.json({ error: error.message }, 409);
    console.error(error);
    return c.json({ error: "Something went wrong. The server log has the details." }, 500);
  });

  const asPerson = <T>(work: (db: Db, actor: Actor) => Promise<T>) =>
    withDb(async (db) => work(db, await loadActor(db, userId, "human")));

  app.get("/api/change-orders", async (c) => c.json<QueueResponse>(await asPerson(async (db, actor) => {
    const user = (await listPeople(db, actor.orgId)).find((p) => p.id === actor.userId)!;
    return { me: { name: user.name, role: actor.role }, orders: await queueView(db, actor), runs: await runItems(db, actor) };
  })));

  app.get("/api/change-orders/:id", async (c) => {
    const review = await asPerson((db, actor) => reviewView(db, actor, c.req.param("id")));
    return review ? c.json<Review>(review) : c.json({ error: "That change order was not found." }, 404);
  });

  app.get("/api/runs/:id", async (c) => {
    const run = await asPerson((db, actor) => runView(db, actor, c.req.param("id")));
    return run ? c.json<RunView>(run) : c.json({ error: "That agent run was not found." }, 404);
  });

  app.get("/api/photos/:id", async (c) => {
    const photo = await asPerson((db, actor) => getSitePhoto(db, actor.orgId, c.req.param("id")));
    if (!photo) return c.json({ error: "That photo was not found." }, 404);
    return c.body(new Uint8Array(photo.data), 200, { "content-type": photo.mediaType, "cache-control": "private, max-age=3600" });
  });

  const decision = z.object({ revision: z.number().int().positive(), reason: z.string().max(1000).default("") });
  type Decision = z.infer<typeof decision>;
  const decide = (action: (db: Db, actor: Actor, id: string, body: Decision) => Promise<unknown>) => async (c: Context) => {
    const body = decision.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "The request was incomplete. Reload the page and try again." }, 400);
    const id = c.req.param("id")!;
    return c.json<Review>(await asPerson(async (db, actor) => {
      await action(db, actor, id, body.data);
      return (await reviewView(db, actor, id))!;
    }));
  };
  app.post("/api/change-orders/:id/approve", decide((db, actor, id, b) => approveChangeOrder(db, actor, id, b.revision)));
  app.post("/api/change-orders/:id/reject", decide((db, actor, id, b) => rejectChangeOrder(db, actor, id, b.revision, b.reason)));
  app.post("/api/change-orders/:id/reopen", decide((db, actor, id, b) => reopenChangeOrder(db, actor, id, b.revision, b.reason)));

  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
  return app;
}
