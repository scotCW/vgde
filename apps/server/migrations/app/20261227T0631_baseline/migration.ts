#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/11cdd4ddf01332d941901cebd6088fca1fe9a59442078205e4ebbfff52649bf7/contract';
import endContract from '../../snapshots/11cdd4ddf01332d941901cebd6088fca1fe9a59442078205e4ebbfff52649bf7/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'GameStatus',
        members: ['LOBBY', 'VOTING', 'COMPLETED'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'SessionQuestionStatus',
        members: ['PENDING', 'VOTING', 'TIE_BREAK', 'TALLIED', 'REVEALED'],
      }),
      this.createTable({
        schema: 'public',
        table: 'auth_sessions',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'game_sessions',
        columns: [
          col('completedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('config', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('hostUserId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('joinCode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('joinLocked', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('modeVoteOpen', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('startedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('status', '"GameStatus"', {
            notNull: true,
            default: lit('LOBBY'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'GameStatus' } },
          }),
          col('tagVoteOpen', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'mode_votes',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('gameSessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('mode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('voterPlayerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oidc_identities',
        columns: [
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('issuer', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('linkedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('subject', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'players',
        columns: [
          col('cardsWon', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('displayName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('gameSessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('hiddenFromMyGames', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isConfigurator', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('joinedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'question_bank',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('createdByUserId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('tags', 'text[]', { codecRef: { codecId: 'pg/text@1', many: true } }),
          col('text', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'session_questions',
        columns: [
          col('gameSessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderIndex', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('revealedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('status', '"SessionQuestionStatus"', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'SessionQuestionStatus' } },
          }),
          col('text', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('winnerPlayerId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'tag_votes',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('excludedTags', 'text[]', { codecRef: { codecId: 'pg/text@1', many: true } }),
          col('gameSessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('voterPlayerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'tie_break_rounds',
        columns: [
          col('candidatePlayerIds', 'text[]', { codecRef: { codecId: 'pg/text@1', many: true } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('resolved', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('roundIndex', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('sessionQuestionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('winnerPlayerId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'tie_break_votes',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetPlayerId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('tieBreakRoundId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('voterPlayerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'users',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('displayNameDefault', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('email', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('passwordHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'vote_cards',
        columns: [
          col('gameSessionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('ownerPlayerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetPlayerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('usedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('usedOnSessionQuestionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'votes',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isAutoAbstain', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('sessionQuestionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetPlayerId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('voterPlayerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'game_sessions',
        index: 'game_sessions_joinCode_key',
        columns: ['joinCode'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'mode_votes',
        index: 'mode_votes_gameSessionId_voterPlayerId_key',
        columns: ['gameSessionId', 'voterPlayerId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'oidc_identities',
        index: 'oidc_identities_issuer_subject_key',
        columns: ['issuer', 'subject'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'players',
        index: 'players_gameSessionId_userId_key',
        columns: ['gameSessionId', 'userId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'session_questions',
        index: 'session_questions_gameSessionId_orderIndex_key',
        columns: ['gameSessionId', 'orderIndex'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'tag_votes',
        index: 'tag_votes_gameSessionId_voterPlayerId_key',
        columns: ['gameSessionId', 'voterPlayerId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'tie_break_rounds',
        index: 'tie_break_rounds_sessionQuestionId_roundIndex_key',
        columns: ['sessionQuestionId', 'roundIndex'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'tie_break_votes',
        index: 'tie_break_votes_tieBreakRoundId_voterPlayerId_key',
        columns: ['tieBreakRoundId', 'voterPlayerId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'users',
        index: 'users_email_key',
        columns: ['email'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'vote_cards',
        index: 'vote_cards_gameSessionId_ownerPlayerId_targetPlayerId_key',
        columns: ['gameSessionId', 'ownerPlayerId', 'targetPlayerId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'votes',
        index: 'votes_sessionQuestionId_voterPlayerId_key',
        columns: ['sessionQuestionId', 'voterPlayerId'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'auth_sessions',
        foreignKey: {
          name: 'auth_sessions_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'game_sessions',
        foreignKey: {
          name: 'game_sessions_hostUserId_fkey',
          columns: ['hostUserId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'mode_votes',
        foreignKey: {
          name: 'mode_votes_gameSessionId_fkey',
          columns: ['gameSessionId'],
          references: { schema: 'public', table: 'game_sessions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'oidc_identities',
        foreignKey: {
          name: 'oidc_identities_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'players',
        foreignKey: {
          name: 'players_gameSessionId_fkey',
          columns: ['gameSessionId'],
          references: { schema: 'public', table: 'game_sessions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'players',
        foreignKey: {
          name: 'players_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'question_bank',
        foreignKey: {
          name: 'question_bank_createdByUserId_fkey',
          columns: ['createdByUserId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'session_questions',
        foreignKey: {
          name: 'session_questions_gameSessionId_fkey',
          columns: ['gameSessionId'],
          references: { schema: 'public', table: 'game_sessions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'session_questions',
        foreignKey: {
          name: 'session_questions_questionId_fkey',
          columns: ['questionId'],
          references: { schema: 'public', table: 'question_bank', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'tag_votes',
        foreignKey: {
          name: 'tag_votes_gameSessionId_fkey',
          columns: ['gameSessionId'],
          references: { schema: 'public', table: 'game_sessions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'tie_break_rounds',
        foreignKey: {
          name: 'tie_break_rounds_sessionQuestionId_fkey',
          columns: ['sessionQuestionId'],
          references: { schema: 'public', table: 'session_questions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'tie_break_votes',
        foreignKey: {
          name: 'tie_break_votes_tieBreakRoundId_fkey',
          columns: ['tieBreakRoundId'],
          references: { schema: 'public', table: 'tie_break_rounds', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'vote_cards',
        foreignKey: {
          name: 'vote_cards_gameSessionId_fkey',
          columns: ['gameSessionId'],
          references: { schema: 'public', table: 'game_sessions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'votes',
        foreignKey: {
          name: 'votes_sessionQuestionId_fkey',
          columns: ['sessionQuestionId'],
          references: { schema: 'public', table: 'session_questions', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'votes',
        foreignKey: {
          name: 'votes_voterPlayerId_fkey',
          columns: ['voterPlayerId'],
          references: { schema: 'public', table: 'players', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
