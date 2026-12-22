/** Eigenes Konto: Name, Passwort, Zugriffstokens für MCP und REST. */
import { useCallback, useEffect, useState } from "react";
import { api, type Token } from "./api.ts";
import { Shell } from "./Home.tsx";
import { ShortcutsEditor } from "./ShortcutsDialog.tsx";
import { SessionsSection } from "./SessionsSection.tsx";
import { useSession } from "./session.tsx";
import { Badge, Button, Field, Input, Radio, RadioGroup, Select, Switch } from "@fluentui/react-components";
import { setThemePref, THEME_LABEL, useThemePref, type ThemePref } from "./theme.ts";
import { cleanStep, DEFAULT_EDITOR_PREFS, setEditorPrefs, useEditorPrefs } from "./editorprefs.ts";
import { CopyRegular } from "@fluentui/react-icons";
import { attempt, confirmAction, ErrorNote, fmtDate, Note, notify } from "./ui.tsx";
import { TwoFactorSection } from "./TwoFactor.tsx";

export function Settings() {
  const { me, reload } = useSession();
  const [name, setName] = useState(me.user!.name);
  const [pw, setPw] = useState({ current: "", next: "", next2: "" });
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  // Sprungmarke (z. B. #kuerzel aus dem Editor) erst nach dem Rendern anfahren
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "start" }); }, []);

  return (
    <Shell title="Konto">
      <div className="settings">
        <section>
          <h2>Profil</h2>
          <ErrorNote error={error} />
          {msg && <Note intent="success">{msg}</Note>}
          <form className="form narrow" onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => api.updateMe(name), setError)) { setMsg("Name gespeichert."); await reload(); } }}>
            <Field label="E-Mail-Adresse"><Input value={me.user!.email} disabled /></Field>
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
            {me.identities && me.identities.length > 0 && <p className="hint">Verknüpfte Anmeldung: {me.identities.join(", ")}</p>}
            <div className="buttons"><Button appearance="primary" type="submit">Speichern</Button></div>
          </form>
          <Switch className="notify-switch" checked={me.notifyEmail ?? true} disabled={!me.mailEnabled}
            label={me.mailEnabled ? "E-Mail bei Erwähnungen, Antworten und Freigaben" : "E-Mail-Benachrichtigungen (auf diesem Server nicht eingerichtet)"}
            onChange={(_, d) => void attempt(async () => { await api.setNotifyEmail(d.checked); await reload(); notify(d.checked ? "E-Mails eingeschaltet" : "E-Mails ausgeschaltet"); }, setError)} />
        </section>

        <section>
          <h2>{me.hasPassword ? "Passwort ändern" : "Passwort festlegen"}</h2>
          <form className="form narrow" onSubmit={async (e) => {
            e.preventDefault();
            if (pw.next !== pw.next2) { setError("Die neuen Passwörter stimmen nicht überein."); return; }
            if (await attempt(() => api.changePassword(me.hasPassword ? pw.current : undefined, pw.next), setError)) {
              setPw({ current: "", next: "", next2: "" }); setMsg("Passwort geändert. Andere Sitzungen wurden abgemeldet."); await reload();
            }
          }}>
            {me.hasPassword && <Field label="Aktuelles Passwort"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required /></Field>}
            <Field label="Neues Passwort" hint="mindestens 10 Zeichen"><Input type="password" autoComplete="new-password" minLength={10} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required /></Field>
            <Field label="Wiederholen"><Input type="password" autoComplete="new-password" value={pw.next2} onChange={(e) => setPw({ ...pw, next2: e.target.value })} required /></Field>
            <div className="buttons"><Button appearance="primary" type="submit">Passwort speichern</Button></div>
          </form>
        </section>

        <section id="zwei-faktor">
          <h2>Passkeys und Zwei-Faktor-Anmeldung</h2>
          <TwoFactorSection />
        </section>

        <section id="darstellung">
          <h2>Darstellung</h2>
          <p className="hint">Hell oder dunkel – unabhängig vom Betriebssystem. Gilt für diesen Browser.</p>
          <ThemeChoice />
        </section>

        <section id="bearbeiten">
          <h2>Arbeitsfläche</h2>
          <p className="hint">Einrasten, Pfeiltasten und Mausrad im Editor. Gilt für diesen Browser.</p>
          <EditorPrefsForm />
        </section>

        <section id="kuerzel">
          <h2>Tastaturkürzel</h2>
          <p className="hint">Gilt für dein Konto auf allen Geräten. Mit + eine Tastenfolge aufnehmen, mit × entfernen; mehrere Kürzel je Befehl sind möglich.</p>
          <ShortcutsEditor />
        </section>

        <SessionsSection />

        <Tokens />
      </div>
    </Shell>
  );
}

