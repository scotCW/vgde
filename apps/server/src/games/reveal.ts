import { randomUUID } from "node:crypto";
import {
  GameConfigSchema,
  checkFirstToNCardsEnd,
  drawQuestions,
  filterQuestionsByTags,
  resolveTie,
  tallyVotes,
  type CastVote,
} from "@voting-game/shared";
import { db } from "../db.js";
import { GameError } from "./errors.js";
import { rooms } from "./rooms.js";
import { eligibleQuestions, withTags } from "./service.js";

/**
 * Called after every vote is recorded. If every currently-open question in
 * this session has a vote from every player, tallies each one — this is
 * what makes voting "all at once, at your own pace" instead of round-based:
 * nothing happens until the whole batch is in.
 *
 * Two final votes landing together can both get here and both see a
 * complete batch. That's fine: every step below is a conditional state
 * change (VOTING -> TIE_BREAK/TALLIED, TALLIED -> REVEALED, LOBBY/VOTING ->
 * COMPLETED, a new batch's orderIndex slots) that only one request can
 * win; the loser's attempt changes nothing and awards nothing.
 */
export async function finalizeBatchIfComplete(sessionId: string) {
  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) return;

  const votingQuestions = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId, status: "VOTING" }).all();
  if (votingQuestions.length === 0) return;

  const playerCount = session.players.length;
  for (const q of votingQuestions) {
    const { voteCount } = await db.orm.public.Vote.where({ sessionQuestionId: q.id }).aggregate((a) => ({
      voteCount: a.count(),
    }));
    if (voteCount < playerCount) return; // batch still in progress
  }

  const config = GameConfigSchema.parse(session.config);
  for (const q of votingQuestions) {
    await finalizeQuestion(q.id, sessionId, config);
  }

  await maybeAdvanceBatch(sessionId);
}

/**
 * Tallies one question's votes and either resolves a winner or kicks off a
 * tie-break runoff. Shared by the main-vote path above and the tie-break
 * vote path (tiebreak.ts) once a runoff's votes are all in.
 */
export async function finalizeQuestion(
  sessionQuestionId: string,
  sessionId: string,
  config: ReturnType<typeof GameConfigSchema.parse>,
) {
  const votes = await db.orm.public.Vote.where({ sessionQuestionId }).all();
  const castVotes: CastVote[] = votes.map((v) => ({
    voterPlayerId: v.voterPlayerId,
    targetPlayerId: v.targetPlayerId,
    isAutoAbstain: v.isAutoAbstain,
  }));
  const { topPlayerIds } = tallyVotes(castVotes);
  const outcome = resolveTie(topPlayerIds, config.tieBreak);

  if (outcome.needsRunoff) {
    const question = await db.orm.public.SessionQuestion.firstOrThrow({ id: sessionQuestionId });
    const tieBreakRoundId = randomUUID();
    const claimed = await db.transaction(async (tx) => {
      const n = await tx.orm.public.SessionQuestion.where({ id: sessionQuestionId, status: "VOTING" }).updateAndCount({
        status: "TIE_BREAK",
      });
      if (n === 0) return false; // a concurrent request already finalized it
      await tx.orm.public.TieBreakRound.create({
        id: tieBreakRoundId,
        sessionQuestionId,
        roundIndex: 0,
        candidatePlayerIds: outcome.candidates,
      });
      return true;
    });
    if (!claimed) return;
    rooms.broadcast(sessionId, "tiebreak:started", {
      sessionQuestionId,
      tieBreakRoundId,
      text: question.text,
      candidatePlayerIds: outcome.candidates,
    });
    return;
  }

  await applyResolvedQuestion(sessionQuestionId, sessionId, config, outcome.winnerPlayerId, "VOTING");
}

/**
 * Records a question's winner. The card itself is awarded when the result
 * becomes visible: straight away for ALL_AT_ONCE, but only on the host's
 * reveal for ONE_AT_A_TIME_SYNCED — otherwise players could read unrevealed
 * winners off the standings.
 */
export async function applyResolvedQuestion(
  sessionQuestionId: string,
  sessionId: string,
  config: ReturnType<typeof GameConfigSchema.parse>,
  winnerPlayerId: string | null,
  fromStatus: "VOTING" | "TIE_BREAK",
) {
  const revealNow = config.revealMode === "ALL_AT_ONCE";

  const claimed = await db.transaction(async (tx) => {
    const n = await tx.orm.public.SessionQuestion.where({ id: sessionQuestionId, status: fromStatus }).updateAndCount({
      winnerPlayerId,
      status: revealNow ? "REVEALED" : "TALLIED",
      revealedAt: revealNow ? new Date() : null,
    });
    if (n === 0) return false; // a concurrent request already resolved it
    if (revealNow && winnerPlayerId) await awardCard(tx, winnerPlayerId);
    return true;
  });

  if (claimed && revealNow) {
    await broadcastReveal(sessionQuestionId, sessionId);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function awardCard(tx: Tx, playerId: string) {
  // Incremented in SQL, not read-modify-write, so awards to the same
  // player from different questions can't overwrite each other.
  await tx.orm.public.Player.where({ id: playerId }).updateFirst((p, { fns }) => ({
    cardsWon: fns.raw`${p.cardsWon} + 1`.returns("pg/int4@1"),
  }));
}

async function broadcastReveal(sessionQuestionId: string, sessionId: string) {
  const sq = await db.orm.public.SessionQuestion.include("votes").first({ id: sessionQuestionId });
  if (!sq) return;

  const castVotes: CastVote[] = sq.votes.map((v) => ({
    voterPlayerId: v.voterPlayerId,
    targetPlayerId: v.targetPlayerId,
    isAutoAbstain: v.isAutoAbstain,
  }));
  const { counts } = tallyVotes(castVotes);

  rooms.broadcast(sessionId, "question:revealed", {
    sessionQuestionId,
    text: sq.text,
    orderIndex: sq.orderIndex,
    tally: Object.fromEntries(counts),
    winnerPlayerId: sq.winnerPlayerId,
  });
}

/** Host-triggered reveal for ONE_AT_A_TIME_SYNCED: shows the next tallied question to everyone at once. */
export async function revealNextQuestion(sessionId: string, requesterUserId: string) {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== requesterUserId) {
    throw new GameError("NOT_HOST", "Only the host can reveal the next question", 403);
  }

  const next = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId, status: "TALLIED" })
    .orderBy((q) => q.orderIndex.asc())
    .first();
  if (!next) throw new GameError("NOTHING_TO_REVEAL", "Nothing is waiting to be revealed", 409);

  const claimed = await db.transaction(async (tx) => {
    const n = await tx.orm.public.SessionQuestion.where({ id: next.id, status: "TALLIED" }).updateAndCount({
      status: "REVEALED",
      revealedAt: new Date(),
    });
    if (n === 0) return false; // a concurrent click already revealed it
    if (next.winnerPlayerId) await awardCard(tx, next.winnerPlayerId);
    return true;
  });
  if (!claimed) return;
  await broadcastReveal(next.id, sessionId);
  await maybeAdvanceBatch(sessionId);
}

