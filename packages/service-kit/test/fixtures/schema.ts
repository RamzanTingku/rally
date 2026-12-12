import { integer, pgTable, varchar } from "drizzle-orm/pg-core";

export const widget = pgTable("widget", {
  id: varchar("id", { length: 26 }).primaryKey(),
  count: integer("count").notNull(),
});
