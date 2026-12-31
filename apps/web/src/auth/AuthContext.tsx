import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, del, get, post } from "../api.js";

export interface Me {
  id: string;
  email: string | null;
  displayNameDefault: string;
}

interface AuthResponse {
  id: string;
  email: string | null;
  displayName: string;
}

interface AuthState {
  user: Me | null;
  loading: boolean;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  oidcEnabled: boolean;
  passwordLoginEnabled: boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<Me | null>(null);
  const queryClient = useQueryClient();
  const userIdRef = useRef<string | null>(null);

  // Everything cached belongs to whoever was signed in: game state includes
  // that player's own vote picks. Drop it whenever the account changes, so
  // the next person on a shared device never sees it, even for a frame.
  const setUser = useCallback(
    (next: Me | null) => {
      const nextId = next?.id ?? null;
      if (nextId !== userIdRef.current) {
        queryClient.clear();
        userIdRef.current = nextId;
      }
      setUserState(next);
    },
    [queryClient],
  );
  const [loading, setLoading] = useState(true);
  const [oidcEnabled, setOidcEnabled] = useState(false);
  // Defaults true so the form isn't hidden for a flash before /auth/config
  // resolves; the server is the actual source of truth either way — it
  // 404s /auth/register and /auth/login itself when this is false.
  const [passwordLoginEnabled, setPasswordLoginEnabled] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const me = await get<Me>("/me");
      setUser(me);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
      } else {
        throw err;
      }
    } finally {
      setLoading(false);
    }
  }, [setUser]);

  useEffect(() => {
    void refresh();
    void get<{ oidcEnabled: boolean; passwordLoginEnabled: boolean }>("/auth/config").then((c) => {
      setOidcEnabled(c.oidcEnabled);
      setPasswordLoginEnabled(c.passwordLoginEnabled);
    });
  }, [refresh]);

  const register = useCallback(async (email: string, password: string, displayName: string) => {
    const me = await post<AuthResponse>("/auth/register", { email, password, displayName });
    setUser({ id: me.id, email: me.email, displayNameDefault: me.displayName });
  }, [setUser]);

  const login = useCallback(async (email: string, password: string) => {
    const me = await post<AuthResponse>("/auth/login", { email, password });
    setUser({ id: me.id, email: me.email, displayNameDefault: me.displayName });
  }, [setUser]);

  const logout = useCallback(async () => {
    await post("/auth/logout");
    setUser(null);
  }, [setUser]);

  const deleteAccount = useCallback(async () => {
    await del("/me");
    setUser(null);
  }, [setUser]);

  return (
    <AuthContext.Provider
      value={{ user, loading, register, login, logout, deleteAccount, oidcEnabled, passwordLoginEnabled }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
