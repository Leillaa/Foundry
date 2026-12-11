import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { Account } from "../api/types";

interface AuthValue {
  /** null: not signed in. undefined: still asking the server. */
  account: Account | null | undefined;
  login: (email: string, password: string) => Promise<Account>;
  register: (name: string, email: string, password: string) => Promise<Account>;
  logout: () => Promise<void>;
  /** Signed in another way (for example by a password reset link). */
  signedIn: (account: Account) => void;
  update: (data: Partial<Account>) => Promise<Account>;
}

const AuthContext = createContext<AuthValue | null>(null);

/**
 * The customer account across the site. Sign-in lives in a session cookie (JavaScript cannot
 * see it); on load the server is asked who is signed in. Other tabs learn about sign-in and
 * sign-out through BroadcastChannel.
 */
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("site-auth");

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);

  const refresh = useCallback((signal?: AbortSignal) => {
    api.session(signal).then(({ account: next }) => setAccount(next)).catch(() => {
      if (!signal?.aborted) setAccount(null);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!channel) return;
    const onMessage = () => refresh();
    channel.addEventListener("message", onMessage);
    return () => channel.removeEventListener("message", onMessage);
  }, [refresh]);

  const signedIn = useCallback((next: Account) => {
    setAccount(next);
    channel?.postMessage("changed");
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const { account: next } = await api.login({ email, password });
    signedIn(next);
    return next;
  }, [signedIn]);

  const register = useCallback(async (name: string, email: string, password: string) => {
    const { account: next } = await api.register({ name, email, password });
    signedIn(next);
    return next;
  }, [signedIn]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setAccount(null);
    channel?.postMessage("changed");
  }, []);

  const update = useCallback(async (data: Partial<Account>) => {
    const next = await api.updateMe(data);
    setAccount(next);
    return next;
  }, []);

  const value = useMemo(() => ({ account, login, register, logout, update, signedIn }), [account, login, register, logout, update, signedIn]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth outside AuthProvider");
  return value;
}
