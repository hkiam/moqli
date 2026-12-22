/** Angemeldete Person und Anmelde-Konfiguration für die ganze App. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, onUnauthorized, type AuthConfig, type Me } from "./api.ts";

interface Session {
  me: Me;
  config: AuthConfig;
  /** Aktuelle Organisation (Iteration 2: die erste). */
  org: NonNullable<Me["orgs"]>[number] | undefined;
  reload(): Promise<void>;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: (s: Session | undefined, error?: string) => ReactNode }) {
  const [state, setState] = useState<{ me: Me; config: AuthConfig }>();
  const [error, setError] = useState<string>();
  const reload = useCallback(async () => {
    try {
      const [me, config] = await Promise.all([api.me(), api.authConfig()]);
      setState({ me, config });
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { onUnauthorized.current = () => { void reload(); }; }, [reload]);
  const session = state && { ...state, org: state.me.orgs?.[0], reload };
  return <Ctx.Provider value={session ?? null}>{children(session, error)}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("Keine Sitzung");
  return s;
}
