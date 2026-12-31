import { GameConfigSchema } from "@voting-game/shared";
import { db, textArray } from "../db.js";
import { tagVoteCandidates } from "./tagVote.js";
import { hasAvailableTargets, remainingTargets } from "@voting-game/shared";

/**
 * Everything sent to a client is shaped here. This is the anonymity
 * boundary: a Vote's targetPlayerId is never serialized except as part of
 * an aggregate tally (counts per target, no voter identity) after a
 * question is finalized.
 */
export async function serializeSessionForPlayer(sessionId: string, requestingPlayerId: string) {
  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) return null;
  const config = GameConfigSchema.parse(session.config);
  const hideCardsWon = config.hideStandings && session.status !== "COMPLETED";

  let myModeVoteStatus: { voted: boolean; mode: string | null } | null = null;
  if (session.modeVoteOpen) {
    const vote = await db.orm.public.ModeVote.where({ gameSessionId: sessionId, voterPlayerId: requestingPlayerId }).first();
    // vote.mode null means "voted to abstain" — distinct from vote === null,
    // which means this player hasn't submitted anything yet.
    myModeVoteStatus = vote ? { voted: true, mode: vote.mode } : { voted: false, mode: null };
  }

  let myTagVoteStatus: { voted: boolean; excludedTags: string[] } | null = null;
  // The same list submitTagVote validates against, so what players are
  // shown is exactly what they can pick.
  const tagVoteCandidatesList = session.tagVoteOpen ? await tagVoteCandidates(session.hostUserId) : null;
  if (session.tagVoteOpen) {
    const vote = await db.orm.public.TagVote.where({ gameSessionId: sessionId, voterPlayerId: requestingPlayerId }).first();
    myTagVoteStatus = vote
      ? { voted: true, excludedTags: textArray(vote.excludedTags) }
      : { voted: false, excludedTags: [] };
  }

  // Every unresolved runoff, not just the latest tiebreak:started event:
  // a batch is tallied all at once, so several runoffs can open in the same
  // instant, and a reloaded page never saw those events anyway. Only this
  // player's own voted/not-voted state is included, never who they chose.
  const openTieBreaks =
    session.status === "VOTING"
      ? (
          await db.orm.public.TieBreakRound.where({ resolved: false })
            .where((r) => r.sessionQuestion.some((q) => q.gameSessionId.eq(sessionId)))
            .include("sessionQuestion")
            .include("votes", (v) => v.where({ voterPlayerId: requestingPlayerId }))
            .all()
        )
          .sort((a, b) => a.sessionQuestion.orderIndex - b.sessionQuestion.orderIndex)
          .map((r) => ({
            sessionQuestionId: r.sessionQuestionId,
            tieBreakRoundId: r.id,
            text: r.sessionQuestion.text,
            candidatePlayerIds: textArray(r.candidatePlayerIds),
            voted: r.votes.length > 0,
          }))
      : [];

  // Tallied-but-unrevealed questions (ONE_AT_A_TIME_SYNCED): the host's
  // "Reveal next" only has something to act on while this is above zero.
  const { awaitingReveal } = await db.orm.public.SessionQuestion.where({
    gameSessionId: sessionId,
    status: "TALLIED",
  }).aggregate((a) => ({ awaitingReveal: a.count() }));

  return {
    id: session.id,
    joinCode: session.joinCode,
    status: session.status,
    hostUserId: session.hostUserId,
    config,
    modeVoteOpen: session.modeVoteOpen,
    tagVoteOpen: session.tagVoteOpen,
    joinLocked: session.joinLocked,
    // null when no vote is currently open.
    myModeVoteStatus,
    myTagVoteStatus,
    openTieBreaks,
    awaitingReveal,
    tagVoteCandidates: tagVoteCandidatesList,
    players: session.players.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      isConfigurator: p.isConfigurator,
      // hideStandings is enforced here, not just in the UI: the response is
      // readable in devtools.
      cardsWon: hideCardsWon ? null : p.cardsWon,
      isMe: p.id === requestingPlayerId,
    })),
  };
}

export async function serializeVotingQuestionsForPlayer(sessionId: string, playerId: string) {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session) return [];
  const config = GameConfigSchema.parse(session.config);

  const questions = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId, status: "VOTING" })
    .include("votes", (v) => v.where({ voterPlayerId: playerId }))
    .orderBy((q) => q.orderIndex.asc())
    .all();

  let deck: { ownerPlayerId: string; targetPlayerId: string; usedAt: Date | null }[] | null = null;
  if (config.mode === "DECK_UNIQUE") {
    deck = await db.orm.public.VoteCard.where({ gameSessionId: sessionId }).all();
  }

  return questions.map((q) => {
    const myVote = q.votes[0] ?? null;
    return {
      sessionQuestionId: q.id,
      text: q.text,
      orderIndex: q.orderIndex,
      myVote: myVote ? { targetPlayerId: myVote.targetPlayerId, isAutoAbstain: myVote.isAutoAbstain } : null,
      availableTargetPlayerIds: deck ? remainingTargets(deck, playerId) : null,
      hasAvailableTargets: deck ? hasAvailableTargets(deck, playerId) : null,
    };
  });
}

export async function serializeResults(sessionId: string) {
  const revealed = await db.orm.public.SessionQuestion.where({ gameSessionId: sessionId, status: "REVEALED" })
    .include("votes")
    .orderBy((q) => q.orderIndex.asc())
    .all();

  return revealed.map((q) => {
    const counts = new Map<string, number>();
    for (const v of q.votes) {
      if (v.targetPlayerId) counts.set(v.targetPlayerId, (counts.get(v.targetPlayerId) ?? 0) + 1);
    }
    return {
      sessionQuestionId: q.id,
      text: q.text,
      orderIndex: q.orderIndex,
      tally: Object.fromEntries(counts),
      winnerPlayerId: q.winnerPlayerId,
      revealedAt: q.revealedAt,
    };
  });
}
