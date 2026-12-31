import { randomUUID } from "node:crypto";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_CLASSIC_CONFIG,
  GameConfigSchema,
  MIN_PLAYERS,
  generateDeck,
  generateJoinCode,
  drawQuestions,
  filterQuestionsByTags,
  questionCountForMode,
  reconcileConfigForMode,
  type GameConfig,
} from "@voting-game/shared";
import { or } from "@prisma/orm-postgres/orm-client";
import { db, textArray } from "../db.js";
import { GameError } from "./errors.js";
import { rooms } from "./rooms.js";
import { checkModeVoteProgress } from "./modeVote.js";
import { checkTagVoteProgress } from "./tagVote.js";

/**
 * A question is eligible for a game hosted by `hostUserId` if it's a
 * built-in bank question (createdByUserId null) or a custom card that
 * particular host created — custom cards are private to their creator,
 * never mixed into anyone else's game or the public bank browse.
 */
export function eligibleQuestions(hostUserId: string | null) {
  return db.orm.public.QuestionBank.where((q) =>
    hostUserId === null
      ? q.createdByUserId.isNull()
      : or(q.createdByUserId.isNull(), q.createdByUserId.eq(hostUserId)),
  );
}

/**
 * Bank rows as the shared game engine expects them. text[] columns are
 * typed nullable (see textArray), so normalise tags once here.
 */
export function withTags<Q extends { tags: readonly (string | null)[] | null }>(rows: readonly Q[]) {
  return rows.map((q) => ({ ...q, tags: textArray(q.tags) }));
}

const MY_GAMES_LIMIT = 50;

/**
 * Every game a user is (or was) a player in, most recently created first —
 * lets someone get back into a game without needing to remember its join
 * code, whether it's still going (to check on slow players) or long since
 * finished (to see the results again).
 */
export async function listMyGames(userId: string) {
  const players = await db.orm.public.Player.where({ userId, hiddenFromMyGames: false })
    .include("gameSession", (g) => g.include("players", (p) => p.count()))
    .orderBy((p) => p.gameSession.createdAt.desc())
    .limit(MY_GAMES_LIMIT)
    .all();
  // gameSession is a required relation, so it's never actually null; the
  // type allows it only because the include has a refinement callback.
  return players.flatMap(({ gameSession: g }) =>
    g
      ? [
          {
            joinCode: g.joinCode,
            status: g.status,
            isHost: g.hostUserId === userId,
            playerCount: g.players,
            createdAt: g.createdAt,
          },
        ]
      : [],
  );
}

/**
 * Removes one game from this user's own "My games" list. Purely a view
 * preference on their Player row — the game itself, and every other
 * player's access to it, are untouched, nobody gets kicked. The one
 * exception: if the *host* does this on a game still in LOBBY, the other
 * players (if any are actually there) get a heads-up over the socket that
 * the host has removed it on their side — useful context, since the host
 * disappearing on an unstarted lobby usually means it isn't going anywhere.
 */
export async function hideGameFromMyList(joinCode: string, userId: string) {
  const session = await db.orm.public.GameSession.where({ joinCode }).first();
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  const player = await db.orm.public.Player.where({ gameSessionId: session.id, userId }).first();
  if (!player) throw new GameError("NOT_A_PLAYER", "You are not a player in this session", 403);

  await db.orm.public.Player.where({ id: player.id }).updateFirst({ hiddenFromMyGames: true });

  if (session.hostUserId === userId && session.status === "LOBBY") {
    const { othersCount } = await db.orm.public.Player.where({ gameSessionId: session.id })
      .where((p) => p.id.neq(player.id))
      .aggregate((a) => ({ othersCount: a.count() }));
    if (othersCount > 0) {
      rooms.broadcast(session.id, "host:removed_game", {});
    }
  }
}

/**
 * A player leaves a game that hasn't started. Before the start nothing
 * about them is history yet (no votes, no cards), so the Player row just
 * goes. Without this, one abandoned lobby blocked account deletion forever.
 * The host can't leave their own lobby; they cancel it instead.
 */
