import { useEffect, useRef } from "react";
import type { GameConfig } from "@voting-game/shared";

export type SessionSocketEvent =
  | { event: "player:joined"; payload: { playerId: string; displayName: string } }
  | { event: "config:updated"; payload: unknown }
  | { event: "modevote:opened"; payload: { candidates: GameConfig["mode"][] } }
  | { event: "modevote:progress"; payload: { submitted: number; total: number } }
  | { event: "modevote:resolved"; payload: { mode: GameConfig["mode"] | null; tally: Record<string, number> } }
  | { event: "tagvote:opened"; payload: { candidates: string[] } }
  | { event: "tagvote:progress"; payload: { submitted: number; total: number } }
  | { event: "tagvote:resolved"; payload: { excludedTags: string[] } }
  | { event: "game:started"; payload: { questionCount: number } }
  | { event: "host:removed_game"; payload: object }
  | { event: "lobby:join_lock_changed"; payload: { locked: boolean } }
  | { event: "vote:progress"; payload: { submitted: number; total: number } }
  | { event: "tiebreak:started"; payload: { sessionQuestionId: string; tieBreakRoundId: string; text: string; candidatePlayerIds: string[] } }
  | { event: "tiebreak:resolved"; payload: { sessionQuestionId: string } }
  | { event: "player:left"; payload: { playerId: string } }
  | { event: "game:cancelled"; payload: Record<string, never> }
  /** Client-side only: the socket came back after a drop, so events may have been missed. */
  | { event: "socket:reconnected"; payload: Record<string, never> }
  | { event: "question:revealed"; payload: { sessionQuestionId: string; text: string; orderIndex: number; tally: Record<string, number>; winnerPlayerId: string | null } }
  | { event: "batch:ready_to_reveal"; payload: object }
  | { event: "batch:started"; payload: { questionCount: number } }
  | { event: "game:completed"; payload: { standings: { playerId: string; displayName: string; cardsWon: number }[]; winnerPlayerIds: string[] } };

/** Broadcast-only channel: the server never expects messages back. */
export function useSessionSocket(code: string | undefined, onEvent: (e: SessionSocketEvent) => void) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!code) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let everOpened = false;
    let stopped = false;

    // Phones drop sockets constantly (screen lock, network switch). The
    // 8-second polling covers the gap, but reconnecting restores instant
    // updates; backoff is capped so a server that's down isn't hammered.
    const connect = () => {
      socket = new WebSocket(`${protocol}//${window.location.host}/ws/sessions/${code}`);
      socket.onopen = () => {
        if (everOpened) handlerRef.current({ event: "socket:reconnected", payload: {} });
        everOpened = true;
        attempt = 0;
      };
      socket.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as SessionSocketEvent;
          handlerRef.current(parsed);
        } catch {
          // ignore malformed frames
        }
      };
      socket.onclose = (e) => {
        // 44xx are the server's deliberate refusals (signed out, not a
        // player, no such game): retrying won't change the answer.
        if (stopped || (e.code >= 4400 && e.code < 4500)) return;
        const delay = Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2);
        attempt++;
        retryTimer = setTimeout(connect, delay);
      };
    };
    connect();

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      socket?.close();
    };
  }, [code]);
}
