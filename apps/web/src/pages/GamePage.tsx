import { useCallback, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GameModeSchema } from "@voting-game/shared";
import { ApiError, del, get, post } from "../api.js";
import { useAuth } from "../auth/AuthContext.js";
import { useSessionSocket } from "../hooks/useSessionSocket.js";
import type { ResultDto, SessionDto, VotingQuestionDto } from "../types.js";
import ConfigPanel from "../components/ConfigPanel.js";
import VotingScreen from "../components/VotingScreen.js";
import ResultsPanel from "../components/ResultsPanel.js";
import StandingsBar from "../components/StandingsBar.js";
import TieBreakPrompt from "../components/TieBreakPrompt.js";
import ModeVotePanel from "../components/ModeVotePanel.js";
import TagVotePanel from "../components/TagVotePanel.js";
import Identicon from "../components/Identicon.js";
import GameCodeQr from "../components/GameCodeQr.js";

const ALL_MODES = GameModeSchema.options;

export default function GamePage() {
  const { code } = useParams<{ code: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<{ submitted: number; total: number } | null>(null);
  const [modeVoteProgress, setModeVoteProgress] = useState<{ submitted: number; total: number } | null>(null);
  const [tagVoteProgress, setTagVoteProgress] = useState<{ submitted: number; total: number } | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [hostRemovedGame, setHostRemovedGame] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const navigate = useNavigate();

  const sessionQuery = useQuery({
    queryKey: ["session", code],
    queryFn: () => get<SessionDto>(`/sessions/${code}`),
    enabled: Boolean(code),
    refetchInterval: 8000, // safety net if the websocket drops
    // A non-member's 403 is an answer (show the join button), not a blip.
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 3,
  });

  const session = sessionQuery.data;
  const notAMember = sessionQuery.error instanceof ApiError && sessionQuery.error.code === "NOT_A_PLAYER";

  const questionsQuery = useQuery({
    queryKey: ["questions", code],
    queryFn: () => get<VotingQuestionDto[]>(`/sessions/${code}/questions`),
    enabled: Boolean(code) && session?.status === "VOTING",
    refetchInterval: 8000,
  });

  const resultsQuery = useQuery({
    queryKey: ["results", code],
    queryFn: () => get<ResultDto[]>(`/sessions/${code}/results`),
    enabled: Boolean(code) && session?.status !== "LOBBY",
    refetchInterval: 8000,
  });

  const invalidateAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["session", code] });
    void queryClient.invalidateQueries({ queryKey: ["questions", code] });
    void queryClient.invalidateQueries({ queryKey: ["results", code] });
  }, [queryClient, code]);

  useSessionSocket(
    // Only members can subscribe; the socket opens once the session loads.
    session ? code : undefined,
    useCallback(
      (msg) => {
        switch (msg.event) {
          case "vote:progress":
            setProgress(msg.payload);
            break;
          case "modevote:opened":
            setModeVoteProgress(null);
            invalidateAll();
            break;
          case "modevote:progress":
            setModeVoteProgress(msg.payload);
            break;
          case "modevote:resolved":
            setModeVoteProgress(null);
            invalidateAll();
            break;
          case "tagvote:opened":
            setTagVoteProgress(null);
            invalidateAll();
            break;
          case "tagvote:progress":
            setTagVoteProgress(msg.payload);
            break;
          case "tagvote:resolved":
            setTagVoteProgress(null);
            invalidateAll();
            break;
          // Runoffs and reveal readiness come from the session itself
          // (openTieBreaks, awaitingReveal), so these events only prompt a
          // refetch. Holding them as local state lost all but the last of
          // several runoffs opened by the same batch.
          case "tiebreak:started":
          case "tiebreak:resolved":
          case "batch:ready_to_reveal":
          case "question:revealed":
            invalidateAll();
            break;
          case "batch:started":
            setProgress(null);
            invalidateAll();
            break;
          case "host:removed_game":
            setHostRemovedGame(true);
            break;
          case "game:cancelled":
            setCancelled(true);
            break;
          default:
            invalidateAll();
        }
      },
      [invalidateAll],
    ),
  );

  async function joinGame() {
    setJoinError(null);
    try {
      await post(`/sessions/${code}/join`, {});
      invalidateAll();
    } catch (err) {
      setJoinError(err instanceof ApiError ? err.message : "Couldn't join this game.");
    }
  }

  // Player leaves, or the host cancels: both only before the game starts.
  async function leaveOrCancel(asHost: boolean) {
    const prompt = asHost ? "Cancel this game for everyone?" : "Leave this game?";
    if (!window.confirm(prompt)) return;
    setLeaveError(null);
    try {
      if (asHost) await del(`/sessions/${code}`);
      else await post(`/sessions/${code}/leave`);
      queryClient.removeQueries({ queryKey: ["session", code] });
      navigate("/");
    } catch (err) {
      setLeaveError(err instanceof ApiError ? err.message : "Something went wrong.");
    }
  }

  if (!code) return null;
  if (cancelled) {
    return (
      <div className="mx-auto max-w-2xl p-8">
        <p className="mb-3">The host cancelled game {code.toUpperCase()}.</p>
        <Link to="/" className="text-link underline">
          ← Home
        </Link>
      </div>
    );
  }
  if (sessionQuery.isLoading) return <div className="p-8">Loading game…</div>;
  if (notAMember) {
    // Shown for a scanned QR or shared link. Joining is a deliberate click,
    // never automatic on page load.
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 p-8">
        <h1 className="text-xl font-bold">Game {code.toUpperCase()}</h1>
        <p className="text-sm text-muted">You're not in this game yet.</p>
        <button
          onClick={() => void joinGame()}
          className="rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-500"
        >
          Join this game
        </button>
        {joinError && <p className="text-sm text-danger">{joinError}</p>}
        <Link to="/" className="text-sm text-link underline">
          ← Home
        </Link>
      </div>
    );
  }
  if (sessionQuery.isError || !session) {
    return <div className="p-8 text-danger">Couldn't load this game. Check the code and try again.</div>;
  }

  const me = session.players.find((p) => p.isMe);
  const isHost = user?.id === session.hostUserId;

  // Same rule as the server's maybeAdvanceBatch: reveals start once nothing
  // in the batch is still being voted on or run off.
  const readyToRevealNext =
    session.config.revealMode === "ONE_AT_A_TIME_SYNCED" &&
    session.status === "VOTING" &&
    session.awaitingReveal > 0 &&
    session.openTieBreaks.length === 0 &&
    (questionsQuery.data?.length ?? 0) === 0;

  async function startGame() {
    setStartError(null);
    try {
      await post(`/sessions/${code}/start`);
      invalidateAll();
    } catch {
      setStartError("Need at least 3 players and enough questions in the bank to start.");
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <header className="flex items-center justify-between gap-2">
        <div>
          <Link to="/" className="mb-1 inline-block text-sm text-link underline hover:text-accent-hover">
            ← Home
          </Link>
          <h1 className="text-xl font-bold">Game {session.joinCode}</h1>
          <p className="text-sm text-muted">Share this code with your group.</p>
        </div>
        {session.status === "COMPLETED" && <span className="rounded-full bg-emerald-700 px-3 py-1 text-sm text-white">Game over</span>}
        {session.status === "LOBBY" && !session.joinLocked && (
          // mt-12: clears the fixed theme toggle in the same corner.
          <GameCodeQr value={`${window.location.origin}/g/${session.joinCode}`} size={96} className="mt-12" />
        )}
      </header>

      <StandingsBar
        players={session.players}
        hideCardsWon={session.config.hideStandings && session.status !== "COMPLETED"}
      />

      {hostRemovedGame && (
        <div className="rounded-2xl border-2 border-panel-warning-border bg-panel-warning p-4 text-sm">
          The host has removed this game from their list. It's still here and still joinable, but
          they may not be coming back to start it.
        </div>
      )}

      {session.status === "LOBBY" && (
        <>
          <div className="rounded-2xl border border-border bg-surface p-4">
            <p className="mb-2 text-sm text-muted">Players ({session.players.length})</p>
            <div className="flex flex-wrap gap-2">
              {session.players.map((p) => (
                <span
                  key={p.id}
                  className="flex items-center gap-1.5 rounded-full bg-surface-alt py-1 pl-1.5 pr-3 text-sm"
                >
                  <Identicon seed={p.id} size={18} className="h-[18px] w-[18px] md:h-7 md:w-7" />
                  {p.displayName}
                  {p.isConfigurator && " (host)"}
                </span>
              ))}
            </div>
          </div>

          {session.modeVoteOpen && session.myModeVoteStatus && (
            <ModeVotePanel
              code={code}
              isHost={isHost}
              candidates={ALL_MODES}
              myVoteStatus={session.myModeVoteStatus}
              progress={modeVoteProgress}
              onChanged={invalidateAll}
            />
          )}

          {session.tagVoteOpen && session.myTagVoteStatus && (
            <TagVotePanel
              code={code}
              isHost={isHost}
              candidates={session.tagVoteCandidates ?? []}
              myVoteStatus={session.myTagVoteStatus}
              progress={tagVoteProgress}
              onChanged={invalidateAll}
            />
          )}

          <ConfigPanel
            code={code}
            config={session.config}
            isHost={isHost}
            playerCount={session.players.length}
            modeVoteOpen={session.modeVoteOpen}
            tagVoteOpen={session.tagVoteOpen}
            joinLocked={session.joinLocked}
            onChanged={invalidateAll}
          />

          {isHost && (
            <div>
              <button
                onClick={() => void startGame()}
                disabled={session.modeVoteOpen || session.tagVoteOpen}
                className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {session.modeVoteOpen || session.tagVoteOpen ? "Waiting on the lobby vote…" : "Start game"}
              </button>
              {startError && <p className="mt-2 text-sm text-danger">{startError}</p>}
            </div>
          )}

          <div>
            <button
              onClick={() => void leaveOrCancel(isHost)}
              className="text-sm text-danger underline hover:opacity-80"
            >
              {isHost ? "Cancel game" : "Leave game"}
            </button>
            {leaveError && <p className="mt-2 text-sm text-danger">{leaveError}</p>}
          </div>
        </>
      )}

      {session.status === "VOTING" && me && (
        <>
          {session.openTieBreaks.map((tb) => (
            <TieBreakPrompt key={tb.tieBreakRoundId} code={code} tieBreak={tb} players={session.players} onVoted={invalidateAll} />
          ))}
          {questionsQuery.data && questionsQuery.data.length > 0 ? (
            <VotingScreen
              code={code}
              questions={questionsQuery.data}
              players={session.players}
              myPlayerId={me.id}
              config={session.config}
              progress={progress}
              onVoted={invalidateAll}
            />
          ) : (
            session.openTieBreaks.length === 0 &&
            !readyToRevealNext && <p className="text-muted">Waiting on the next batch of questions…</p>
          )}
          <ResultsPanel
            code={code}
            results={resultsQuery.data ?? []}
            players={session.players}
            revealMode={session.config.revealMode}
            isHost={isHost}
            readyToRevealNext={readyToRevealNext}
          />
        </>
      )}

      {session.status === "COMPLETED" && (
        <ResultsPanel
          code={code}
          results={resultsQuery.data ?? []}
          players={session.players}
          revealMode={session.config.revealMode}
          isHost={isHost}
          // A completed game can never have anything left tallied-but-
          // unrevealed (maybeAdvanceBatch only completes a game once
          // that's confirmed) — always false here, not whatever
          // readyToRevealNext happened to be from just before it ended.
          readyToRevealNext={false}
        />
      )}

      {session.status === "COMPLETED" && (
        <Link
          to="/"
          className="rounded-lg border border-border-strong px-4 py-2 text-center font-medium hover:bg-surface-alt"
        >
          Back to home
        </Link>
      )}
    </div>
  );
}
