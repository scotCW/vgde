import type { FastifyInstance, FastifyReply } from "fastify";
import { z, type ZodType } from "zod";
import { GameModeSchema } from "@voting-game/shared";
import { or } from "@prisma/orm-postgres/orm-client";
import { db, textArray } from "../db.js";
import { requireAuth } from "../auth/plugin.js";
import { GameError } from "./errors.js";
import {
  createGameSession,
  hideGameFromMyList,
  cancelGameSession,
  joinGameSession,
  leaveGameSession,
  listMyGames,
  eligibleQuestions,
  setJoinLocked,
  startGameSession,
  updateGameConfig,
} from "./service.js";
import {
  CUSTOM_CARD_IMPORT_MAX,
  CUSTOM_CARD_TAGS_MAX,
  CUSTOM_CARD_TAG_LENGTH_MAX,
  CUSTOM_CARD_TEXT_MAX,
  createCustomCard,
  deleteCustomCard,
  exportMyCustomCards,
  importCustomCards,
  listMyCustomCards,
  updateCustomCard,
} from "./customCards.js";
import { submitVote } from "./voting.js";
import { submitTieBreakVote } from "./tiebreak.js";
import { revealNextQuestion } from "./reveal.js";
import { closeModeVote, openModeVote, submitModeVote } from "./modeVote.js";
import { closeTagVote, openTagVote, submitTagVote } from "./tagVote.js";
import {
  serializeResults,
  serializeSessionForPlayer,
  serializeVotingQuestionsForPlayer,
} from "./serialize.js";

const VOTE_RATE_LIMIT = { max: 60, timeWindow: "1 minute" };

const QUESTIONS_PAGE_SIZE_DEFAULT = 50;
const QUESTIONS_PAGE_SIZE_MAX = 100;

const QuestionsQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  // Comma-separated tag list, OR-matched — mirrors the tag-filter UI.
  tags: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((t) => t.trim()).filter(Boolean) : [])),
  limit: z.coerce.number().int().min(1).max(QUESTIONS_PAGE_SIZE_MAX).default(QUESTIONS_PAGE_SIZE_DEFAULT),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * Validates a request body and sends a 400 directly on failure, returning
 * null so the caller can just `return`. safeParse + an inline response keeps
 * the 400 independent of how the global error handler recognises zod
 * errors — that check once broke when two copies of zod were installed
 * (see app.ts's error handler).
 */
function parseBody<S extends ZodType>(reply: FastifyReply, schema: S, body: unknown): z.output<S> | null {
  const result = schema.safeParse(body);
  if (!result.success) {
    reply.code(400).send({ error: "INVALID_INPUT", issues: result.error.issues });
    return null;
  }
  return result.data;
}

async function loadSessionAndPlayer(joinCode: string, userId: string) {
  const session = await db.orm.public.GameSession.where({ joinCode }).first();
  if (!session) throw new GameError("SESSION_NOT_FOUND", "Session not found", 404);
  const player = await db.orm.public.Player.where({ gameSessionId: session.id, userId }).first();
  if (!player) throw new GameError("NOT_A_PLAYER", "You are not a player in this session", 403);
  return { session, player };
}

export default async function gameRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  // Every read here is scoped to "the built-in bank, plus my own custom
  // cards" — custom cards are private to their creator (see
  // eligibleQuestions), so this is the same eligibility a game this
  // user hosts would actually draw from.

  app.get("/questions/tags", async (request, reply) => {
    const rows = await eligibleQuestions(request.user!.id).select("tags").all();
    const tags = [...new Set(rows.flatMap((r) => textArray(r.tags)))].sort();
    return reply.send({ tags });
  });

  // No question text — just enough for the client to locally compute how
  // many questions survive a given set of excluded tags, using the same
  // filterQuestionsByTags used server-side, so the "not enough questions"
  // warning matches what starting the game will actually enforce.
  app.get("/questions/bank-summary", async (request, reply) => {
    const rows = await eligibleQuestions(request.user!.id).select("id", "tags").all();
    return reply.send(rows.map((r) => ({ id: r.id, tags: textArray(r.tags) })));
  });

  // Full text, for browsing the bank outside of any game session. Paginated
  // and filtered server-side — the bank is seed data today (193 rows), but
  // browsing shouldn't assume that stays small, so this never loads more
  // than one page's worth into memory or over the wire.
  app.get("/questions", async (request, reply) => {
    const query = parseBody(reply, QuestionsQuerySchema, request.query);
    if (query === null) return;
    const { search, tags, limit, offset } = query;

    // LIKE wildcards in the search box are matched literally.
    const pattern = search ? `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const matching = eligibleQuestions(request.user!.id)
      .with((q) => (pattern ? q.where((r) => r.text.ilike(pattern)) : q))
      // Any-of-these-tags match. The ORM has no array-overlap filter, so
      // each tag is a bound `$n = ANY(tags)` check, OR-ed together.
      .with((q) =>
        tags.length > 0
          ? q.where((r, { fns }) => or(...tags.map((t) => fns.raw`${t} = ANY(${r.tags})`.returns("pg/bool@1"))))
          : q,
      );

    const [rows, { total }] = await Promise.all([
      matching
        .select("id", "text", "tags")
        .orderBy((r) => r.text.asc())
        .offset(offset)
        .limit(limit)
        .all(),
      matching.aggregate((a) => ({ total: a.count() })),
    ]);
    const items = rows.map((r) => ({ ...r, tags: textArray(r.tags) }));

    return reply.send({ items, total, limit, offset });
  });

  const CustomCardBodySchema = z.object({
    text: z.string().trim().min(1).max(CUSTOM_CARD_TEXT_MAX),
    tags: z.array(z.string().trim().min(1).max(CUSTOM_CARD_TAG_LENGTH_MAX)).max(CUSTOM_CARD_TAGS_MAX).default([]),
  });

  // A user's own custom cards, private to them — never mixed into the
  // public /questions browse above or shown to anyone else.
  app.get("/questions/custom", { config: { apiToken: true } }, async (request, reply) => {
    const cards = await listMyCustomCards(request.user!.id);
    return reply.send(cards);
  });

  app.post("/questions/custom", { config: { apiToken: true } }, async (request, reply) => {
    const body = parseBody(reply, CustomCardBodySchema, request.body);
    if (body === null) return;
    const card = await createCustomCard(request.user!.id, body.text, body.tags);
    return reply.code(201).send(card);
  });

  app.patch("/questions/custom/:id", { config: { apiToken: true } }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(reply, CustomCardBodySchema, request.body);
    if (body === null) return;
    const card = await updateCustomCard(request.user!.id, id, body.text, body.tags);
    return reply.send(card);
  });

  app.delete("/questions/custom/:id", { config: { apiToken: true } }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await deleteCustomCard(request.user!.id, id);
    return reply.code(204).send();
  });

  // A portable {version, cards} snapshot — download it, hand the file to
  // someone else, they import it into their own account. No shared host
  // needed just because one person happened to write the deck.
  app.get("/questions/custom/export", { config: { apiToken: true } }, async (request, reply) => {
    const bundle = await exportMyCustomCards(request.user!.id);
    return reply.send(bundle);
  });

  const ImportBodySchema = z.object({
    cards: z
      .array(
        z.object({
          text: z.string().trim().min(1).max(CUSTOM_CARD_TEXT_MAX),
          tags: z.array(z.string().trim().max(CUSTOM_CARD_TAG_LENGTH_MAX)).max(CUSTOM_CARD_TAGS_MAX).default([]),
        }),
      )
      .min(1)
      .max(CUSTOM_CARD_IMPORT_MAX),
  });

  app.post("/questions/custom/import", { config: { apiToken: true } }, async (request, reply) => {
    const body = parseBody(reply, ImportBodySchema, request.body);
    if (body === null) return;
    const result = await importCustomCards(request.user!.id, body.cards);
    return reply.send(result);
  });

  app.post("/sessions", async (request, reply) => {
    const session = await createGameSession(request.user!.id, request.user!.displayNameDefault);
    return reply.code(201).send({ joinCode: session.joinCode, id: session.id });
  });

  // Every game the requester is a player in — lets them get back into an
  // in-progress game to check on slow players, or revisit a finished one's
  // results, without needing to remember its join code.
  app.get("/sessions/mine", async (request, reply) => {
    const games = await listMyGames(request.user!.id);
    return reply.send(games);
  });

  // Removes one game from the requester's own "My games" list — a
  // personal view preference, not a real delete (see hideGameFromMyList).
  app.delete("/sessions/:code/mine", async (request, reply) => {
    const { code } = request.params as { code: string };
    await hideGameFromMyList(code.toUpperCase(), request.user!.id);
    return reply.code(204).send();
  });

  app.post("/sessions/:code/join", async (request, reply) => {
    const { code } = request.params as { code: string };
    const body = parseBody(
      reply,
      z.object({ displayName: z.string().min(1).max(40).optional() }),
      request.body ?? {},
    );
    if (body === null) return;
    const { session, player } = await joinGameSession(
      code.toUpperCase(),
      request.user!.id,
      body.displayName ?? request.user!.displayNameDefault,
    );
    return reply.code(200).send({ sessionId: session.id, playerId: player.id });
  });

  app.post("/sessions/:code/leave", async (request, reply) => {
    const { code } = request.params as { code: string };
    await leaveGameSession(code.toUpperCase(), request.user!.id);
    return reply.code(204).send();
  });

  app.delete("/sessions/:code", async (request, reply) => {
    const { code } = request.params as { code: string };
    await cancelGameSession(code.toUpperCase(), request.user!.id);
    return reply.code(204).send();
  });

  app.get("/sessions/:code", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session, player } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    const dto = await serializeSessionForPlayer(session.id, player.id);
    return reply.send(dto);
  });

  app.patch("/sessions/:code/config", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    const config = await updateGameConfig(session.id, request.user!.id, request.body);
    return reply.send(config);
  });

  app.post("/sessions/:code/join-lock", async (request, reply) => {
    const { code } = request.params as { code: string };
    const body = parseBody(reply, z.object({ locked: z.boolean() }), request.body);
    if (body === null) return;
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await setJoinLocked(session.id, request.user!.id, body.locked);
    return reply.code(204).send();
  });

  app.post("/sessions/:code/mode-vote/open", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await openModeVote(session.id, request.user!.id);
    return reply.code(204).send();
  });

  app.post("/sessions/:code/mode-vote/close", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await closeModeVote(session.id, request.user!.id);
    return reply.code(204).send();
  });

  app.post(
    "/sessions/:code/mode-vote",
    { config: { rateLimit: VOTE_RATE_LIMIT } },
    async (request, reply) => {
      const { code } = request.params as { code: string };
      const body = parseBody(reply, z.object({ mode: GameModeSchema.nullable() }), request.body);
      if (body === null) return;
      const { session, player } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
      await submitModeVote(session.id, player.id, body.mode);
      return reply.code(204).send();
    },
  );

  app.post("/sessions/:code/tag-vote/open", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await openTagVote(session.id, request.user!.id);
    return reply.code(204).send();
  });

  app.post("/sessions/:code/tag-vote/close", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await closeTagVote(session.id, request.user!.id);
    return reply.code(204).send();
  });

  app.post(
    "/sessions/:code/tag-vote",
    { config: { rateLimit: VOTE_RATE_LIMIT } },
    async (request, reply) => {
      const { code } = request.params as { code: string };
      const body = parseBody(reply, z.object({ excludedTags: z.array(z.string().trim().min(1).max(30)).max(50) }), request.body);
      if (body === null) return;
      const { session, player } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
      await submitTagVote(session.id, player.id, body.excludedTags);
      return reply.code(204).send();
    },
  );

  app.post("/sessions/:code/start", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await startGameSession(session.id, request.user!.id);
    return reply.code(204).send();
  });

  app.get("/sessions/:code/questions", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session, player } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    const questions = await serializeVotingQuestionsForPlayer(session.id, player.id);
    return reply.send(questions);
  });

  app.post(
    "/sessions/:code/votes",
    { config: { rateLimit: VOTE_RATE_LIMIT } },
    async (request, reply) => {
      const { code } = request.params as { code: string };
      const body = parseBody(
        reply,
        z.object({ sessionQuestionId: z.string().uuid(), targetPlayerId: z.string().uuid().nullable() }),
        request.body,
      );
      if (body === null) return;
      const { session, player } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
      await submitVote(session.id, body.sessionQuestionId, player.id, body.targetPlayerId);
      return reply.code(204).send();
    },
  );

  app.post(
    "/sessions/:code/tiebreak/:roundId/vote",
    { config: { rateLimit: VOTE_RATE_LIMIT } },
    async (request, reply) => {
      const { code, roundId } = request.params as { code: string; roundId: string };
      const body = parseBody(reply, z.object({ targetPlayerId: z.string().uuid().nullable() }), request.body);
      if (body === null) return;
      const { session, player } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
      await submitTieBreakVote(session.id, roundId, player.id, body.targetPlayerId);
      return reply.code(204).send();
    },
  );

  app.post("/sessions/:code/reveal/next", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    await revealNextQuestion(session.id, request.user!.id);
    return reply.code(204).send();
  });

  app.get("/sessions/:code/results", async (request, reply) => {
    const { code } = request.params as { code: string };
    const { session } = await loadSessionAndPlayer(code.toUpperCase(), request.user!.id);
    const results = await serializeResults(session.id);
    return reply.send(results);
  });
}
