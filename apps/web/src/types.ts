import type { GameConfig } from "@voting-game/shared";

export interface PlayerDto {
  id: string;
  displayName: string;
  isConfigurator: boolean;
  /** null while the game's standings are hidden (until it completes). */
  cardsWon: number | null;
  isMe: boolean;
}

export interface SessionDto {
  id: string;
  joinCode: string;
  status: "LOBBY" | "VOTING" | "COMPLETED";
  // null once the host has deleted their account after a game completed —
  // see the server's schema comments on GameSession.hostUserId.
  hostUserId: string | null;
  config: GameConfig;
  modeVoteOpen: boolean;
  tagVoteOpen: boolean;
  joinLocked: boolean;
  /** null when no vote is currently open; mode is null within it only if this player voted to abstain. */
  myModeVoteStatus: { voted: boolean; mode: GameConfig["mode"] | null } | null;
  /** null when no vote is currently open. */
  myTagVoteStatus: { voted: boolean; excludedTags: string[] } | null;
  /** Unresolved runoffs, oldest question first. Several can be open at once. */
  openTieBreaks: OpenTieBreakDto[];
  /** Tallied questions the host hasn't revealed yet (ONE_AT_A_TIME_SYNCED). */
  awaitingReveal: number;
  /** The categories a player may exclude, while a category vote is open. */
  tagVoteCandidates: string[] | null;
  players: PlayerDto[];
}

export interface OpenTieBreakDto {
  sessionQuestionId: string;
  tieBreakRoundId: string;
  text: string;
  candidatePlayerIds: string[];
  /** Whether *this* player has voted in the runoff yet. */
  voted: boolean;
}

export interface QuestionBankSummaryItem {
  id: string;
  tags: string[];
}

export interface MyGameDto {
  joinCode: string;
  status: "LOBBY" | "VOTING" | "COMPLETED";
  isHost: boolean;
  playerCount: number;
  createdAt: string;
}

export interface CustomCardDto {
  id: string;
  text: string;
  tags: string[];
  createdAt: string;
}

export interface CustomCardExportBundle {
  version: number;
  cards: { text: string; tags: string[] }[];
}

export interface ApiTokenDto {
  id: string;
  name: string;
  /** The token's first characters, for telling tokens apart. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Returned once, at creation: the only time the token itself is visible. */
export interface CreatedApiTokenDto extends ApiTokenDto {
  token: string;
}

export interface CustomCardImportResult {
  imported: number;
  skipped: number;
}

export interface QuestionDto {
  id: string;
  text: string;
  tags: string[];
}

export interface PaginatedQuestions {
  items: QuestionDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface VotingQuestionDto {
  sessionQuestionId: string;
  text: string;
  orderIndex: number;
  myVote: { targetPlayerId: string | null; isAutoAbstain: boolean } | null;
  availableTargetPlayerIds: string[] | null;
  hasAvailableTargets: boolean | null;
}

export interface ResultDto {
  sessionQuestionId: string;
  text: string;
  orderIndex: number;
  tally: Record<string, number>;
  winnerPlayerId: string | null;
  revealedAt: string | null;
}

export type { GameConfig };
