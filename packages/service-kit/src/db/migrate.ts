import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { Logger } from "pino";

export interface MigrateOptions {
  /** The folder drizzle-kit generate writes to (it holds meta/_journal.json). */
  folder: string | URL;
  /** Names the lock, so instances of the same service wait for each other and no one else. */
  service: string;
  logger?: Logger;
  /** How long an instance waits for another one's migrations to finish (seconds). */
  lockTimeoutSec?: number;
}

/**
 * Applies the service's committed migrations at start-up (TDD §6.8). Instances that start together
 * queue on a MySQL GET_LOCK: the first migrates, the rest find nothing left to do.
 * Returns false when the service has no migrations yet.
 */
export async function migrateWithLock(pool: Pool, opts: MigrateOptions): Promise<boolean> {
  const folder = opts.folder instanceof URL ? fileURLToPath(opts.folder) : opts.folder;
  if (!existsSync(join(folder, "meta", "_journal.json"))) {
    opts.logger?.debug({ folder }, "no migrations yet");
    return false;
  }
  const lock = `rally_migrate_${opts.service}`;
  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, ?) AS got", [lock, opts.lockTimeoutSec ?? 60]);
    if (rows[0]?.got !== 1) throw new Error(`Timed out waiting for the ${lock} migration lock`);
    try {
      // The lock belongs to this connection, so the migrations run on it too.
      await migrate(drizzle({ client: conn }), { migrationsFolder: folder });
      opts.logger?.info({ folder }, "migrations applied");
    } finally {
      await conn.query("SELECT RELEASE_LOCK(?)", [lock]);
    }
  } finally {
    conn.release();
  }
  return true;
}
