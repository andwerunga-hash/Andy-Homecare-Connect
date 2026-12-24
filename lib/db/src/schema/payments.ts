import { sql } from "drizzle-orm";
import { pgTable, text, serial, integer, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const paymentsTable = pgTable("payments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  mpesaCode: text("mpesa_code").notNull(),
  amount: integer("amount").notNull().default(250),
  status: text("status").notNull().default("pending"), // 'pending' | 'verified' | 'rejected'
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  userIdIndex: index("payments_user_id_idx").on(table.userId),
  mpesaCodeUnique: uniqueIndex("payments_mpesa_code_unique").on(sql`upper(${table.mpesaCode})`),
}));

export const insertPaymentSchema = createInsertSchema(paymentsTable).omit({
  id: true,
  submittedAt: true,
});
export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof paymentsTable.$inferSelect;