const SCOPES = { read: ["read"], write: ["read", "write"], admin: ["read", "write", "admin"] } as const;
const scopeLabel = (s: string[]) => s.includes("admin") ? "Lesen, Schreiben, Verwaltung" : s.includes("write") ? "Lesen, Schreiben" : "Lesen";

function Tokens() {
  const { me } = useSession();
  // Verwaltung (Organisation, Sicherungen) nur für Admins/Owner bzw. die Instanz-Administration
  const canAdmin = !!me.user?.isAdmin || !!me.orgs?.some((o) => o.role === "owner" || o.role === "admin");
  const [tokens, setTokens] = useState<Token[]>([]);
  const [name, setName] = useState("Claude Code");
  const [level, setLevel] = useState<keyof typeof SCOPES>("read");
  const [days, setDays] = useState("90");
  const [created, setCreated] = useState<string>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.tokens().then(setTokens).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  const mcpUrl = `${location.origin}/mcp`;

  return (
    <section>
      <h2>Zugriffstokens für KI-Agenten (MCP) und Skripte</h2>
      <p className="muted">Ein Token handelt in deinem Namen und sieht nur, was du sehen darfst. „Lesen“ reicht für MCP; „Verwaltung“ erlaubt Agenten zusätzlich, Mitglieder, Teams, Richtlinien und Sicherungen zu verwalten.</p>
      <Note>
        <strong>Am einfachsten: ohne Token, mit Anmeldung im Browser.</strong> Clients mit OAuth-Unterstützung (Claude Code, Cursor, VS Code …) brauchen nur die Adresse:
        <pre className="cmd">{`claude mcp add --transport http moqli ${mcpUrl}`}</pre>
        Beim ersten Aufruf öffnet sich Moqli zum Zustimmen; die Verbindung erscheint dann unten als „OAuth“.
      </Note>
      <ErrorNote error={error} />
      {created && (
        <Note intent="success" actions={<Button size="small" icon={<CopyRegular />} onClick={() => void navigator.clipboard.writeText(created).then(() => notify("Token kopiert"))}>Token kopieren</Button>}>
          <div className="token-created">
            <strong>Token erstellt – jetzt kopieren, es wird nur einmal angezeigt.</strong>
            <pre>{created}</pre>
            <p>In Claude Code einbinden:</p>
            <pre>{`claude mcp add --transport http moqli ${mcpUrl} --header "Authorization: Bearer ${created}"`}</pre>
            <p>Andere Clients (Cursor, VS Code …): URL <code>{mcpUrl}</code>, Transport „Streamable HTTP“, Kopfzeile <code>Authorization: Bearer …</code></p>
          </div>
        </Note>
      )}
      <form className="row-form token-form" onSubmit={async (e) => {
        e.preventDefault();
        await attempt(async () => {
          const t = await api.createToken(name, [...SCOPES[level]], days ? Number(days) : undefined);
          setCreated(t.token); await reload();
        }, setError);
      }}>
        <Field label="Name des Tokens" className="grow">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Claude Code" required />
        </Field>
        <Field label="Rechte">
          <Select value={level} onChange={(e) => setLevel(e.target.value as keyof typeof SCOPES)}>
            <option value="read">Lesen</option>
            <option value="write">Lesen und Schreiben</option>
            {canAdmin && <option value="admin">Lesen, Schreiben und Verwaltung</option>}
          </Select>
        </Field>
        <Field label="Gültigkeit">
          <Select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="30">30 Tage gültig</option>
            <option value="90">90 Tage gültig</option>
            <option value="365">1 Jahr gültig</option>
            <option value="">unbegrenzt</option>
          </Select>
        </Field>
        <Button appearance="primary" type="submit">Token erstellen</Button>
      </form>
      <table className="table">
        <thead><tr><th>Name</th><th>Token</th><th>Rechte</th><th>Zuletzt genutzt</th><th>Läuft ab</th><th /></tr></thead>
        <tbody>
          {tokens.map((t) => (
            <tr key={t.id}>
              <td>{t.name}{t.oauth && <Badge appearance="tint" color="brand" size="small" className="ml" title="Über OAuth im Browser verbunden">OAuth</Badge>}</td><td><code>{t.prefix}…</code></td><td>{scopeLabel(t.scopes)}</td>
              <td>{fmtDate(t.lastUsedAt)}</td><td>{t.expiresAt ? fmtDate(t.expiresAt) : "nie"}{t.oauth && <small className="muted"> (verlängert sich bei Nutzung)</small>}</td>
              <td className="ta-right"><Button size="small" appearance="subtle" onClick={async () => { if (await confirmAction({ title: `Token „${t.name}“ widerrufen?`, body: "Werkzeuge und Agenten, die ihn nutzen, verlieren sofort den Zugriff.", confirm: "Widerrufen", danger: true })) { await attempt(() => api.revokeToken(t.id), setError); await reload(); } }}>Widerrufen</Button></td>
            </tr>
          ))}
          {tokens.length === 0 && <tr><td colSpan={6} className="muted">Keine Tokens.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

function ThemeChoice() {
  const pref = useThemePref();
  return (
    <RadioGroup layout="horizontal" value={pref} aria-label="Darstellung" onChange={(_, d) => setThemePref(d.value as ThemePref)}>
      {(["system", "light", "dark"] as const).map((p) => <Radio key={p} value={p} label={THEME_LABEL[p]} />)}
    </RadioGroup>
  );
}

/** Einstellungen der Arbeitsfläche (Welle 8.8); Änderungen gelten sofort, auch in offenen Editoren dieses Browsers */
function EditorPrefsForm() {
  const p = useEditorPrefs();
  const [nudge, setNudge] = useState(String(p.nudge));
  const [big, setBig] = useState(String(p.bigNudge));
  useEffect(() => { setNudge(String(p.nudge).replace(".", ",")); setBig(String(p.bigNudge).replace(".", ",")); }, [p.nudge, p.bigNudge]);
  const sw = (key: "snapPixel" | "snapGeometry" | "snapObjects" | "keepTool" | "dimensions" | "wheelZoom", label: string) =>
    <Switch checked={p[key]} label={label} onChange={(_, d) => setEditorPrefs({ [key]: d.checked })} />;
  return (
    <div className="form narrow editor-prefs">
      {sw("snapPixel", "An ganzen Pixeln einrasten")}
      {sw("snapGeometry", "An Geometrie einrasten (Elternrahmen, Hilfslinien)")}
      {sw("snapObjects", "An Objekten einrasten (Kanten und Mitten benachbarter Ebenen)")}
      <p className="hint">⌘ bzw. Strg beim Ziehen schaltet das Einrasten an Geometrie und Objekten vorübergehend ab.</p>
      <div className="row">
        <Field label="Pfeiltaste (px)"><Input type="text" inputMode="decimal" value={nudge} onChange={(_, d) => setNudge(d.value)}
          onBlur={() => setEditorPrefs({ nudge: cleanStep(nudge, DEFAULT_EDITOR_PREFS.nudge) })} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></Field>
        <Field label="⇧ + Pfeiltaste (px)"><Input type="text" inputMode="decimal" value={big} onChange={(_, d) => setBig(d.value)}
          onBlur={() => setEditorPrefs({ bigNudge: cleanStep(big, DEFAULT_EDITOR_PREFS.bigNudge) })} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></Field>
      </div>
      {sw("keepTool", "Werkzeug nach dem Zeichnen aktiv lassen")}
      {sw("dimensions", "Maße an gewählten Objekten zeigen")}
      {sw("wheelZoom", "Mausrad zoomt (⇧ + Rad verschiebt)")}
    </div>
  );
}
