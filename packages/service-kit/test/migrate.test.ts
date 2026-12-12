import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateWithLock } from "../src/index.js";
import { createPool, type DbPool } from "../src/db/pg.js";
import { databaseUrl, freshDatabase } from "./helpers/pg.js";

// Runs against the local Docker Postgres. Skipped when it isn't there.
const DB = "rally_migrate_test";
const folder = new URL("./fixtures/migrations", import.meta.url);
const pools: DbPool[] = [];
let available = false;

const pool = () => {
  const p = createPool(databaseUrl(DB), { max: 2 });
  pools.push(p);
  return p;
};

beforeAll(async () => {
  const p = await freshDatabase(DB, "migration");
  if (!p) return;
  await p.end();
  available = true;
});
afterAll(async () => {
  await Promise.all(pools.map((p) => p.end()));
});

describe.runIf(() => available)("migrations at start-up", () => {
  it("migrates once when several instances start together", async () => {
    const instances = [pool(), pool(), pool()];
    const results = await Promise.all(instances.map((p) => migrateWithLock(p, { folder, service: "test" })));
    expect(results).toEqual([true, true, true]);

    const { rows: applied } = await instances[0]!.query("SELECT * FROM public.__drizzle_migrations");
    expect(applied).toHaveLength(1);
    await instances[0]!.query("INSERT INTO widget VALUES ('w1', 2)");
    const { rows } = await instances[0]!.query("SELECT * FROM widget");
    expect(rows).toEqual([{ id: "w1", count: 2 }]);
  });

  it("does nothing for a service with no migrations yet", async () => {
    expect(await migrateWithLock(pool(), { folder: "/nonexistent", service: "test" })).toBe(false);
  });
});
