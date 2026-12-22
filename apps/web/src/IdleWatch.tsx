/**
 * Leerlauf-Timeout der Organisation (Richtlinie `idleTimeoutMinutes`): meldet Maus- und Tastatureingaben höchstens
 * minütlich an den Server, warnt eine Minute vor dem Ende und führt nach Ablauf zur Anmeldung. Maßgeblich ist die
 * letzte Eingabe laut Server – wer in einem anderen Tab arbeitet, bleibt angemeldet.
 */
import { useEffect } from "react";
import { api, ApiError } from "./api.ts";
import { navigate } from "./router.ts";
import { notify } from "./ui.tsx";

/** Eingaben höchstens so oft melden; Prüftakt */
const SEND_MS = 60_000, TICK_MS = 15_000, WARN_MS = 60_000;

export function IdleWatch({ onExpired }: { onExpired(): void }) {
  useEffect(() => {
    let lastInput = Date.now(), sentAt = 0, timeoutMs: number | null = null, warned = false, busy = false, stopped = false;
    const expire = () => {
      if (stopped) return;
      stopped = true;
      const here = location.pathname + location.search;
      navigate(`/login?reason=idle&returnTo=${encodeURIComponent(here)}`);
      onExpired();
    };
    const call = async (active: boolean) => {
      busy = true;
      try {
        const r = await api.activity(active);
        timeoutMs = r.idleTimeoutMinutes ? r.idleTimeoutMinutes * 60_000 : null;
        return r;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) expire();
        return undefined;
      } finally { busy = false; }
    };
    const tick = async () => {
      if (busy || stopped) return;
      const now = Date.now();
      if (lastInput > sentAt && now - sentAt >= SEND_MS) {
        sentAt = now; warned = false;
        await call(true);
        return;
      }
      if (!timeoutMs || now - lastInput < timeoutMs - WARN_MS) return;
      // Hier still: beim Server nachfragen (Eingaben in anderen Tabs zählen mit)
      const r = await call(false);
      if (!r || !timeoutMs) return;
      const left = timeoutMs - r.idleSeconds * 1000;
      if (left <= WARN_MS && !warned) {
        warned = true;
        notify("Ohne Eingabe wirst du in einer Minute abgemeldet (Richtlinie der Organisation).", "info");
      }
    };
    const onInput = () => { lastInput = Date.now(); };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
    for (const ev of events) window.addEventListener(ev, onInput, { passive: true, capture: true });
    sentAt = Date.now();
    void call(true);
    const t = setInterval(() => void tick(), TICK_MS);
    return () => { stopped = true; clearInterval(t); for (const ev of events) window.removeEventListener(ev, onInput, { capture: true }); };
  }, [onExpired]);
  return null;
}
