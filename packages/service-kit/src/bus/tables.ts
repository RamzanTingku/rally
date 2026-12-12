import type { Queryable } from "../db/pg.js";

/** The two tables every service with data keeps for the event bus (ADR-016, TDD §2.3). */
export const BUS_TABLES = [
  `CREATE TABLE IF NOT EXISTS outbox (
    id CHAR(26) PRIMARY KEY,
    type VARCHAR(100) NOT NULL,
    version INT NOT NULL,
    envelope JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ NULL
  )`,
  "CREATE INDEX IF NOT EXISTS outbox_unpublished ON outbox (id) WHERE published_at IS NULL",
  `CREATE TABLE IF NOT EXISTS processed_event (
    consumer VARCHAR(60) NOT NULL,
    event_id CHAR(26) NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer, event_id)
  )`,
];

export async function ensureBusTables(db: Queryable): Promise<void> {
  for (const sql of BUS_TABLES) await db.query(sql);
}