/**
 * Once a batch has nothing left in VOTING or TIE_BREAK (and, for the synced
 * reveal mode, nothing left TALLIED-but-unrevealed either), decides what
 * happens next: draw another batch (FIRST_TO_N_CARDS, if no one's won yet),
 * or end the game.
 */
export async function maybeAdvanceBatch(sessionId: string) {
  const { pending } = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId })
    .where((q) => q.status.in(["VOTING", "TIE_BREAK"]))
    .aggregate((a) => ({ pending: a.count() }));
  if (pending > 0) return;

  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) return;
  const config = GameConfigSchema.parse(session.config);

  if (config.revealMode === "ONE_AT_A_TIME_SYNCED") {
    const { stillTallied } = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId, status: "TALLIED" })
      .aggregate((a) => ({ stillTallied: a.count() }));
    if (stillTallied > 0) {
      rooms.broadcast(sessionId, "batch:ready_to_reveal", {});
      return; // waiting on the host to click through reveals
    }
  }

  if (config.mode !== "FIRST_TO_N_CARDS") {
    await completeGame(sessionId, session.players);
    return;
  }

  const status = checkFirstToNCardsEnd(session.players, config.targetCards ?? 6);
  if (status.over) {
    await completeGame(sessionId, session.players, status.leaders);
    return;
  }

  const drawnSoFar = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId })
    .select("questionId", "orderIndex")
    .all();
  const usedQuestionIds = drawnSoFar.map((q) => q.questionId).filter((id): id is string => id !== null);

  // hostUserId only ever goes null on a COMPLETED session (account
  // deletion is blocked while hosting a non-completed one) — a batch is
  // only ever advanced mid-game, so it's still a real user here.
  const remainingBank = filterQuestionsByTags(
    withTags(await eligibleQuestions(session.hostUserId).where((q) => q.id.notIn(usedQuestionIds)).all()),
    config.excludedTags,
  );
  const batchSize = Math.min(config.batchSize ?? 5, remainingBank.length);

  if (batchSize === 0) {
    // Question bank exhausted before anyone hit the target — end the game
    // with whoever has the most cards rather than stalling forever.
    const max = Math.max(...session.players.map((p) => p.cardsWon));
    const leaders = session.players.filter((p) => p.cardsWon === max).map((p) => p.id);
    await completeGame(sessionId, session.players, leaders);
    return;
  }

  const drawn = drawQuestions(
    remainingBank.map((q) => ({ id: q.id, text: q.text })),
    batchSize,
  );
  // From the highest index, not the count of question references: deleting
  // a drawn custom card nulls its questionId but its SessionQuestion stays,
  // and a count-based start then collides with an existing orderIndex.
  const startIndex = Math.max(-1, ...drawnSoFar.map((q) => q.orderIndex)) + 1;
  // Concurrent advances compute the same slots, and (gameSessionId,
  // orderIndex) is unique, so the loser's rows are all skipped.
  const created = await db.orm.public.SessionQuestion.createAndCount(
    drawn.map((q, i) => ({
      id: randomUUID(),
      gameSessionId: sessionId,
      questionId: q.id,
      text: q.text,
      orderIndex: startIndex + i,
      status: "VOTING" as const,
    })),
    { onConflict: "skip" },
  );
  if (created === 0) return;
  rooms.broadcast(sessionId, "batch:started", { questionCount: created });
}

async function completeGame(
  sessionId: string,
  players: { id: string; displayName: string; cardsWon: number }[],
  leaders: string[] = [],
) {
  const n = await db.orm.public.GameSession.where({ id: sessionId, status: "VOTING" }).updateAndCount({
    status: "COMPLETED",
    completedAt: new Date(),
  });
  if (n === 0) return; // a concurrent request already completed it
  const finalLeaders =
    leaders.length > 0
      ? leaders
      : (() => {
          const max = Math.max(...players.map((p) => p.cardsWon));
          return players.filter((p) => p.cardsWon === max).map((p) => p.id);
        })();

  rooms.broadcast(sessionId, "game:completed", {
    standings: players
      .map((p) => ({ playerId: p.id, displayName: p.displayName, cardsWon: p.cardsWon }))
      .sort((a, b) => b.cardsWon - a.cardsWon),
    winnerPlayerIds: finalLeaders,
  });
}
