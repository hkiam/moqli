import { useEffect } from "react";
import { Spinner } from "@fluentui/react-components";
import { Admin } from "./Admin.tsx";
import { ContextMenuHost } from "./ContextMenu.tsx";
import { setShortcutOverrides } from "./shortcuts.ts";
import { startKeyboardLayoutSync } from "./keyboardlayoutsync.ts";
import { Login, OAuthConsent, OpenShare, Setup } from "./AuthPages.tsx";
import { Home } from "./Home.tsx";
import { IdleWatch } from "./IdleWatch.tsx";
import { navigate, useLocation } from "./router.ts";
import { SessionProvider } from "./session.tsx";
import { Settings } from "./Settings.tsx";
import { Note } from "./ui.tsx";
import { IpBlocked, MfaSetupRequired } from "./TwoFactor.tsx";
import { UsabilityRunner } from "./UsabilityRunner.tsx";
import { Viewer } from "./Viewer.tsx";

export function App() {
  // Tastaturlayout der Kürzel (Welle 17.5)
  useEffect(startKeyboardLayoutSync, []);
  return <SessionProvider>{(session, error) => {
    if (error) return <div className="center"><Note intent="error">Server nicht erreichbar: {error}</Note></div>;
    if (!session) return <div className="center"><Spinner /></div>;
    return <>
      <ShortcutSync value={session.me.shortcuts} />
      {session.me.user && session.me.via === "session" && <IdleWatch onExpired={session.reload} />}
      <Routes setupRequired={session.config.setupRequired} loggedIn={!!session.me.user} shareFile={session.me.share?.fileId} mfaSetup={!!session.me.mfaSetupRequired} ipBlocked={session.me.ipBlocked} />
      <ContextMenuHost />
    </>;
  }}</SessionProvider>;
}

function Routes({ setupRequired, loggedIn, shareFile, mfaSetup, ipBlocked }: { setupRequired: boolean; loggedIn: boolean; shareFile: string | undefined; mfaSetup: boolean; ipBlocked: { org: string; ip: string } | undefined }) {
  const url = useLocation();
  const path = url.pathname;

  // Usability-Test über den Testlink: ohne Anmeldung
  const ut = path.match(/^\/t\/([\w-]{10,64})$/);
  if (ut) return <UsabilityRunner token={ut[1]!} />;
  if (setupRequired) return <Setup />;
  const share = path.match(/^\/s\/([\w-]+)$/);
  if (share) return <OpenShare token={share[1]!} />;

  // Organisation verlangt 2FA (Welle 15.1): erst einrichten
  if (loggedIn && ipBlocked) return <IpBlocked org={ipBlocked.org} ip={ipBlocked.ip} />;
  if (loggedIn && mfaSetup) return <MfaSetupRequired />;
  const file = path.match(/^\/file\/([0-9a-f-]{36})/);
  // Über einen Freigabelink geht die Datei auch ohne Anmeldung
  if (file && (loggedIn || shareFile === file[1])) {
    return <Viewer key={file[1]} fileId={file[1]!} pageParam={url.searchParams.get("page") ?? undefined} nodeParam={url.searchParams.get("node") ?? undefined} commentParam={url.searchParams.get("comment") ?? undefined} panelParam={url.searchParams.get("panel") ?? undefined} editParam={url.searchParams.get("edit") === "1"} presentParam={url.searchParams.get("present") ?? undefined} embedParam={url.searchParams.get("embed") === "1"} focusParam={url.searchParams.get("focus") ?? undefined} mirrorParam={url.searchParams.get("mirror") === "1"} usageParam={url.searchParams.get("usage") ?? undefined} />;
  }
  if (!loggedIn) {
    if (path !== "/login") { queueMicrotask(() => navigate(`/login?returnTo=${encodeURIComponent(path + url.search)}`)); return null; }
    return <Login />;
  }
  if (path === "/login" || path === "/setup") { queueMicrotask(() => navigate("/")); return null; }
  if (path === "/oauth/authorize") return <OAuthConsent />;
  if (path.startsWith("/settings")) return <Settings />;
  if (path.startsWith("/admin")) return <Admin tab={path.split("/")[2] ?? "members"} />;
  const project = path.match(/^\/project\/([0-9a-f-]{36})/);
  return <Home projectId={project?.[1]} view={path === "/mentions" ? "mentions" : path === "/favorites" ? "favorites" : path === "/shared" ? "shared" : path === "/dev" ? "dev" : path === "/trash" ? "trash" : path === "/libraries" ? "libraries" : project ? "project" : "recent"} />;
}

/** Eigene Tastaturkürzel aus dem Konto übernehmen */
function ShortcutSync({ value }: { value: Record<string, string[]> | undefined }) {
  const key = JSON.stringify(value ?? {});
  useEffect(() => { setShortcutOverrides(JSON.parse(key) as Record<string, string[]>); }, [key]);
  return null;
}
