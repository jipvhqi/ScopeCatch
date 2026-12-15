import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_DATA_DIR, openDb, type Db } from "./client.ts";

/** Runs one unit of work against a database. Lets callers ignore how it is opened. */
export type WithDb = <T>(work: (db: Db) => Promise<T>) => Promise<T>;

const LOCK_TIMEOUT_MS = 15_000;
const SQLITE_BUSY = 5;

/**
 * PGlite data folders support one process at a time, but the MCP server and the
 * review command are separate processes. So each unit of work takes a lock,
 * opens the database, and closes it again.
 *
 * The lock is an exclusive SQLite transaction because the operating system
 * releases it if the process crashes, unlike a hand-made lock file. A hosted
 * Postgres needs none of this: swap in a WithDb backed by a connection pool.
 */
export function localDb(dataDir = process.env.SCOPECATCH_DATA_DIR ?? DEFAULT_DATA_DIR): WithDb {
  return async (work) => {
    mkdirSync(dirname(dataDir), { recursive: true });
    const lock = await acquireLock(`${dataDir}.lock`);
    try {
      const { db, close } = await openDb(dataDir);
      try {
        return await work(db);
      } finally {
        await close();
      }
    } finally {
      lock.close();
    }
  };
}

/**
 * Retries with async sleeps rather than SQLite's own busy timeout, which would
 * block the event loop and stop a holder in this process from ever finishing.
 */
async function acquireLock(path: string): Promise<DatabaseSync> {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    const lock = new DatabaseSync(path, { timeout: 0 });
    try {
      lock.exec("begin exclusive");
      return lock;
    } catch (error) {
      lock.close();
      if ((error as { errcode?: number }).errcode !== SQLITE_BUSY) throw error;
      if (Date.now() > deadline) throw new Error("Timed out waiting for another ScopeCatch process.");
    }
    await sleep(20 + Math.random() * 30);
  }
}
