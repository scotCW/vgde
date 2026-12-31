import { GameConfigSchema } from "@voting-game/shared";
import { db, textArray } from "../db.js";
import { GameError } from "./errors.js";
import { rooms } from "./rooms.js";
import { eligibleQuestions } from "./service.js";

/**
 * The categories this game can actually draw from: the built-in bank plus
 * the host's own custom cards. Never the whole table, which would show
 * every user's private custom-card tags to strangers.
 */
export async function tagVoteCandidates(hostUserId: string | null): Promise<string[]> {
  const rows = await eligibleQuestions(hostUserId).select("tags").all();
  return [...new Set(rows.flatMap((r) => textArray(r.tags)))].sort();
}

/** Host delegates which question-bank tags to exclude to the table. */
export async function openTagVote(sessionId: string, requesterUserId: string) {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== requesterUserId) {
    throw new GameError("NOT_HOST", "Only the host can start a category vote", 403);
  }
  if (session.status !== "LOBBY") {
    throw new GameError("SESSION_ALREADY_STARTED", "Categories are locked once the game starts", 409);
  }
  if (session.modeVoteOpen) {
    throw new GameError("VOTE_IN_PROGRESS", "Only one lobby vote can run at a time", 409);
  }

  await db.transaction(async (tx) => {
    await tx.orm.public.TagVote.where({ gameSessionId: sessionId }).deleteAll();
    await tx.orm.public.GameSession.where({ id: sessionId }).updateFirst({ tagVoteOpen: true });
  });

  rooms.broadcast(sessionId, "tagvote:opened", { candidates: await tagVoteCandidates(session.hostUserId) });
}

/** Host can force an early resolution (e.g. someone's AFK) using whatever votes are in so far. */
export async function closeTagVote(sessionId: string, requesterUserId: string) {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== requesterUserId) {
    throw new GameError("NOT_HOST", "Only the host can close a category vote", 403);
  }
  if (!session.tagVoteOpen) {
    throw new GameError("NO_TAG_VOTE", "There's no category vote in progress", 409);
  }
  await resolveTagVote(sessionId);
}

export async function submitTagVote(sessionId: string, voterPlayerId: string, excludedTags: string[]) {
  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (!session.tagVoteOpen) {
    throw new GameError("NO_TAG_VOTE", "There's no category vote in progress", 409);
  }
  const voter = session.players.find((p) => p.id === voterPlayerId);
  if (!voter) throw new GameError("NOT_A_PLAYER", "You are not a player in this session", 403);

  const validTags = new Set(await tagVoteCandidates(session.hostUserId));
  const deduped = [...new Set(excludedTags)];
  if (!deduped.every((t) => validTags.has(t))) {
    throw new GameError("INVALID_TAG", "Not a valid question category", 422);
  }

  await db.orm.public.TagVote.upsert({
    create: { gameSessionId: sessionId, voterPlayerId, excludedTags: deduped },
    update: { excludedTags: deduped },
    conflictOn: ["gameSessionId", "voterPlayerId"],
  });

  await checkTagVoteProgress(sessionId);
}

/** As checkModeVoteProgress: also run when a player leaves mid-vote. */
export async function checkTagVoteProgress(sessionId: string) {
  const [{ submitted }, { total }] = await Promise.all([
    db.orm.public.TagVote.where({ gameSessionId: sessionId }).aggregate((a) => ({ submitted: a.count() })),
    db.orm.public.Player.where({ gameSessionId: sessionId }).aggregate((a) => ({ total: a.count() })),
  ]);
  rooms.broadcast(sessionId, "tagvote:progress", { submitted, total });

  if (submitted >= total) {
    await resolveTagVote(sessionId);
  }
}

/**
 * Resolution is a union, not a majority: a tag is excluded from the session
 * if even one player asked to leave it out. This is a content-comfort
 * filter (nobody should end up seeing a category they didn't want), not a
 * popularity contest — the same reasoning behind voluntary abstain always
 * being allowed elsewhere in the app.
 */
async function resolveTagVote(sessionId: string) {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session || !session.tagVoteOpen) return;

  const votes = await db.orm.public.TagVote.where({ gameSessionId: sessionId }).all();
  const excludedTags = [...new Set(votes.flatMap((v) => textArray(v.excludedTags)))].sort();

  const currentConfig = GameConfigSchema.parse(session.config);
  const next = GameConfigSchema.safeParse({ ...currentConfig, excludedTags });

  // The union can exceed the config's tag limit when the host's pool has
  // that many categories. Close the vote with settings unchanged rather
  // than leave it open and the game unstartable; the host can pick
  // exclusions by hand.
  await db.orm.public.GameSession.where({ id: sessionId }).updateFirst({
    ...(next.success ? { config: next.data } : {}),
    tagVoteOpen: false,
  });
  await db.orm.public.TagVote.where({ gameSessionId: sessionId }).deleteAll();

  rooms.broadcast(sessionId, "tagvote:resolved", {
    excludedTags: next.success ? excludedTags : currentConfig.excludedTags,
    applied: next.success,
  });
}
