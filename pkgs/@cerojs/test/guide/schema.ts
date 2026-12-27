import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const orders = sqliteTable("orders", {
  id: text().primaryKey(),
  email: text().notNull(),
  cents: integer().notNull(),
});
export type Order = typeof orders.$inferSelect;
