import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "./prisma/contract.js";
import contractJson from "./prisma/contract.json" with { type: "json" };

// contract.json / contract.d.ts are emitted from prisma/schema.prisma by
// `prisma contract emit` (run by the build). The client connects lazily, on
// its first query.
export const db = postgres({
  contract: contractFromJson<Contract>(contractJson),
  url: process.env["DATABASE_URL"],
});

/**
 * Postgres text[] columns (tags, excludedTags, candidatePlayerIds) are typed
 * as nullable arrays of nullable strings, which is what the column allows.
 * This app never writes a null array or element, so normalise on read.
 */
export function textArray(value: readonly (string | null)[] | null): string[] {
  return (value ?? []).filter((v): v is string => v !== null);
}
