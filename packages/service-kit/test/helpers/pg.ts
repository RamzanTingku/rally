import { createPool, type DbPool } from "../../src/db/pg.js";

/** The local Docker Postgres (docker compose up), as its superuser. */
const ADMIN_URL = process.env.TEST_PG_URL ?? "postgres://rally:rally-root@127.0.0.1:5432/rally";

/**
 * A new, empty database for one test file, or null (with a warning naming `what`) when Postgres
 * isn't running; CI fails on that warning.
 */
export async function freshDatabase(name: string, what: string): Promise<DbPool | null> {
  const admin = createPool(ADMIN_URL, { max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } catch (e) {
    console.warn(`${what} tests skipped: local Postgres not reachable (${(e as Error).message})`);
    return null;
  } finally {
    await admin.end();
  }
  return createPool(databaseUrl(name), { max: 5 });
}

/** The URL of a test database made by freshDatabase. */
export function databaseUrl(name: string): string {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return url.toString();
}
