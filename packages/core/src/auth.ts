import { eq } from "drizzle-orm";
import type { DbLike } from "./db/client.ts";
import { users } from "./db/schema.ts";

/** A request the business rules turned down. Safe to show to users and the model. */
export class RefusedError extends Error {
  override name = "RefusedError";
}

export type Role = (typeof users.$inferSelect)["role"];
export type Permission = "view_costs" | "upload" | "draft" | "approve" | "send";

const PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ["view_costs", "upload", "draft", "approve", "send"],
  project_manager: ["view_costs", "upload", "draft", "approve", "send"],
  field: ["upload", "draft"], // crews can report changes, but don't see costs or margins
};

/** Project managers can approve up to this total. Owners have no limit. */
export const PM_APPROVAL_LIMIT_CENTS = 500_000;

export interface Actor {
  userId: string;
  orgId: string;
  role: Role;
  /** "agent" means the model is acting for this user, with at most their permissions. */
  channel: "agent" | "human";
}

/** Role and company always come from the database, never from the caller. */
export async function loadActor(db: DbLike, userId: string, channel: Actor["channel"]): Promise<Actor> {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new RefusedError(`Unknown user "${userId}". If the database is new, run: npm run db:reset`);
  return { userId: user.id, orgId: user.orgId, role: user.role, channel };
}

export function can(actor: Actor, permission: Permission): boolean {
  if (permission === "approve" && actor.channel !== "human") return false;
  return PERMISSIONS[actor.role].includes(permission);
}

export function requirePermission(actor: Actor, permission: Permission): void {
  if (can(actor, permission)) return;
  throw new RefusedError(
    permission === "approve" && actor.channel === "agent"
      ? "Agents cannot approve, reject or reopen change orders. A person must do it."
      : `Role "${actor.role}" does not have permission to ${permission.replace("_", " ")}.`,
  );
}
