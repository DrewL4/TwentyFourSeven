import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma 7 reads the connection URL here instead of the schema's datasource block.
// `prisma generate` doesn't open the database, so the image build works without DATABASE_URL.
export default defineConfig({
  schema: "prisma/schema",
  datasource: {
    url: process.env.DATABASE_URL ?? "file:/app/database/production.db",
  },
});
