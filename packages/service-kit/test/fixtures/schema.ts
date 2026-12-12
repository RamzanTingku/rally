import { int, mysqlTable, varchar } from "drizzle-orm/mysql-core";

export const widget = mysqlTable("widget", {
  id: varchar("id", { length: 26 }).primaryKey(),
  count: int("count").notNull(),
});
