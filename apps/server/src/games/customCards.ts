import { randomUUID } from "node:crypto";
import { db, textArray } from "../db.js";
import { GameError } from "./errors.js";

export const CUSTOM_CARD_TEXT_MAX = 500;
export const CUSTOM_CARD_TAGS_MAX = 10;
export const CUSTOM_CARD_TAG_LENGTH_MAX = 30;
export const CUSTOM_CARD_IMPORT_MAX = 500;
export const CUSTOM_CARD_EXPORT_VERSION = 1;

function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

function toCard<C extends { tags: readonly (string | null)[] | null }>(card: C) {
  return { ...card, tags: textArray(card.tags) };
}

export async function listMyCustomCards(userId: string) {
  const cards = await db.orm.public.QuestionBank.where({ createdByUserId: userId })
    .select("id", "text", "tags", "createdAt")
    .orderBy((q) => q.createdAt.desc())
    .all();
  return cards.map(toCard);
}

export async function createCustomCard(userId: string, text: string, tags: string[]) {
  const card = await db.orm.public.QuestionBank.select("id", "text", "tags", "createdAt").create({
    id: randomUUID(),
    text: text.trim(),
    tags: normalizeTags(tags),
    createdByUserId: userId,
  });
  return toCard(card);
}

async function requireOwnedCard(userId: string, cardId: string) {
  const card = await db.orm.public.QuestionBank.first({ id: cardId });
  if (!card || card.createdByUserId !== userId) {
    // Same 404 whether it doesn't exist or belongs to someone else —
    // custom cards are private, so their existence shouldn't leak either.
    throw new GameError("CARD_NOT_FOUND", "No custom card with that id", 404);
  }
  return card;
}

export async function updateCustomCard(userId: string, cardId: string, text: string, tags: string[]) {
  await requireOwnedCard(userId, cardId);
  const card = await db.orm.public.QuestionBank.where({ id: cardId })
    .select("id", "text", "tags", "createdAt")
    .updateFirst({ text: text.trim(), tags: normalizeTags(tags) });
  if (!card) throw new GameError("CARD_NOT_FOUND", "No custom card with that id", 404);
  return toCard(card);
}

export async function deleteCustomCard(userId: string, cardId: string) {
  await requireOwnedCard(userId, cardId);
  await db.orm.public.QuestionBank.where({ id: cardId }).deleteFirst();
}

/**
 * A portable snapshot of one user's custom cards — just text+tags, no ids
 * or ownership, so it means the same thing re-imported into anyone else's
 * account. Lets a group share a homemade deck without needing one
 * designated host who happens to hold the only copy of it.
 */
export async function exportMyCustomCards(userId: string) {
  const cards = await db.orm.public.QuestionBank.where({ createdByUserId: userId })
    .select("text", "tags")
    .orderBy((q) => q.createdAt.asc())
    .all();
  return { version: CUSTOM_CARD_EXPORT_VERSION, cards: cards.map(toCard) };
}

/**
 * Bulk-adds cards to the importer's own custom bank, skipping anything
 * that's an exact text match for a card they already have — re-importing
 * the same file (or importing from someone who imported from you) doesn't
 * pile up duplicates.
 */
export async function importCustomCards(userId: string, cards: { text: string; tags: string[] }[]) {
  const existing = new Set(
    (await db.orm.public.QuestionBank.where({ createdByUserId: userId }).select("text").all()).map((c) => c.text),
  );

  const seenInThisImport = new Set<string>();
  const toCreate = cards
    .map((c) => ({ text: c.text.trim(), tags: normalizeTags(c.tags) }))
    .filter((c) => c.text.length > 0)
    .filter((c) => {
      if (existing.has(c.text) || seenInThisImport.has(c.text)) return false;
      seenInThisImport.add(c.text);
      return true;
    });

  if (toCreate.length > 0) {
    await db.orm.public.QuestionBank.createAndCount(
      toCreate.map((c) => ({ id: randomUUID(), text: c.text, tags: c.tags, createdByUserId: userId })),
    );
  }

  return { imported: toCreate.length, skipped: cards.length - toCreate.length };
}
