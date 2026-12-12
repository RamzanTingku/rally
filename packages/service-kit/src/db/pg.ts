import pg from "pg";

/** The connection pool of a service; each service connects as its own role to its own schema. */
export type DbPool = pg.Pool;
/** One connection, e.g. inside a transaction. */
export type DbClient = pg.PoolClient;
/** Anything that can run a statement: the pool, or a client inside a transaction. */
export type Queryable = Pick<pg.Pool, "query">;

export function createPool(url: string, opts: { ssl?: pg.PoolConfig["ssl"]; max?: number } = {}): DbPool {
  const pool = new pg.Pool({
    connectionString: url,
    max: opts.max ?? 10,
    connectionTimeoutMillis: 5000,
    ...(opts.ssl !== undefined ? { ssl: opts.ssl } : {}),
  });
  // A dropped idle connection must not crash the process; the next query reconnects.
  pool.on("error", () => undefined);
  return pool;
}

/** Runs `fn` in a transaction on one connection: committed if it returns, rolled back if it throws. */
export async function withTransaction<T>(pool: DbPool, fn: (tx: DbClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
