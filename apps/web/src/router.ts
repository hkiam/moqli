/** Minimaler Router über die History-API. */
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };
/** wird vor jedem Wechsel der Adresse gerufen (auch Zurück/Vor), mit der neuen Adresse – z. B. Übergabe beim Folgen */
const leaving = new Set<(to: URL) => void>();
const beforeLeave = (to: string) => { const u = new URL(to, location.href); for (const l of leaving) { try { l(u); } catch (e) { console.error(e); } } };
window.addEventListener("popstate", () => { beforeLeave(location.href); notify(); });

export function navigate(to: string) {
  beforeLeave(to);
  history.pushState(null, "", to);
  notify();
}

export function onNavigate(l: (to: URL) => void): () => void {
  leaving.add(l);
  return () => { leaving.delete(l); };
}

export function useLocation(): URL {
  const href = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => location.href);
  return new URL(href);
}