export async function leaveGameSession(joinCode: string, userId: string) {
  const session = await db.orm.public.GameSession.where({ joinCode }).first();
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId === userId) {
    throw new GameError("HOST_CANNOT_LEAVE", "The host can't leave; cancel the game instead", 409);
  }
  const player = await db.orm.public.Player.where({ gameSessionId: session.id, userId }).first();
  if (!player) throw new GameError("NOT_A_PLAYER", "You are not a player in this session", 403);

  const left = await db.transaction(async (tx) => {
    // Conditional on the game still being in its lobby, so a leave racing
    // the host's start can't pull a player out of a running game.
    const n = await tx.orm.public.Player.where({ id: player.id })
      .where((p) => p.gameSession.some((g) => g.status.eq("LOBBY")))
      .deleteAndCount();
    if (n === 0) return false;
    await tx.orm.public.ModeVote.where({ gameSessionId: session.id, voterPlayerId: player.id }).deleteAll();
    await tx.orm.public.TagVote.where({ gameSessionId: session.id, voterPlayerId: player.id }).deleteAll();
    return true;
  });
  if (!left) throw new GameError("SESSION_ALREADY_STARTED", "You can only leave before the game starts", 409);

  rooms.broadcast(session.id, "player:left", { playerId: player.id });
  if (session.modeVoteOpen) await checkModeVoteProgress(session.id);
  if (session.tagVoteOpen) await checkTagVoteProgress(session.id);
}

/** Host-only: deletes a game that never started. Nothing in it is history yet. */
export async function cancelGameSession(joinCode: string, userId: string) {
  const session = await db.orm.public.GameSession.where({ joinCode }).first();
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== userId) {
    throw new GameError("NOT_HOST", "Only the host can cancel the game", 403);
  }
  const n = await db.orm.public.GameSession.where({ id: session.id, status: "LOBBY" }).deleteAndCount();
  if (n === 0) throw new GameError("SESSION_ALREADY_STARTED", "Only a game that hasn't started can be cancelled", 409);
  rooms.broadcast(session.id, "game:cancelled", {});
}

export async function createGameSession(hostUserId: string, hostDisplayName: string) {
  let joinCode = generateJoinCode();
  // Extremely unlikely to collide, but retry a few times just in case.
  for (let attempt = 0; attempt < 5; attempt++) {
    const clash = await db.orm.public.GameSession.where({ joinCode }).first();
    if (!clash) break;
    joinCode = generateJoinCode();
  }

  return db.transaction(async (tx) => {
    const session = await tx.orm.public.GameSession.create({
      id: randomUUID(),
      joinCode,
      hostUserId,
      config: DEFAULT_CLASSIC_CONFIG,
    });
    await tx.orm.public.Player.create({
      id: randomUUID(),
      gameSessionId: session.id,
      userId: hostUserId,
      displayName: hostDisplayName,
      isConfigurator: true,
    });
    return session;
  });
}

export async function joinGameSession(joinCode: string, userId: string, displayName: string) {
  const session = await db.orm.public.GameSession.where({ joinCode }).first();
  if (!session) throw new GameError("SESSION_NOT_FOUND", "No session with that join code", 404);
  if (session.status !== "LOBBY") {
    throw new GameError("SESSION_ALREADY_STARTED", "This game has already started", 409);
  }

  const existing = await db.orm.public.Player.where({ gameSessionId: session.id, userId }).first();
  if (existing) return { session, player: existing };

  if (session.joinLocked) {
    throw new GameError("JOINING_LOCKED", "The host has locked this game to new players", 403);
  }

  const player = await db.orm.public.Player.create({
    id: randomUUID(),
    gameSessionId: session.id,
    userId,
    displayName,
  });

  rooms.broadcast(session.id, "player:joined", {
    playerId: player.id,
    displayName: player.displayName,
  });

  return { session, player };
}

/**
 * Host-only lobby toggle. Locking never affects players already in —
 * config edits, mode/tag votes, and starting the game all keep working
 * exactly as before; it only blocks brand-new joins from this point on.
 */
export async function setJoinLocked(sessionId: string, requesterUserId: string, locked: boolean) {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== requesterUserId) {
    throw new GameError("NOT_HOST", "Only the host can lock or unlock joining", 403);
  }
  if (session.status !== "LOBBY") {
    throw new GameError("SESSION_ALREADY_STARTED", "Game already started", 409);
  }

  await db.orm.public.GameSession.where({ id: sessionId }).updateFirst({ joinLocked: locked });
  rooms.broadcast(sessionId, "lobby:join_lock_changed", { locked });
}

