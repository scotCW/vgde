import { randomUUID } from "node:crypto";
import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "../src/prisma/contract.js";
import contractJson from "../src/prisma/contract.json" with { type: "json" };
import { QUESTION_BANK } from "./questionBank.js";

// Its own client rather than src/db.ts: the runtime image ships compiled
// dist/ plus this file (run with tsx), not the app's TypeScript source.
const db = postgres({ contract: contractFromJson<Contract>(contractJson), url: process.env["DATABASE_URL"] });

async function main() {
  const { existing } = await db.orm.public.QuestionBank.aggregate((a) => ({ existing: a.count() }));
  if (existing > 0) {
    console.log(`Question bank already has ${existing} rows, skipping seed.`);
    return;
  }

  await db.orm.public.QuestionBank.createAndCount(
    QUESTION_BANK.map((q) => ({ id: randomUUID(), text: q.text, tags: [...q.tags] })),
  );
  console.log(`Seeded ${QUESTION_BANK.length} questions.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.close();
  });
