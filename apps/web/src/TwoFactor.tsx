/**
 * Zwei-Faktor-Anmeldung (Welle 15.1): Abschnitt im Konto, zweiter Schritt beim Anmelden und die Einrichtung,
 * wenn die Organisation 2FA verlangt.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Checkbox, Field, Input } from "@fluentui/react-components";
import { ArrowDownloadRegular, CopyRegular, KeyRegular, PhoneRegular } from "@fluentui/react-icons";
import { api } from "./api.ts";
import { QrCode } from "./QrCode.tsx";
import { useSession } from "./session.tsx";
import { groupSecret, mfaApi, passkeyError, passkeysSupported, recoveryText, type Confirm, type MfaChallenge, type MfaStatus } from "./twofactor.ts";
import { attempt, ErrorNote, fmtDate, Modal, Note, notify } from "./ui.tsx";
import "./admin.css";

/** Name für einen neuen Passkey aus dem Gerät raten (änderbar) */
function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Passkey";
}

// ---- Konto: Abschnitt „Zwei-Faktor-Anmeldung“ ----

export function TwoFactorSection({ onChanged }: { onChanged?: () => void }) {
  const { me, reload: reloadSession } = useSession();
  const [st, setSt] = useState<MfaStatus>();
  const [error, setError] = useState<string>();
  const [setupApp, setSetupApp] = useState(false);
  const [codes, setCodes] = useState<string[]>();
  /** Bestätigung mit Passwort oder Code für eine Aktion */
  const [confirmFor, setConfirmFor] = useState<{ title: string; action: string; run(c: Confirm): Promise<void> }>();
  const [removePw, setRemovePw] = useState(false);
  const [pkName, setPkName] = useState(guessDeviceName);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => mfaApi.status().then(setSt).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  /** Neue Codes zuerst zeigen; erst danach weitermelden (die Pflicht-Seite verschwindet sonst mitsamt Codes) */
  const changed = async (newCodes?: string[] | null) => { await reload(); if (newCodes) setCodes(newCodes); else onChanged?.(); };
  const [renameFor, setRenameFor] = useState<{ id: string; name: string }>();

  if (!st) return <ErrorNote error={error} />;
  if (!st.hasPassword && st.sso) {
    return <p className="hint">Du meldest dich über SSO an{me.identities?.length ? ` (${me.identities.join(", ")})` : ""}. Die Mehr-Faktor-Anmeldung übernimmt dort der Anmeldedienst deiner Organisation.</p>;
  }
  const last = (method: "totp" | "passkey") => st.required && (method === "totp" ? st.passkeys.length === 0 : !st.totp && st.passkeys.length === 1);
  /** Konto ohne Passwort (Welle 17.3): der letzte auffindbare Passkey ist der einzige Weg hinein */
  const lastLogin = (id: string) => !st.hasPassword && !st.sso && !st.passkeys.some((p) => p.id !== id && p.discoverable);

  const addPasskey = async () => {
    setBusy(true); setError(undefined);
    try {
      const r = await mfaApi.passkeyAdd(pkName.trim() || "Passkey");
      notify("Passkey hinzugefügt");
      await changed(r.recoveryCodes);
    } catch (e) { setError(passkeyError(e)); }
    setBusy(false);
  };

  return (
    <div className="twofactor form narrow">
      <div className="twofactor-state">
        {st.enabled ? <Badge appearance="tint" color="success">Aktiv</Badge> : <Badge appearance="tint" color="informative">Aus</Badge>}
        {st.required && <Badge appearance="outline" color="warning">Von deiner Organisation verlangt</Badge>}
      </div>
      <p className="hint">{st.hasPassword
        ? "Nach dem Passwort fragt Moqli einen zweiten Nachweis ab: einen Code aus einer Authenticator-App oder einen Passkey (Touch ID, Windows Hello, Sicherheitsschlüssel). Mit einem neuen Passkey meldest du dich auch ganz ohne Passwort an."
        : "Du meldest dich mit einem Passkey an (Touch ID, Windows Hello, Sicherheitsschlüssel) – er ersetzt Passwort und zweiten Faktor."}</p>
      <ErrorNote error={error} />

      <div className="twofactor-row">
        <PhoneRegular className="twofactor-icon" />
        <div className="twofactor-text">
          <strong>Authenticator-App</strong>
          <small className="muted">{st.totp ? "Eingerichtet" : "Microsoft Authenticator, Google Authenticator, 1Password, Bitwarden …"}</small>
        </div>
        {st.totp
          ? <Button size="small" disabled={last("totp")} title={last("totp") ? "Deine Organisation verlangt 2FA – richte zuerst einen Passkey ein" : undefined}
              onClick={() => setConfirmFor({ title: "Authenticator-App abschalten", action: "Abschalten", run: async (c) => { await mfaApi.totpDisable(c); notify("Authenticator-App abgeschaltet"); await changed(); } })}>Abschalten</Button>
          : <Button size="small" appearance="primary" onClick={() => setSetupApp(true)}>Einrichten</Button>}
      </div>

      <div className="twofactor-row">
        <KeyRegular className="twofactor-icon" />
        <div className="twofactor-text">
          <strong>Passkeys</strong>
          <small className="muted">{passkeysSupported() ? "Mit Fingerabdruck, Gesicht, PIN oder Sicherheitsschlüssel bestätigen" : "Dieser Browser bzw. diese Adresse unterstützt keine Passkeys (nur https oder localhost)."}</small>
        </div>
      </div>
      {st.passkeys.length > 0 && (
        <table className="table twofactor-keys">
          <thead><tr><th>Name</th><th>Hinzugefügt</th><th>Zuletzt genutzt</th><th /></tr></thead>
          <tbody>
            {st.passkeys.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.name}{p.backedUp && <small className="muted"> · synchronisiert</small>}
                  <br />
                  {p.discoverable
                    ? <small className="muted" title="Auf der Anmeldeseite „Mit Passkey anmelden“ – ersetzt Passwort und zweiten Faktor">Anmeldung ohne Passwort</small>
                    : <small className="muted" title="Dieser Passkey ist auf dem Gerät nicht auffindbar gespeichert und gilt nur nach dem Passwort. Für die Anmeldung ohne Passwort neu hinzufügen.">Nur zweiter Faktor</small>}
                </td>
                <td>{fmtDate(p.createdAt)}</td>
                <td>{fmtDate(p.lastUsedAt)}</td>
                <td className="ta-right nowrap">
                  <Button size="small" appearance="subtle" onClick={() => setRenameFor({ id: p.id, name: p.name })}>Umbenennen</Button>
                  <Button size="small" appearance="subtle" disabled={last("passkey") || lastLogin(p.id)}
                    title={last("passkey") ? "Deine Organisation verlangt 2FA – richte zuerst einen anderen Faktor ein" : lastLogin(p.id) ? "Ohne Passwort ist das dein letzter Passkey für die Anmeldung – lege zuerst ein Passwort fest" : undefined}
                    onClick={() => setConfirmFor({ title: `Passkey „${p.name}“ entfernen`, action: "Entfernen", run: async (c) => { await mfaApi.passkeyRemove(p.id, c); notify("Passkey entfernt"); await changed(); } })}>Entfernen</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {passkeysSupported() && (
        <form className="row-form" onSubmit={(e) => { e.preventDefault(); void addPasskey(); }}>
          <Input value={pkName} onChange={(_, d) => setPkName(d.value)} aria-label="Name des Passkeys" maxLength={60} />
          <Button type="submit" disabled={busy}>{busy ? "Warte auf Gerät …" : "Passkey hinzufügen"}</Button>
        </form>
      )}

      {!st.sso && st.localLogin && (st.hasPassword ? st.passwordless : true) && (
        <div className="twofactor-row">
          <div className="twofactor-text">
            <strong>Passwort</strong>
            <small className="muted">{st.hasPassword
              ? "Du kannst dich schon mit Passkey anmelden. Ohne Passwort gibt es nichts mehr, das sich erraten oder abfangen lässt."
              : "Kein Passwort – du meldest dich mit Passkey an. Unter „Passwort festlegen“ kannst du wieder eins vergeben."}</small>
          </div>
          {st.hasPassword && <Button size="small" disabled={!passkeysSupported()} onClick={() => setRemovePw(true)}>Passwort entfernen …</Button>}
        </div>
      )}

      {st.enabled && (
        <div className="twofactor-row">
          <div className="twofactor-text">
            <strong>Wiederherstellungscodes</strong>
            <small className="muted">{st.recoveryLeft} von 10 übrig – für den Fall, dass Telefon oder Passkey nicht greifbar sind.</small>
          </div>
          <Button size="small" onClick={() => setConfirmFor({ title: "Neue Wiederherstellungscodes", action: "Neue Codes erzeugen", run: async (c) => { const r = await mfaApi.recovery(c); setCodes(r.recoveryCodes); await reload(); } })}>Neue Codes</Button>
        </div>
      )}

      {setupApp && <TotpSetup onClose={() => setSetupApp(false)} onDone={async (c) => { setSetupApp(false); notify("Authenticator-App eingerichtet"); await changed(c); }} />}
      {codes && <RecoveryCodes codes={codes} onClose={() => { setCodes(undefined); onChanged?.(); }} />}
      {renameFor && <RenamePasskey {...renameFor} onClose={() => setRenameFor(undefined)} onSaved={async () => { setRenameFor(undefined); await reload(); }} />}
      {confirmFor && <ConfirmSecret {...confirmFor} hasTotp={st.totp} hasPassword={st.hasPassword} hasPasskey={st.passkeys.length > 0} onClose={() => setConfirmFor(undefined)} />}
      {removePw && <RemovePassword onClose={() => setRemovePw(false)} onDone={async () => { setRemovePw(false); notify("Passwort entfernt"); await reload(); await reloadSession(); }} />}
    </div>
  );
}

function RenamePasskey({ id, name, onClose, onSaved }: { id: string; name: string; onClose(): void; onSaved(): void }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string>();
  return (
    <Modal title="Passkey umbenennen" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => mfaApi.passkeyRename(id, value.trim()), setError)) onSaved(); }}>
        <ErrorNote error={error} />
        <Field label="Name"><Input value={value} onChange={(_, d) => setValue(d.value)} maxLength={60} autoFocus /></Field>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit" disabled={!value.trim()}>Speichern</Button></div>
      </form>
    </Modal>
  );
}

