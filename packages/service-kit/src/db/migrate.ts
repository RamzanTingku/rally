import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Logger } from "pino";
import type { DbPool } from "./pg.js";

export interface MigrateOptions {
  /** The folder drizzle-kit generate writes to (it holds meta/_journal.json). */
  folder: string | URL;
  /** Names the lock, so instances of the same service wait for each other and no one else. */
  service: string;
  logger?: Logger;
}

/**
 * Applies the service's committed migrations at start-up (TDD §6.8). Instances that start together
 * queue on a Postgres advisory lock: the first migrates, the rest find nothing left to do. Drizzle's
 * bookkeeping table lives in the service's own schema (its role can create nothing elsewhere).
 * Returns false when the service has no migrations yet.
 */
export async function migrateWithLock(pool: DbPool, opts: MigrateOptions): Promise<boolean> {
  const folder = opts.folder instanceof URL ? fileURLToPath(opts.folder) : opts.folder;
  if (!existsSync(join(folder, "meta", "_journal.json"))) {
    opts.logger?.debug({ folder }, "no migrations yet");
    return false;
  }
  const lock = `rally_migrate_${opts.service}`;
  const client = await pool.connect();
  try {
    // Session-level lock on this connection, held until the migrations below are done.
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [lock]);
    try {
      const { rows } = await client.query<{ schema: string }>("SELECT current_schema() AS schema");
      await migrate(drizzle({ client }), { migrationsFolder: folder, migrationsSchema: rows[0]!.schema });
      opts.logger?.info({ folder }, "migrations applied");
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lock]);
    }
  } finally {
    client.release();
  }
  return true;
}
