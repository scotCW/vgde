import { db } from "../db.js";

export const DATA_EXPORT_VERSION = 1;

/**
 * Everything tied to a user's account, in one downloadable bundle: the
 * account itself (no password hash — never export secrets), linked OIDC
 * identities, custom cards, every game they've played in, and every vote
 * they personally cast. Votes are otherwise never exposed with voter
 * identity to *other* players — exporting your own vote history to
 * yourself doesn't touch that guarantee, you already know what you voted.
 */
export async function exportAllMyData(userId: string) {
  const account = await db.orm.public.User.select("id", "email", "displayNameDefault", "createdAt").firstOrThrow({
    id: userId,
  });

  const oidcIdentities = await db.orm.public.OidcIdentity.where({ userId }).select("issuer", "subject", "linkedAt").all();

  // Names and dates only: a token's hash is a credential, not personal data.
  const apiTokens = await db.orm.public.ApiToken.where({ userId })
    .select("name", "prefix", "createdAt", "lastUsedAt")
    .orderBy((t) => t.createdAt.asc())
    .all();

  const customCards = await db.orm.public.QuestionBank.where({ createdByUserId: userId })
    .select("text", "tags", "createdAt")
    .orderBy((q) => q.createdAt.asc())
    .all();

  const players = await db.orm.public.Player.where({ userId })
    .include("gameSession")
    .orderBy((p) => p.joinedAt.asc())
    .all();

  const playerIds = players.map((p) => p.id);
  const votes = playerIds.length
    ? await db.orm.public.Vote.where((v) => v.voterPlayerId.in(playerIds))
        .include("sessionQuestion")
        .orderBy((v) => v.createdAt.asc())
        .all()
    : [];

  const joinCodeByGameSessionId = new Map(players.map((p) => [p.gameSessionId, p.gameSession.joinCode]));
  const targetIds = [...new Set(votes.map((v) => v.targetPlayerId).filter((id): id is string => id !== null))];
  const targetNameById = new Map(
    targetIds.length
      ? (
          await db.orm.public.Player.where((p) => p.id.in(targetIds)).select("id", "displayName").all()
        ).map((t) => [t.id, t.displayName] as const)
      : [],
  );

  return {
    version: DATA_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    account,
    oidcIdentities,
    apiTokens,
    customCards,
    games: players.map((p) => ({
      joinCode: p.gameSession.joinCode,
      status: p.gameSession.status,
      isHost: p.gameSession.hostUserId === userId,
      displayName: p.displayName,
      cardsWon: p.cardsWon,
      joinedAt: p.joinedAt,
      gameCreatedAt: p.gameSession.createdAt,
      gameCompletedAt: p.gameSession.completedAt,
    })),
    votes: votes.map((v) => ({
      joinCode: joinCodeByGameSessionId.get(v.sessionQuestion.gameSessionId) ?? null,
      questionText: v.sessionQuestion.text,
      // null = abstained (voluntary or auto) rather than picked someone.
      target: v.targetPlayerId ? (targetNameById.get(v.targetPlayerId) ?? null) : null,
      isAutoAbstain: v.isAutoAbstain,
      createdAt: v.createdAt,
    })),
  };
}
