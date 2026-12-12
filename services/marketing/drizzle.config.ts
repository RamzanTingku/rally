import { defineConfig } from "drizzle-kit";

// Only generate and check need this; they don't touch a database.
export default defineConfig({
  dialect: "mysql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
