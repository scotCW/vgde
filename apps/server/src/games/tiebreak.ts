import { randomUUID } from "node:crypto";
import { GameConfigSchema, resolveRunoffTally, type CastVote } from "@voting-game/shared";
import { db, textArray } from "../db.js";
import { GameError } from "./errors.js";
import { rooms } from "./rooms.js";
import { applyResolvedQuestion, maybeAdvanceBatch } from "./reveal.js";

/**
 * Runoff votes are always open to abstain regardless of the session's
 * allowVoluntaryAbstain toggle — that flag governs the primary vote, not
 * this tie-break formality — and never touch a Deck Mode vote-card.
 */
export async function submitTieBreakVote(
  sessionId: string,
  tieBreakRoundId: string,
  voterPlayerId: string,
  targetPlayerId: string | null,
) {
  const round = await db.orm.public.TieBreakRound.include("sessionQuestion").first({ id: tieBreakRoundId });
  if (!round || round.sessionQuestion.gameSessionId !== sessionId) {
    throw new GameError("TIEBREAK_NOT_FOUND", "Tie-break round not found", 404);
  }
  if (round.resolved) {
    throw new GameError("TIEBREAK_ALREADY_RESOLVED", "This tie-break has already resolved", 409);
  }

  if (targetPlayerId !== null && !textArray(round.candidatePlayerIds).includes(targetPlayerId)) {
    throw new GameError(
      "INVALID_TIEBREAK_TARGET",
      "You can only vote for one of the tied candidates",
      422,
    );
  }

  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (!session.players.some((p) => p.id === voterPlayerId)) {
    throw new GameError("NOT_A_PLAYER", "You are not a player in this session", 403);
  }

  await db.orm.public.TieBreakVote.upsert({
    create: { id: randomUUID(), tieBreakRoundId, voterPlayerId, targetPlayerId },
    update: { targetPlayerId },
    conflictOn: ["tieBreakRoundId", "voterPlayerId"],
  });

  const { voteCount } = await db.orm.public.TieBreakVote.where({ tieBreakRoundId }).aggregate((a) => ({
    voteCount: a.count(),
  }));
  if (voteCount < session.players.length) return; // still waiting on other players

  const votes = await db.orm.public.TieBreakVote.where({ tieBreakRoundId }).all();
  const castVotes: CastVote[] = votes.map((v) => ({
    voterPlayerId: v.voterPlayerId,
    targetPlayerId: v.targetPlayerId,
    isAutoAbstain: false,
  }));

  const config = GameConfigSchema.parse(session.config);
  const runoffFallback = config.tieBreak.runoffFallback ?? "NO_AWARD";
  const { winnerPlayerId } = resolveRunoffTally(castVotes, runoffFallback);

  // Two final runoff votes can both get here; only the one that flips
  // `resolved` goes on to record the result.
  const claimed = await db.orm.public.TieBreakRound.where({ id: tieBreakRoundId, resolved: false }).updateAndCount({
    resolved: true,
    winnerPlayerId,
  });
  if (claimed === 0) return;

  // No winner in the event: under ONE_AT_A_TIME_SYNCED it isn't public
  // until the host reveals the question.
  rooms.broadcast(sessionId, "tiebreak:resolved", { sessionQuestionId: round.sessionQuestionId });

  await applyResolvedQuestion(round.sessionQuestionId, sessionId, config, winnerPlayerId, "TIE_BREAK");
  await maybeAdvanceBatch(sessionId);
}
