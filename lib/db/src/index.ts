import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

// Preview deployments must fail closed unless an isolated test database is configured.
const isPreview = process.env.VERCEL_ENV === "preview";
const databaseUrl = isPreview ? process.env.DATABASE_URL_TEST : process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    isPreview
      ? "DATABASE_URL_TEST must be set for Preview deployments."
      : "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: databaseUrl });
export const db = drizzle(pool, { schema });

export * from "./schema";
