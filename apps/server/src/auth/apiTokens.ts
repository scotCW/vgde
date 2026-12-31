import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db } from "../db.js";
import { GameError } from "../games/errors.js";
import type { AuthedUser } from "./session.js";

// Recognisable in a leaked log or a secret scanner, and lets the auth hook
// tell a token from anything else in an Authorization header.
const TOKEN_PREFIX = "vgde_";
const MAX_TOKENS_PER_USER = 10;
// lastUsedAt is a hint for "which of these can I revoke?", not an audit
// log; writing it at most once a minute keeps a busy script from turning
// every read into a write.
const LAST_USED_RESOLUTION_MS = 60_000;

declare module "fastify" {
  interface FastifyContextConfig {
    /**
     * Opts a route in to personal API tokens. Only the custom-card routes
     * set this: a token can manage its owner's cards and nothing else.
     */
    apiToken?: boolean;
  }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isApiTokenHeader(header: string | undefined): header is string {
  return typeof header === "string" && header.startsWith(`Bearer ${TOKEN_PREFIX}`);
}

/** Resolves `Authorization: Bearer vgde_...` to its owner, or null if unknown/revoked. */
export async function getUserFromApiToken(header: string): Promise<AuthedUser | null> {
  const token = header.slice("Bearer ".length).trim();
  const row = await db.orm.public.ApiToken.include("user").first({ tokenHash: hashToken(token) });
  if (!row) return null;

  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await db.orm.public.ApiToken.where({ id: row.id }).updateFirst({ lastUsedAt: new Date() });
  }
  return { id: row.user.id, email: row.user.email, displayNameDefault: row.user.displayNameDefault };
}

export async function listApiTokens(userId: string) {
  return db.orm.public.ApiToken.where({ userId })
    .select("id", "name", "prefix", "createdAt", "lastUsedAt")
    .orderBy((t) => t.createdAt.asc())
    .all();
}

/** Returns the token itself exactly once; only its hash is kept. */
export async function createApiToken(userId: string, name: string) {
  const { count } = await db.orm.public.ApiToken.where({ userId }).aggregate((a) => ({ count: a.count() }));
  if (count >= MAX_TOKENS_PER_USER) {
    throw new GameError("TOO_MANY_TOKENS", `You can have at most ${MAX_TOKENS_PER_USER} tokens; revoke one first`, 409);
  }
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const row = await db.orm.public.ApiToken.create({
    id: randomUUID(),
    userId,
    name,
    tokenHash: hashToken(token),
    prefix: token.slice(0, TOKEN_PREFIX.length + 6),
  });
  return { id: row.id, name: row.name, prefix: row.prefix, createdAt: row.createdAt, lastUsedAt: null, token };
}

export async function revokeApiToken(userId: string, tokenId: string) {
  const n = await db.orm.public.ApiToken.where({ id: tokenId, userId }).deleteAndCount();
  if (n === 0) throw new GameError("TOKEN_NOT_FOUND", "Token not found", 404);
}