/** Einrichten der Authenticator-App: QR-Code, Geheimnis zum Abtippen, erster Code */
function TotpSetup({ onClose, onDone }: { onClose(): void; onDone(codes: string[] | null): void }) {
  const [data, setData] = useState<{ secret: string; uri: string }>();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { mfaApi.totpBegin().then(setData).catch((e: Error) => setError(e.message)); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    await attempt(async () => { const r = await mfaApi.totpConfirm(code); onDone(r.recoveryCodes); }, setError);
    setBusy(false);
  };
  return (
    <Modal title="Authenticator-App einrichten" onClose={onClose}>
      <form className="form totp-setup" onSubmit={submit}>
        <ErrorNote error={error} />
        <p>1. Scanne den QR-Code mit deiner Authenticator-App.</p>
        {data && <div className="totp-qr"><QrCode value={data.uri} size={180} label="QR-Code für die Authenticator-App" /></div>}
        {data && (
          <p className="hint">Scannen geht nicht? Schlüssel von Hand eingeben:{" "}
            <code className="totp-secret">{groupSecret(data.secret)}</code>{" "}
            <Button size="small" appearance="subtle" icon={<CopyRegular />} aria-label="Schlüssel kopieren" onClick={() => void navigator.clipboard.writeText(data.secret).then(() => notify("Schlüssel kopiert"))} />
          </p>
        )}
        <Field label="2. Code aus der App eingeben">
          <Input value={code} onChange={(_, d) => setCode(d.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123456" autoFocus />
        </Field>
        <div className="buttons">
          <Button onClick={onClose}>Abbrechen</Button>
          <Button appearance="primary" type="submit" disabled={busy || !data || code.replace(/\s/g, "").length < 6}>Bestätigen</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Wiederherstellungscodes – nur jetzt sichtbar */
export function RecoveryCodes({ codes, onClose }: { codes: string[]; onClose(): void }) {
  const { me } = useSession();
  const [saved, setSaved] = useState(false);
  const text = recoveryText(codes, me.user?.email ?? "", location.host);
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = "moqli-wiederherstellungscodes.txt"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaved(true);
  };
  return (
    <Modal title="Wiederherstellungscodes" onClose={() => { if (saved) onClose(); }}>
      <div className="form">
        <Note intent="warning">Diese Codes werden nur jetzt angezeigt. Bewahre sie sicher auf (Passwort-Manager, Ausdruck). Jeder Code gilt einmal, wenn App oder Passkey nicht verfügbar sind.</Note>
        <ul className="recovery-codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
        <div className="row-form">
          <Button icon={<CopyRegular />} onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => { setSaved(true); notify("Codes kopiert"); })}>Kopieren</Button>
          <Button icon={<ArrowDownloadRegular />} onClick={download}>Herunterladen</Button>
        </div>
        <Checkbox checked={saved} onChange={(_, d) => setSaved(!!d.checked)} label="Ich habe die Codes sicher aufbewahrt" />
        <div className="buttons"><Button appearance="primary" disabled={!saved} onClick={onClose}>Fertig</Button></div>
      </div>
    </Modal>
  );
}

/** Mit Passwort, Code oder Passkey (Welle 17.3) bestätigen */
function ConfirmSecret({ title, action, run, hasTotp, hasPassword, hasPasskey, onClose }: {
  title: string; action: string; run(c: Confirm): Promise<void>; hasTotp: boolean; hasPassword: boolean; hasPasskey: boolean; onClose(): void;
}) {
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const label = [hasPassword && "Passwort", hasTotp ? "Code aus der App" : "Wiederherstellungscode"].filter(Boolean).join(" oder ");
  const withPasskey = async () => {
    setBusy(true); setError(undefined);
    try { await run(await mfaApi.reauthPasskey()); onClose(); return; } catch (e) { setError(passkeyError(e)); }
    setBusy(false);
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (await attempt(() => run({ confirm: secret }), setError)) onClose(); setBusy(false); }}>
        <ErrorNote error={error} />
        {hasPasskey && passkeysSupported() && (
          <>
            <Button icon={<KeyRegular />} disabled={busy} onClick={() => void withPasskey()}>Mit Passkey bestätigen</Button>
            <div className="divider"><span>oder</span></div>
          </>
        )}
        <Field label={label.charAt(0).toUpperCase() + label.slice(1)}>
          <Input type="password" value={secret} onChange={(_, d) => setSecret(d.value)} autoComplete={hasPassword ? "current-password" : "one-time-code"} autoFocus />
        </Field>
        <div className="buttons">
          <Button onClick={onClose}>Abbrechen</Button>
          <Button appearance="primary" type="submit" disabled={busy || !secret}>{action}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Passwort entfernen (Welle 17.3): Bestätigung mit einem auffindbaren Passkey – beweist, dass die Anmeldung ohne Passwort klappt */
function RemovePassword({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true); setError(undefined);
    try { await mfaApi.removePassword(); onDone(); return; } catch (e) { setError(passkeyError(e)); }
    setBusy(false);
  };
  return (
    <Modal title="Passwort entfernen?" onClose={onClose}>
      <div className="form">
        <ErrorNote error={error} />
        <p>Danach meldest du dich nur noch mit einem Passkey an. Bestätige mit einem Passkey, der die Anmeldung ohne Passwort kann – so ist sicher, dass du hineinkommst.</p>
        <Note intent="warning">Behalte mindestens einen Passkey, der auf mehreren Geräten synchronisiert wird (iCloud-Schlüsselbund, Google-Passwortmanager, 1Password …), oder einen zweiten. Ein neues Passwort kannst du jederzeit wieder festlegen.</Note>
        <div className="buttons">
          <Button onClick={onClose}>Abbrechen</Button>
          <Button appearance="primary" icon={<KeyRegular />} disabled={busy} onClick={() => void remove()}>{busy ? "Warte auf Gerät …" : "Mit Passkey bestätigen und entfernen"}</Button>
        </div>
      </div>
    </Modal>
  );
}

