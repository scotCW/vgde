import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, del, get, post } from "../api.js";
import type { ApiTokenDto, CreatedApiTokenDto } from "../types.js";

const GUIDE_URL = "https://github.com/scotCW/vgde/wiki/Custom-Cards-from-an-AI-or-Script";

function formatDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString() : "never";
}

/**
 * Personal API tokens for adding cards from a script or AI agent. A token
 * can only manage this account's custom cards (the server enforces that),
 * and it's shown exactly once: only its hash is stored.
 */
export default function ApiTokensPanel() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<CreatedApiTokenDto | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tokensQuery = useQuery({
    queryKey: ["api-tokens"],
    queryFn: () => get<ApiTokenDto[]>("/me/tokens"),
  });

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const token = await post<CreatedApiTokenDto>("/me/tokens", { name: name.trim() });
      setCreated(token);
      setCopied(false);
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create a token.");
    }
  }

  async function revoke(token: ApiTokenDto) {
    if (!window.confirm(`Revoke "${token.name}"? Anything using it will stop working.`)) return;
    setError(null);
    try {
      await del(`/me/tokens/${token.id}`);
      if (created?.id === token.id) setCreated(null);
      await queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't revoke that token.");
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard can be blocked (e.g. plain http); the token is selectable.
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="mb-1 font-semibold">API tokens</h2>
      <p className="mb-3 text-sm text-muted">
        Let a script or AI agent add and edit your custom cards without a browser. A token can only
        manage your cards, nothing else on your account. See the{" "}
        <a href={GUIDE_URL} target="_blank" rel="noreferrer" className="text-link underline hover:text-accent-hover">
          guide
        </a>{" "}
        for the card format and how to use one.
      </p>

      {created && (
        <div className="mb-3 rounded-xl border-2 border-panel-warning-border bg-panel-warning p-3 text-sm">
          <p className="mb-2 font-medium">Copy your new token now. It won't be shown again.</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded bg-input px-2 py-1.5">{created.token}</code>
            <button
              onClick={() => void copy(created.token)}
              className="shrink-0 rounded-lg border border-border-strong px-3 py-1.5 hover:bg-surface-alt"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={(e) => void create(e)} className="mb-3 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Token name, e.g. “my card-writing agent”"
          maxLength={60}
          className="min-w-0 flex-1 rounded-lg border border-border-strong bg-input px-3 py-2"
        />
        <button
          type="submit"
          disabled={name.trim().length === 0}
          className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          Create token
        </button>
      </form>

      {error && <p className="mb-2 text-sm text-danger">{error}</p>}

      {tokensQuery.data && tokensQuery.data.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm">
          {tokensQuery.data.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-alt px-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-medium">{t.name}</p>
                <p className="text-xs text-muted">
                  <code>{t.prefix}…</code> · created {formatDate(t.createdAt)} · last used {formatDate(t.lastUsedAt)}
                </p>
              </div>
              <button onClick={() => void revoke(t)} className="shrink-0 text-danger underline hover:opacity-80">
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
