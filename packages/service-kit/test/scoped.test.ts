import { eq } from "drizzle-orm";
import { integer, pgTable, varchar } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, scoped, tenantIdColumn, type Db, type DbPool } from "../src/db/index.js";
import { freshDatabase } from "./helpers/pg.js";

const quote = pgTable("quote", {
  tenantId: tenantIdColumn(),
  id: varchar("id", { length: 26 }).primaryKey(),
  title: varchar("title", { length: 100 }).notNull(),
  people: integer("people").notNull(),
});

// Runs against the local Docker Postgres. Skipped when it isn't there.
let pool: DbPool | null = null;
let db: Db;
let available = false;

beforeAll(async () => {
  pool = await freshDatabase("rally_scoped_test", "scoped");
  if (!pool) return;
  await pool.query(
    "CREATE TABLE quote (tenant_id CHAR(26) NOT NULL, id VARCHAR(26) PRIMARY KEY, title VARCHAR(100) NOT NULL, people INT NOT NULL)",
  );
  await pool.query("CREATE INDEX quote_tenant ON quote (tenant_id, id)");
  db = createDb(pool);
  available = true;
});
afterAll(async () => {
  await pool?.end();
});

describe("scoped() (TDD §5.1, §5.3)", () => {
  it("refuses a context without an agency", () => {
    expect(() => scoped({} as Db, {})).toThrow(/agency/);
  });

  it.runIf(() => available)("keeps every query inside the caller's agency", async () => {
    const a = scoped(db, { tenantId: "A".repeat(26) });
    const b = scoped(db, { tenantId: "B".repeat(26) });
    await a.insert(quote, { id: "qa", title: "Sylhet retreat", people: 30 });
    await b.insert(quote, [{ id: "qb", title: "Cox's Bazar wedding", people: 200 }]);

    expect((await a.select(quote)).map((q) => q.id)).toEqual(["qa"]);
    expect(await a.select(quote, eq(quote.id, "qb"))).toEqual([]);

    // B's row can't be changed or removed by A, and A can't move its own row to B.
    await a.update(quote, { title: "taken" }, eq(quote.id, "qb"));
    await a.delete(quote, eq(quote.id, "qb"));
    await a.update(quote, { people: 31, tenantId: "B".repeat(26) } as never, eq(quote.id, "qa"));

    const { rows } = await pool!.query("SELECT tenant_id, id, title, people FROM quote ORDER BY id");
    expect(rows).toEqual([
      { tenant_id: "A".repeat(26), id: "qa", title: "Sylhet retreat", people: 31 },
      { tenant_id: "B".repeat(26), id: "qb", title: "Cox's Bazar wedding", people: 200 },
    ]);
  });

  it.runIf(() => available)("puts tenant_id in the SQL of every select", () => {
    const { sql, params } = scoped(db, { tenantId: "A".repeat(26) })
      .select(quote, eq(quote.id, "x"))
      .toSQL();
    expect(sql).toMatch(/where \("quote"\."tenant_id" = \$1 and "quote"\."id" = \$2\)/);
    expect(params).toEqual(["A".repeat(26), "x"]);
  });

  it("doesn't let a caller set tenant_id on insert (type check)", () => {
    const a = () => scoped({} as Db, { tenantId: "A".repeat(26) });
    // @ts-expect-error tenantId comes from the context, never from the caller
    const bad = () => a().insert(quote, { id: "q", title: "t", people: 1, tenantId: "B".repeat(26) });
    expect(typeof bad).toBe("function");
  });
});
