import { and, eq, type InferInsertModel, type SQL } from "drizzle-orm";
import { char, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { DbClient, DbPool } from "./pg.js";
import type { RallyContext } from "../context.js";
import { AppError } from "../errors.js";

/** The tenant_id column every agency-owned table starts with (TDD §5.1 rule 1). */
export const tenantIdColumn = () => char("tenant_id", { length: 26 }).notNull();

export type TenantTable = PgTable & { tenantId: PgColumn };
export type Db = NodePgDatabase<Record<string, never>>;
type Insert<T extends TenantTable> = Omit<InferInsertModel<T>, "tenantId">;

/** The raw Drizzle client. Only a service's own src/db/ may hold it (TDD §5.1 rule 2; checked by pnpm lint:deps). */
export const createDb = (pool: DbPool | DbClient): Db => drizzle({ client: pool });

/**
 * Every query for one agency (TDD §5.1 rule 3, §5.3): selects, updates and deletes are filtered by
 * the context's tenant, inserts get it set, and an update can't move a row to another agency.
 */
export function scoped(db: Db, ctx: Pick<RallyContext, "tenantId">) {
  const t = ctx.tenantId;
  if (!t) throw new AppError("forbidden", "This needs an agency");
  const mine = (table: TenantTable, where?: SQL) => and(eq(table.tenantId, t), where);
  return {
    tenantId: t,
    select<T extends TenantTable>(table: T, where?: SQL) {
      return db
        .select()
        .from(table as PgTable)
        .where(mine(table, where)) as unknown as Promise<T["$inferSelect"][]> & {
        toSQL(): { sql: string; params: unknown[] };
      };
    },
    insert<T extends TenantTable>(table: T, values: Insert<T> | Insert<T>[]) {
      const rows = (Array.isArray(values) ? values : [values]).map((v) => ({ ...v, tenantId: t }));
      // Drizzle cannot relate a generic table to its insert type; the rows match Insert<T> plus tenantId.
      return db.insert(table).values(rows as never);
    },
    update<T extends TenantTable>(table: T, set: Partial<Insert<T>>, where: SQL) {
      const { tenantId: _ignored, ...rest } = set as Partial<InferInsertModel<T>> & { tenantId?: unknown };
      return db
        .update(table)
        .set(rest as never)
        .where(mine(table, where));
    },
    delete<T extends TenantTable>(table: T, where: SQL) {
      return db.delete(table).where(mine(table, where));
    },
  };
}

export type Scoped = ReturnType<typeof scoped>;
