import { createPool, type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateWithLock } from "../src/index.js";

// Runs against the local Docker MySQL. Skipped when it isn't there.
const ROOT_URL = process.env.TEST_MYSQL_ROOT_URL ?? "mysql://root:rally-root@127.0.0.1:3306";
const DB = "rally_migrate_test";
const folder = new URL("./fixtures/migrations", import.meta.url);
const pools: Pool[] = [];
let available = false;

const pool = () => {
  const p = createPool({ uri: `${ROOT_URL}/${DB}`, ssl: { rejectUnauthorized: false }, connectionLimit: 2 });
  pools.push(p);
  return p;
};

beforeAll(async () => {
  try {
    const root = createPool({ uri: ROOT_URL, ssl: { rejectUnauthorized: false }, connectTimeout: 2000 });
    await root.query(`DROP DATABASE IF EXISTS ${DB}`);
    await root.query(`CREATE DATABASE ${DB}`);
    await root.end();
    available = true;
  } catch (e) {
    console.warn(`migration tests skipped: local MySQL not reachable (${(e as Error).message})`);
  }
});
afterAll(async () => {
  await Promise.all(pools.map((p) => p.end()));
});

describe.runIf(() => available)("migrations at start-up", () => {
  it("migrates once when several instances start together", async () => {
    const instances = [pool(), pool(), pool()];
    const results = await Promise.all(
      instances.map((p) => migrateWithLock(p, { folder, service: "test", lockTimeoutSec: 10 })),
    );
    expect(results).toEqual([true, true, true]);

    const [applied] = await instances[0]!.query<RowDataPacket[]>("SELECT * FROM __drizzle_migrations");
    expect(applied).toHaveLength(1);
    await instances[0]!.query("INSERT INTO widget VALUES ('w1', 2)");
    const [rows] = await instances[0]!.query<RowDataPacket[]>("SELECT * FROM widget");
    expect(rows).toEqual([{ id: "w1", count: 2 }]);
  });

  it("does nothing for a service with no migrations yet", async () => {
    expect(await migrateWithLock(pool(), { folder: "/nonexistent", service: "test" })).toBe(false);
  });
});
