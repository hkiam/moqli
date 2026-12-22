/** Anmeldung, Ersteinrichtung und Öffnen von Freigabelinks. */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "./api.ts";
import { navigate } from "./router.ts";
import { useSession } from "./session.tsx";
import { Button, Field, Input, Spinner } from "@fluentui/react-components";
import { attempt, ErrorNote, Note } from "./ui.tsx";
import { SecondFactor } from "./TwoFactor.tsx";
import { mfaApi, passkeyError, passkeysSupported, type MfaChallenge } from "./twofactor.ts";
import { browserPasskeyDeps, ConditionalPasskey, passkeySignIn } from "./passkeylogin.ts";
import { KeyRegular } from "@fluentui/react-icons";

function AuthFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-card">
        <div className="auth-brand"><img className="logo-img" src="/icon-64.png" alt="" /><strong>Moqli</strong></div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Login() {
  const { config, reload } = useSession();
  const params = new URL(location.href).searchParams;
  const returnTo = params.get("returnTo") ?? "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(params.get("error") ?? undefined);
  const [busy, setBusy] = useState(false);
  /** Zweiter Schritt der Anmeldung (Welle 15.1) */
  const [mfa, setMfa] = useState<MfaChallenge>();
  const done = async () => { await reload(); navigate(returnTo.startsWith("/") ? returnTo : "/"); };
  const doneRef = useRef(done);
  doneRef.current = done;

  // Passkey ohne Passwort (Welle 17.3): Conditional UI im Feld „E-Mail-Adresse“, solange kein zweiter Schritt läuft.
  // `round` startet es nach der Schaltfläche „Mit Passkey anmelden“ neu (der Browser erlaubt nur eine offene Anfrage).
  const [round, setRound] = useState(0);
  const conditional = useRef<ConditionalPasskey>(undefined);
  useEffect(() => {
    if (mfa || !config.localLogin) return;
    const c = conditional.current = new ConditionalPasskey(browserPasskeyDeps, { onDone: () => void doneRef.current(), onError: setError });
    void c.start();
    return () => c.stop();
  }, [mfa, config.localLogin, round]);
  const passkey = async () => {
    conditional.current?.stop();
    setBusy(true); setError(undefined);
    try { await passkeySignIn(); await done(); return; } catch (e) { setError(passkeyError(e)); }
    setBusy(false);
    setRound((r) => r + 1);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    let next: MfaChallenge | undefined;
    const ok = await attempt(async () => { const r = await mfaApi.login(email, password); if (!r.ok) next = r.mfa; }, setError);
    setBusy(false);
    if (next) { setMfa(next); setPassword(""); } else if (ok) await done();
  };

  if (mfa) return (
    <AuthFrame title="Zwei-Faktor-Anmeldung">
      <p className="muted">Bestätige die Anmeldung als <strong>{email}</strong>.</p>
      <SecondFactor challenge={mfa} onDone={() => void done()} onBack={() => { setMfa(undefined); setError(undefined); }} />
    </AuthFrame>
  );

  return (
    <AuthFrame title="Anmelden">
      <ErrorNote error={error} />
      {params.get("reason") === "idle" && !error && <Note intent="info">Du wurdest nach längerer Inaktivität abgemeldet.</Note>}
      {config.providers.map((p) => (
        <Button key={p.id} as="a" size="large" className="sso" href={api.oidcStartUrl(p.id, returnTo)}>Mit {p.name} anmelden</Button>
      ))}
      {config.providers.length > 0 && config.localLogin && <div className="divider"><span>oder</span></div>}
      {config.localLogin && (
        <form onSubmit={submit} className="form">
          <Field label="E-Mail-Adresse" required><Input type="email" autoComplete="username webauthn" value={email} onChange={(_, d) => setEmail(d.value)} autoFocus /></Field>
          <Field label="Passwort" required><Input type="password" autoComplete="current-password" value={password} onChange={(_, d) => setPassword(d.value)} /></Field>
          <Button appearance="primary" size="large" type="submit" disabled={busy}>{busy ? "Anmelden …" : "Anmelden"}</Button>
          {passkeysSupported() && <Button size="large" icon={<KeyRegular />} disabled={busy} onClick={() => void passkey()}>Mit Passkey anmelden</Button>}
        </form>
      )}
      {!config.localLogin && config.providers.length === 0 && <p className="muted">Keine Anmeldeart eingerichtet. Bitte die Administration fragen.</p>}
    </AuthFrame>
  );
}

