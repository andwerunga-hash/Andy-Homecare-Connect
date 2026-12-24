import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const adminLoginAttemptsTable = pgTable(
  "admin_login_attempts",
  {
    ipHash: text("ip_hash").primaryKey(),
    attempts: integer("attempts").notNull(),
    windowExpiresAt: timestamp("window_expires_at", { withTimezone: true }).notNull(),
  },
  (table) => ({
    windowExpiresAtIndex: index("admin_login_attempts_expires_at_idx").on(
      table.windowExpiresAt,
    ),
  }),
);