export async function updateGameConfig(
  sessionId: string,
  requesterUserId: string,
  partialConfig: unknown,
): Promise<GameConfig> {
  const session = await db.orm.public.GameSession.first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== requesterUserId) {
    throw new GameError("NOT_HOST", "Only the host can change the configuration", 403);
  }
  if (session.status !== "LOBBY") {
    throw new GameError("SESSION_ALREADY_STARTED", "Configuration is locked once the game starts", 409);
  }
  if (session.modeVoteOpen || session.tagVoteOpen) {
    throw new GameError(
      "VOTE_IN_PROGRESS",
      "Settings are locked until the lobby vote resolves",
      409,
    );
  }

  const merged = reconcileConfigForMode({
    ...(session.config as GameConfig),
    ...(partialConfig as Partial<GameConfig>),
  });
  const parsed = GameConfigSchema.safeParse(merged);
  if (!parsed.success) {
    throw new GameError("INVALID_CONFIG", parsed.error.issues.map((i) => i.message).join("; "));
  }

  await db.orm.public.GameSession.where({ id: sessionId }).updateFirst({ config: parsed.data });
  rooms.broadcast(sessionId, "config:updated", parsed.data);
  return parsed.data;
}

export async function startGameSession(sessionId: string, requesterUserId: string) {
  const session = await db.orm.public.GameSession.include("players").first({ id: sessionId });
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  if (session.hostUserId !== requesterUserId) {
    throw new GameError("NOT_HOST", "Only the host can start the game", 403);
  }
  if (session.status !== "LOBBY") {
    throw new GameError("SESSION_ALREADY_STARTED", "Game already started", 409);
  }
  if (session.modeVoteOpen || session.tagVoteOpen) {
    throw new GameError("VOTE_IN_PROGRESS", "Resolve the lobby vote before starting", 409);
  }
  if (session.players.length < MIN_PLAYERS) {
    throw new GameError(
      "NOT_ENOUGH_PLAYERS",
      `Need at least ${MIN_PLAYERS} players to start`,
    );
  }

  const config = GameConfigSchema.parse(session.config);
  const playerIds = session.players.map((p) => p.id);

  const bankQuestions = filterQuestionsByTags(
    withTags(await eligibleQuestions(requesterUserId).all()),
    config.excludedTags,
  );
  const eligibleCount = bankQuestions.length;
  if (eligibleCount === 0) {
    // FIRST_TO_N_CARDS clamps its batch size down to whatever's eligible
    // (see below) rather than refusing to start on a small bank — but
    // clamping down to zero would start a game with no questions to vote
    // on at all, so that one case still needs an explicit refusal.
    throw new GameError("NOT_ENOUGH_QUESTIONS", "No questions match the current filters");
  }
  const batchCount =
    config.mode === "FIRST_TO_N_CARDS"
      ? Math.min(config.batchSize ?? DEFAULT_BATCH_SIZE, eligibleCount)
      : questionCountForMode(config, playerIds.length);
  if (batchCount === null) {
    throw new GameError("INVALID_CONFIG", "Could not determine question count");
  }
  if (batchCount > eligibleCount) {
    throw new GameError(
      "NOT_ENOUGH_QUESTIONS",
      `${eligibleCount} questions match the current filters but ${batchCount} are needed`,
    );
  }

  const drawn = drawQuestions(
    bankQuestions.map((q) => ({ id: q.id, text: q.text })),
    batchCount,
  );

  await db.transaction(async (tx) => {
    await tx.orm.public.SessionQuestion.createAndCount(
      drawn.map((q, i) => ({
        id: randomUUID(),
        gameSessionId: sessionId,
        questionId: q.id,
        text: q.text,
        orderIndex: i,
        status: "VOTING" as const,
      })),
    );

    if (config.mode === "DECK_UNIQUE") {
      const deck = generateDeck(playerIds);
      await tx.orm.public.VoteCard.createAndCount(
        deck.map((c) => ({
          id: randomUUID(),
          gameSessionId: sessionId,
          ownerPlayerId: c.ownerPlayerId,
          targetPlayerId: c.targetPlayerId,
        })),
      );
    }

    await tx.orm.public.GameSession.where({ id: sessionId }).updateFirst({ status: "VOTING", startedAt: new Date() });
  });

  rooms.broadcast(sessionId, "game:started", { questionCount: drawn.length });
}
