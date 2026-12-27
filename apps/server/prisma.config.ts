import { defineConfig as ormConfig, postgres18, postgresDriver, prisma7Schema } from "@prisma/orm-postgres/config";
import { definePrismaConfig } from "prisma/config";

// The CLI reads no .env on its own. Load it if present for local dev; in
// Docker DATABASE_URL comes from the container environment.
try {
  process.loadEnvFile();
} catch {
  // no .env — fine
}

export default definePrismaConfig({
  orm: ormConfig({
    // schema.prisma stays the source of truth for the data model, read
    // through Prisma 8's Prisma 7 schema adapter. `prisma contract emit`
    // turns it into src/prisma/contract.{json,d.ts}, which the runtime
    // client (src/db.ts) is typed and built from.
    contract: prisma7Schema("prisma/schema.prisma", {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    output: "src/prisma",
    db: { connection: process.env["DATABASE_URL"] },
  }),
});
