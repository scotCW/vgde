import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { QUESTION_BANK } from "./questionBank.js";

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  const existing = await prisma.questionBank.count();
  if (existing > 0) {
    console.log(`Question bank already has ${existing} rows, skipping seed.`);
    return;
  }

  await prisma.questionBank.createMany({
    data: QUESTION_BANK.map((q) => ({ id: randomUUID(), text: q.text, tags: q.tags })),
  });
  console.log(`Seeded ${QUESTION_BANK.length} questions.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
