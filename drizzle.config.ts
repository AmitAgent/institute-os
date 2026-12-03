import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Next.js convention: local values live in .env.local; fall back to .env.
config({ path: ".env.local", quiet: true });
config({ quiet: true });

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema/index.ts",
  out: "./drizzle",
  // Read lazily: `drizzle-kit generate` needs no database.
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
  verbose: true,
});
