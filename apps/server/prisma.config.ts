import { defineConfig } from "prisma/config";

// Prisma 7's CLI no longer reads .env itself. Load it if present for local
// dev; in Docker DATABASE_URL comes from the container environment and
// there is no .env file.
try {
  process.loadEnvFile();
} catch {
  // no .env — fine
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // Not prisma/config's env(): that throws when the variable is unset, and
  // `prisma generate` runs in the Docker build stage with no database.
  // Commands that do connect (migrate, db seed) still fail clearly without it.
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
