import { randomUUID } from "node:crypto";
import { GameConfigSchema, validateVote, type VoteCardRef } from "@voting-game/shared";
import { db } from "../db.js";
import { GameError } from "./errors.js";
import { rooms } from "./rooms.js";
import { finalizeBatchIfComplete } from "./reveal.js";

export async function submitVote(
  sessionId: string,
  sessionQuestionId: string,
  voterPlayerId: string,
  targetPlayerId: string | null,
) {
  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.status !== "VOTING") {
    throw new GameError("NOT_VOTING", "This session is not currently accepting votes", 409);
  }

  const voter = session.players.find((p) => p.id === voterPlayerId);
  if (!voter) throw new GameError("NOT_A_PLAYER", "You are not a player in this session", 403);

  const sessionQuestion = await db.orm.public.SessionQuestion.first({ id: sessionQuestionId });
  if (!sessionQuestion || sessionQuestion.gameSessionId !== sessionId) {
    throw new GameError("QUESTION_NOT_FOUND", "Question not found in this session", 404);
  }
  if (sessionQuestion.status !== "VOTING") {
    throw new GameError("QUESTION_NOT_OPEN", "This question is not open for voting", 409);
  }

  const config = GameConfigSchema.parse(session.config);
  const sessionPlayerIds = session.players.map((p) => p.id);

  let deck: VoteCardRef[] | undefined;
  if (config.mode === "DECK_UNIQUE") {
    const cards = await db.orm.public.VoteCard.where({ gameSessionId: sessionId }).all();
    deck = cards.map((c) => ({
      ownerPlayerId: c.ownerPlayerId,
      targetPlayerId: c.targetPlayerId,
      usedAt: c.usedAt,
    }));
  }

  const result = validateVote({
    config,
    voterPlayerId,
    targetPlayerId,
    sessionPlayerIds,
    deck,
  });
  if (!result.ok) {
    throw new GameError(result.reason, `Vote rejected: ${result.reason}`, 422);
  }

  const existingVote = await db.orm.public.Vote.where({ sessionQuestionId, voterPlayerId }).first();

  await db.transaction(async (tx) => {
    // Deck Mode: release the previously-consumed card if the player is
    // changing their answer before the batch closes.
    if (config.mode === "DECK_UNIQUE" && existingVote?.targetPlayerId) {
      await tx.orm.public.VoteCard.where({
        gameSessionId: sessionId,
        ownerPlayerId: voterPlayerId,
        targetPlayerId: existingVote.targetPlayerId,
      }).updateAll({ usedAt: null, usedOnSessionQuestionId: null });
    }

    await tx.orm.public.Vote.upsert({
      create: {
        id: randomUUID(),
        sessionQuestionId,
        voterPlayerId,
        targetPlayerId,
        isAutoAbstain: result.isAutoAbstain,
      },
      update: { targetPlayerId, isAutoAbstain: result.isAutoAbstain },
      conflictOn: ["sessionQuestionId", "voterPlayerId"],
    });

    if (config.mode === "DECK_UNIQUE" && targetPlayerId) {
      const updated = await tx.orm.public.VoteCard.where({
        gameSessionId: sessionId,
        ownerPlayerId: voterPlayerId,
        targetPlayerId,
        usedAt: null,
      }).updateAndCount({ usedAt: new Date(), usedOnSessionQuestionId: sessionQuestionId });
      if (updated === 0) {
        throw new GameError("CARD_ALREADY_USED", "That vote-card was already used", 409);
      }
    }
  });

  await broadcastVoteProgress(sessionId);
  await finalizeBatchIfComplete(sessionId);
}

async function broadcastVoteProgress(sessionId: string) {
  const votingQuestions = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId, status: "VOTING" })
    .select("id")
    .all();
  const { playerCount } = await db.orm.public.Player.where({ gameSessionId: sessionId }).aggregate((a) => ({
    playerCount: a.count(),
  }));
  const votingIds = votingQuestions.map((q) => q.id);
  const { votesSubmitted } = await db.orm.public.Vote.where((v) => v.sessionQuestionId.in(votingIds)).aggregate((a) => ({
    votesSubmitted: a.count(),
  }));
  const total = playerCount * votingQuestions.length;

  rooms.broadcast(sessionId, "vote:progress", { submitted: votesSubmitted, total });
}
