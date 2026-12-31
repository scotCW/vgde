import { useState } from "react";
import { post } from "../api.js";
import type { OpenTieBreakDto, PlayerDto } from "../types.js";
import Identicon from "./Identicon.js";

interface Props {
  code: string;
  tieBreak: OpenTieBreakDto;
  players: PlayerDto[];
  onVoted: () => void;
}

export default function TieBreakPrompt({ code, tieBreak, players, onVoted }: Props) {
  const [busy, setBusy] = useState(false);
  // Local flag so the prompt flips straight away, before the refetched
  // session confirms it.
  const [votedHere, setVotedHere] = useState(false);
  const voted = tieBreak.voted || votedHere;
  const candidates = players.filter((p) => tieBreak.candidatePlayerIds.includes(p.id));

  async function vote(targetPlayerId: string | null) {
    setBusy(true);
    try {
      await post(`/sessions/${code}/tiebreak/${tieBreak.tieBreakRoundId}/vote`, { targetPlayerId });
      setVotedHere(true);
      onVoted();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border-2 border-panel-warning-border bg-panel-warning p-5">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-warning">Tie-break</p>
      <p className="mb-3 text-lg font-medium">{tieBreak.text}</p>
      {voted ? (
        <p className="text-sm text-muted">Vote recorded — waiting on everyone else…</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {candidates.map((p) => (
            <button
              key={p.id}
              disabled={busy}
              onClick={() => void vote(p.id)}
              className="flex items-center gap-1.5 rounded-full bg-amber-600 py-1.5 pl-1.5 pr-3 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-50"
            >
              <Identicon seed={p.id} size={18} className="h-[18px] w-[18px] md:h-7 md:w-7" />
              {p.displayName}
            </button>
          ))}
          <button
            disabled={busy}
            onClick={() => void vote(null)}
            className="rounded-full bg-surface-alt px-3 py-1.5 text-sm font-medium text-text hover:bg-surface-alt-hover disabled:opacity-50"
          >
            Abstain
          </button>
        </div>
      )}
    </div>
  );
}