export function Setup() {
  const { reload } = useSession();
  const [f, setF] = useState({ orgName: "", name: "", email: "", password: "", password2: "" });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (_: unknown, d: { value: string }) => setF({ ...f, [k]: d.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.password2) { setError("Die Passwörter stimmen nicht überein."); return; }
    setBusy(true);
    if (await attempt(() => api.setup({ orgName: f.orgName, name: f.name, email: f.email, password: f.password }), setError)) { await reload(); navigate("/"); }
    setBusy(false);
  };

  return (
    <AuthFrame title="Moqli einrichten">
      <p className="muted">Du legst die Organisation und das erste Konto an. Es bekommt alle Rechte. Weitere Personen lädst du danach ein oder bindest Entra ID an.</p>
      <ErrorNote error={error} />
      <form onSubmit={submit} className="form">
        <Field label="Organisation" required><Input value={f.orgName} onChange={set("orgName")} placeholder="z. B. Muster GmbH" autoFocus /></Field>
        <Field label="Dein Name" required><Input value={f.name} onChange={set("name")} autoComplete="name" /></Field>
        <Field label="E-Mail-Adresse" required><Input type="email" value={f.email} onChange={set("email")} autoComplete="username" /></Field>
        <Field label="Passwort" required hint="Mindestens 10 Zeichen"><Input type="password" minLength={10} value={f.password} onChange={set("password")} autoComplete="new-password" /></Field>
        <Field label="Passwort wiederholen" required><Input type="password" value={f.password2} onChange={set("password2")} autoComplete="new-password" /></Field>
        <Button appearance="primary" size="large" type="submit" disabled={busy}>{busy ? "Richte ein …" : "Einrichten"}</Button>
      </form>
    </AuthFrame>
  );
}

export function OpenShare({ token }: { token: string }) {
  const { reload } = useSession();
  const [error, setError] = useState<string>();
  /** Link mit Passwort: Abfrage zeigen (Fehlermeldung erst nach einem Versuch) */
  const [ask, setAsk] = useState<{ tried: boolean }>();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  // ?embed=1 und ?present= bleiben erhalten (Einbettung, Prototyp-Link)
  const keep = new URLSearchParams([...new URLSearchParams(location.search)].filter(([k]) => k === "embed" || k === "present" || k === "page"));
  const open = useCallback(async (pw?: string) => {
    setBusy(true);
    try {
      const r = await api.openShare(token, pw, keep.get("embed") === "1");
      await reload();
      const target = `/file/${r.fileId}${keep.size ? `?${keep}` : ""}`;
      history.replaceState(null, "", target); navigate(target);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setAsk({ tried: !!pw }); setError(pw ? e.message : undefined); }
      else setError((e as Error).message);
    } finally { setBusy(false); }
  }, [token, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void open(); }, [open]);
  if (ask) return (
    <AuthFrame title="Passwort für diesen Link">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void open(password); }}>
        <ErrorNote error={error} />
        <Field label="Passwort" required><Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} autoComplete="current-password" autoFocus /></Field>
        <Button appearance="primary" type="submit" disabled={busy || !password}>{busy ? "Prüfe …" : "Öffnen"}</Button>
      </form>
    </AuthFrame>
  );
  return error
    ? <AuthFrame title="Link nicht verfügbar"><ErrorNote error={error} /><Button onClick={() => navigate("/")}>Zur Startseite</Button></AuthFrame>
    : <div className="center"><Spinner label="Öffne Freigabe …" labelPosition="below" /></div>;
}

const SCOPE_LABEL: Record<string, string> = { read: "Dateien, Seiten, Ebenen, Variablen und Kommentare lesen, die du sehen darfst", write: "In deinem Namen kommentieren, Entwicklungsstatus setzen, Code verknüpfen und Versionen hochladen – soweit deine Rolle es erlaubt" };

/** OAuth-Zustimmung: Ein MCP-Client (Claude Code, Cursor …) möchte in deinem Namen auf Moqli zugreifen. */
export function OAuthConsent() {
  const query = location.search;
  const params = Object.fromEntries(new URLSearchParams(query));
  const [req, setReq] = useState<import("./api.ts").OAuthRequest>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.oauthRequest(query).then(setReq).catch((e: Error) => setError(e.message)); }, [query]);

  const decide = async (approve: boolean) => {
    setBusy(true);
    await attempt(async () => { const r = await api.oauthDecide(params, approve); location.assign(r.redirect); }, setError);
    setBusy(false);
  };

  return (
    <AuthFrame title="Zugriff erlauben?">
      <ErrorNote error={error} />
      {!req && !error && <Spinner />}
      {req && (
        <div className="form consent">
          <p><strong>{req.client.name}</strong> möchte als <strong>{req.user?.name}</strong> ({req.user?.email}) auf Moqli zugreifen.</p>
          <ul>{req.scopes.map((s) => <li key={s}>{SCOPE_LABEL[s] ?? s}</li>)}</ul>
          <p className="hint">Nach der Zustimmung geht es zurück zu <code>{req.client.redirectHost}</code>. Erlaube den Zugriff nur, wenn du die Verbindung gerade selbst gestartet hast. Widerrufen kannst du ihn jederzeit unter Konto → Zugriffstokens.</p>
          <div className="row-form">
            <Button appearance="primary" disabled={busy} onClick={() => void decide(true)}>Erlauben</Button>
            <Button disabled={busy} onClick={() => void decide(false)}>Ablehnen</Button>
          </div>
        </div>
      )}
    </AuthFrame>
  );
}
