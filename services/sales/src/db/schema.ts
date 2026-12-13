// Drizzle tables for the rally_sales schema (TDD §6). After a change: pnpm --filter @rally/sales db:generate,
// review and commit the SQL in drizzle/; it is applied when the service starts.
import { char, index, integer, pgTable, primaryKey, timestamp, varchar, text, bigint } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const minor = (name: string) => bigint(name, { mode: "number" });

/**
 * The catalogue (FR-4.2): things an agency sells. An item has its own price and cost; a package is a named
 * bundle of items whose price and cost are worked out from them. Quotes copy what they use, so later price
 * changes never alter a quote that was already sent.
 */
export const catalogItems = pgTable(
  "catalog_items",
  {
    id: char("id", { length: 26 }).primaryKey(),
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    /** item or package */
    kind: varchar("kind", { length: 10 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    category: varchar("category", { length: 60 }),
    /** each, per_guest, per_day, per_hour (LINE_UNITS in @rally/shared) */
    unit: varchar("unit", { length: 12 }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    /** Items only; a package's come from its parts. */
    priceMinor: minor("price_minor"),
    costMinor: minor("cost_minor"),
    /** Until the vendors module arrives (FR-7.1), the usual supplier by name. */
    vendorName: varchar("vendor_name", { length: 120 }),
    archivedAt: at("archived_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("catalog_items_tenant").on(t.tenantId, t.kind, t.name)],
);

/** What a package contains. */
export const catalogPackageItems = pgTable(
  "catalog_package_items",
  {
    tenantId: char("tenant_id", { length: 26 }).notNull(),
    packageId: char("package_id", { length: 26 })
      .notNull()
      .references(() => catalogItems.id, { onDelete: "cascade" }),
    itemId: char("item_id", { length: 26 })
      .notNull()
      .references(() => catalogItems.id),
    /** Quantity in thousandths; per_guest items ignore it and follow the guest count. */
    qtyMilli: integer("qty_milli").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.packageId, t.itemId] })],
);