// ---- Anmeldung: zweiter Schritt ----

export function SecondFactor({ challenge, onDone, onBack }: { challenge: MfaChallenge; onDone(): void; onBack(): void }) {
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(!challenge.totp && !challenge.passkey);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const passkey = async () => {
    setBusy(true); setError(undefined);
    try { await mfaApi.loginPasskey(challenge.ticket); onDone(); } catch (e) { setError(passkeyError(e)); }
    setBusy(false);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    const ok = await attempt(async () => {
      const r = await mfaApi.loginCode(challenge.ticket, code);
      if (r.recovery !== undefined) notify(`Wiederherstellungscode verbraucht – noch ${r.recovery} übrig.${r.recovery < 3 ? " Erzeuge unter Konto neue Codes." : ""}`, r.recovery < 3 ? "error" : "info");
    }, setError);
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <>
      <ErrorNote error={error} />
      {challenge.passkey && passkeysSupported() && !useRecovery && (
        <Button appearance={challenge.totp ? "secondary" : "primary"} size="large" icon={<KeyRegular />} disabled={busy} onClick={() => void passkey()}>Mit Passkey bestätigen</Button>
      )}
      {challenge.passkey && challenge.totp && !useRecovery && <div className="divider"><span>oder</span></div>}
      {(challenge.totp || useRecovery) && (
        <form onSubmit={submit} className="form">
          <Field label={useRecovery ? "Wiederherstellungscode" : "Code aus der Authenticator-App"} hint={useRecovery ? "Jeder Code gilt einmal (Form abcd-efgh)." : undefined}>
            <Input value={code} onChange={(_, d) => setCode(d.value)} autoComplete="one-time-code" inputMode={useRecovery ? "text" : "numeric"} maxLength={useRecovery ? 12 : 7} placeholder={useRecovery ? "abcd-efgh" : "123456"} autoFocus />
          </Field>
          <Button appearance="primary" size="large" type="submit" disabled={busy || !code.trim()}>{busy ? "Prüfe …" : "Bestätigen"}</Button>
        </form>
      )}
      <p className="hint twofactor-links">
        {challenge.recovery && <button type="button" className="link-button" onClick={() => { setUseRecovery(!useRecovery); setCode(""); setError(undefined); }}>{useRecovery ? "Zurück zur App bzw. zum Passkey" : "Wiederherstellungscode verwenden"}</button>}
        {challenge.recovery && " · "}
        <button type="button" className="link-button" onClick={onBack}>Andere Anmeldung</button>
      </p>
    </>
  );
}

