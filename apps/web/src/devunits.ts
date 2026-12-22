/**
 * Gewählte Einheit im Dev Mode (Welle 14.1): px, rem, pt oder dp, dazu die rem-Basis. Gemerkt je Nutzer
 * (Schlüssel mit Nutzer-ID im Browser-Speicher), alle offenen Inspektoren folgen sofort.
 */
import { useSyncExternalStore } from "react";
import { DEFAULT_UNIT_PREFS, parseUnitPrefs, type UnitPrefs } from "@moqli/io-code";

const BASE = "moqli.devUnits";
let userKey = BASE;
const listeners = new Set<() => void>();
let cache: { key: string; raw: string | null; prefs: UnitPrefs } | undefined;

/** Speicher dem angemeldeten Nutzer zuordnen (ohne Anmeldung: gemeinsamer Eintrag des Browsers) */
export function setUnitUser(id: string | undefined) {
  const next = id ? `${BASE}:${id}` : BASE;
  if (next === userKey) return;
  userKey = next;
  for (const l of listeners) l();
}

export function unitPrefs(): UnitPrefs {
  let raw: string | null = null;
  try { raw = localStorage.getItem(userKey); } catch { /* ohne Speicher */ }
  if (!cache || cache.key !== userKey || cache.raw !== raw) cache = { key: userKey, raw, prefs: parseUnitPrefs(raw) };
  return cache.prefs;
}

export function setUnitPrefs(patch: Partial<UnitPrefs>) {
  const next = parseUnitPrefs(JSON.stringify({ ...unitPrefs(), ...patch }));
  const raw = next.unit === DEFAULT_UNIT_PREFS.unit && next.remBase === DEFAULT_UNIT_PREFS.remBase ? null : JSON.stringify(next);
  try { if (raw) localStorage.setItem(userKey, raw); else localStorage.removeItem(userKey); } catch { /* nur bis zum Neuladen */ }
  cache = { key: userKey, raw, prefs: next };
  for (const l of listeners) l();
}

export function useUnitPrefs(): UnitPrefs {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    const onStorage = (e: StorageEvent) => { if (e.key === userKey) l(); };
    window.addEventListener("storage", onStorage);
    return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
  }, unitPrefs);
}
