import type { Pool } from "mysql2/promise";

/**
 * The two tables every service with data keeps for the event bus (ADR-016, TDD §2.3).
 * Created here until the Drizzle migrations ticket owns them.
 */
export const BUS_TABLES = [
  `CREATE TABLE IF NOT EXISTS outbox (
    id CHAR(26) NOT NULL PRIMARY KEY,
    type VARCHAR(100) NOT NULL,
    version INT NOT NULL,
    envelope JSON NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    published_at DATETIME(3) NULL,
    KEY outbox_unpublished (published_at, id)
  )`,
  `CREATE TABLE IF NOT EXISTS processed_event (
    consumer VARCHAR(60) NOT NULL,
    event_id CHAR(26) NOT NULL,
    processed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (consumer, event_id)
  )`,
];

export async function ensureBusTables(pool: Pool): Promise<void> {
  for (const sql of BUS_TABLES) await pool.query(sql);
}
