/**
 * Verwaltung › Sicherheit › Anmeldedienste (Welle 15.2): OIDC-Einstellungen schreibgeschützt, Geheimnisse maskiert.
 * Geändert wird über die Umgebungsvariablen des Servers.
 */
import { useEffect, useState } from "react";
import { Badge, Button } from "@fluentui/react-components";
import { CopyRegular } from "@fluentui/react-icons";
import { request } from "./api.ts";
import { ErrorNote, Note, notify } from "./ui.tsx";
import "./admin.css";

export interface AuthProviderInfo {
  id: string; name: string; issuer: string; clientId: string; clientSecret: string | null; scopes: string[];
  redirectUri: string; backchannelLogoutUri: string; postLogoutRedirectUri: string; discoveryUrl: string | null;
  autoCreate: boolean; defaultOrgRole: "member" | "guest"; groupsClaim: string; logout: boolean; authParams: Record<string, string>; envPrefix: string;
}
export interface AuthConfigInfo { publicUrl: string | null; localLogin: boolean; sessionDays: number; oidcAllowInsecure: boolean; secretKey: boolean; providers: AuthProviderInfo[] }

function Row({ label, value, copy, mono = true }: { label: string; value: React.ReactNode; copy?: string; mono?: boolean }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {mono ? <code>{value}</code> : value}
        {copy && <Button size="small" appearance="subtle" icon={<CopyRegular />} aria-label={`${label} kopieren`} title="Kopieren" onClick={() => void navigator.clipboard.writeText(copy).then(() => notify(`${label} kopiert`))} />}
      </dd>
    </>
  );
}

export function AuthConfigView({ orgId }: { orgId: string }) {
  const [c, setC] = useState<AuthConfigInfo>();
  const [error, setError] = useState<string>();
  useEffect(() => { request<AuthConfigInfo>("GET", `/api/orgs/${orgId}/auth-config`).then(setC).catch((e: Error) => setError(e.message)); }, [orgId]);
  if (!c) return <ErrorNote error={error} />;
  return (
    <div className="auth-config">
      <Note>Nur zur Ansicht. Geändert werden die Anmeldedienste über die Umgebungsvariablen des Servers (<code>MOQLI_OIDC</code>, <code>MOQLI_OIDC_&lt;ID&gt;_…</code>) und einen Neustart. Geheimnisse werden nie angezeigt.</Note>
      <section>
        <h3>Allgemein</h3>
        <dl className="config-list">
          <Row label="Öffentliche Adresse" value={c.publicUrl ?? "nicht gesetzt (MOQLI_PUBLIC_URL) – Adressen unten aus dieser Anfrage"} mono={!!c.publicUrl} />
          <Row label="Anmeldung mit Passwort" value={c.localLogin ? "erlaubt" : "abgeschaltet"} mono={false} />
          <Row label="Sitzungsdauer" value={`${c.sessionDays} Tage`} mono={false} />
          <Row label="Geheimnisse versiegelt" value={c.secretKey ? "ja (MOQLI_SECRET_KEY gesetzt)" : "nein – MOQLI_SECRET_KEY setzen, damit TOTP-Geheimnisse und API-Schlüssel verschlüsselt gespeichert werden"} mono={false} />
          {c.oidcAllowInsecure && <Row label="Unsichere Anbieter" value={<Badge color="warning" appearance="tint">http erlaubt (MOQLI_OIDC_ALLOW_INSECURE)</Badge>} mono={false} />}
        </dl>
        <p className="hint">Die Zwei-Faktor-Anmeldung lokaler Konten steht unter „Richtlinien“; bei SSO übernimmt der Anmeldedienst die MFA.</p>
      </section>
      {c.providers.length === 0 && <p className="muted">Kein Anmeldedienst (OIDC) eingerichtet. Personen melden sich mit Passwort an.</p>}
      {c.providers.map((p) => (
        <section key={p.id}>
          <h3>{p.name} <small className="muted">({p.id})</small></h3>
          <dl className="config-list">
            <Row label="Issuer" value={p.issuer} copy={p.issuer} />
            <Row label="Client-ID" value={p.clientId} copy={p.clientId} />
            <Row label="Client-Secret" value={p.clientSecret ? <span title="gesetzt, wird nicht angezeigt">{p.clientSecret} <small className="muted">(gesetzt)</small></span> : <span className="muted">keins (öffentlicher Client mit PKCE)</span>} mono={false} />
            <Row label="Scopes" value={p.scopes.join(" ")} />
            <Row label="Redirect-URI" value={p.redirectUri} copy={p.redirectUri} />
            <Row label="Back-Channel-Logout" value={p.backchannelLogoutUri} copy={p.backchannelLogoutUri} />
            <Row label="Nach dem Abmelden" value={p.postLogoutRedirectUri} copy={p.postLogoutRedirectUri} />
            {p.discoveryUrl && <Row label="Discovery (intern)" value={p.discoveryUrl} />}
            <Row label="Neue Personen" value={p.autoCreate ? `automatisch anlegen als ${p.defaultOrgRole === "guest" ? "Gast" : "Mitglied"}` : "nur bereits eingeladene E-Mail-Adressen"} mono={false} />
            <Row label="Gruppen-Claim" value={p.groupsClaim} />
            <Row label="Abmelden beim Anbieter" value={p.logout ? "ja" : "nein"} mono={false} />
            {Object.keys(p.authParams).length > 0 && <Row label="Zusätzliche Parameter" value={new URLSearchParams(p.authParams).toString()} />}
          </dl>
          <p className="hint">Variablen: <code>{p.envPrefix}ISSUER</code>, <code>{p.envPrefix}CLIENT_ID</code>, <code>{p.envPrefix}CLIENT_SECRET</code>, <code>{p.envPrefix}SCOPES</code> …</p>
        </section>
      ))}
    </div>
  );
}