// ---- Pflicht der Organisation: erst einrichten ----

export function MfaSetupRequired() {
  const { me, reload } = useSession();
  return (
    <div className="auth">
      <div className="auth-card wide">
        <div className="auth-brand"><img className="logo-img" src="/icon-64.png" alt="" /><strong>Moqli</strong></div>
        <h1>Zwei-Faktor-Anmeldung einrichten</h1>
        <p className="muted">Deine Organisation verlangt für Konten mit Passwort einen zweiten Nachweis. Richte eine Authenticator-App oder einen Passkey ein, danach geht es weiter.</p>
        <TwoFactorSection onChanged={() => void reload()} />
        <p className="hint twofactor-links">Angemeldet als {me.user?.email}. <button type="button" className="link-button" onClick={async () => { const r = await api.logout(); if (r.redirect) location.assign(r.redirect); else await reload(); }}>Abmelden</button></p>
      </div>
    </div>
  );
}

/** IP-Sperre einer Organisation: von dieser Adresse aus ist nur Abmelden möglich (der Server sperrt alles andere) */
export function IpBlocked({ org, ip }: { org: string; ip: string }) {
  const { me, reload } = useSession();
  return (
    <div className="auth">
      <div className="auth-card wide">
        <div className="auth-brand"><img className="logo-img" src="/icon-64.png" alt="" /><strong>Moqli</strong></div>
        <h1>Zugriff nur aus dem Firmennetz</h1>
        <p className="muted">Die Organisation „{org}“ erlaubt den Zugriff nur aus bestimmten Netzen. Deine Adresse {ip} gehört nicht dazu.</p>
        <p>Verbinde dich über das Firmennetz oder VPN und lade die Seite dann neu. Passt die Freigabe nicht, wende dich an die Administration deiner Organisation.</p>
        <div className="buttons"><button type="button" className="link-button" onClick={() => void reload()}>Erneut prüfen</button></div>
        <p className="hint twofactor-links">Angemeldet als {me.user?.email}. <button type="button" className="link-button" onClick={async () => { const r = await api.logout(); if (r.redirect) location.assign(r.redirect); else await reload(); }}>Abmelden</button></p>
      </div>
    </div>
  );
}
