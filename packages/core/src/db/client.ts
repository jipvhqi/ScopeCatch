import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema.ts";

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));
export const DEFAULT_DATA_DIR = fileURLToPath(new URL("../../../../.data/pglite", import.meta.url));

/** Opens a migrated database. Omit `dataDir` for a throwaway in-memory one. */
export async function openDb(dataDir?: string) {
  if (dataDir) mkdirSync(dirname(dataDir), { recursive: true });
  const client = await PGlite.create({ ...(dataDir && { dataDir }), extensions: { vector } });
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return { db, close: () => client.close() };
}

export type Db = Awaited<ReturnType<typeof openDb>>["db"];

/** Accepts either a connection or an open transaction. */
export type DbLike = Pick<Db, "select" | "insert" | "update" | "delete">;
