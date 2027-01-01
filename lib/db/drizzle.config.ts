import { defineConfig } from "drizzle-kit";
import path from "path";

const isPreview = process.env.VERCEL_ENV === "preview";
const databaseUrl = isPreview ? process.env.DATABASE_URL_TEST : process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    isPreview
      ? "DATABASE_URL_TEST, ensure the Preview test database is provisioned"
      : "DATABASE_URL, ensure the database is provisioned",
  );
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});
