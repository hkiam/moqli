/** Eigene Sitzungen und Geräte in den Kontoeinstellungen (Welle 15.3): einzelne Sitzung oder alle anderen abmelden. */
import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@fluentui/react-components";
import { DesktopRegular, PhoneRegular, TabletRegular } from "@fluentui/react-icons";
import { api, type OwnSession } from "./api.ts";
import { describeUserAgent } from "./admin15.ts";
import { attempt, confirmAction, ErrorNote, fmtDate, notify, relTime } from "./ui.tsx";

const ICON = { desktop: <DesktopRegular />, mobile: <PhoneRegular />, tablet: <TabletRegular />, other: <DesktopRegular /> };

export function SessionsSection() {
  const [sessions, setSessions] = useState<OwnSession[]>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.sessions().then(setSessions).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  const others = sessions?.filter((s) => !s.current).length ?? 0;

  return (
    <section id="sitzungen">
      <div className="section-head">
        <h2>Sitzungen und Geräte</h2>
        <Button disabled={!others} onClick={() => void attempt(async () => {
          if (!(await confirmAction({ title: "Alle anderen Sitzungen abmelden?", body: `${others} ${others === 1 ? "Sitzung wird" : "Sitzungen werden"} sofort beendet. Diese Sitzung bleibt angemeldet.`, confirm: "Abmelden", danger: true }))) return;
          const r = await api.endOtherSessions();
          notify(r.ended === 1 ? "1 Sitzung abgemeldet" : `${r.ended} Sitzungen abgemeldet`);
          await reload();
        }, setError)}>Alle anderen abmelden</Button>
      </div>
      <p className="hint">Wo dein Konto gerade angemeldet ist. Unbekannte Geräte abmelden und das Passwort ändern. Die IP-Adresse wird nur gekürzt gespeichert.</p>
      <ErrorNote error={error} />
      <table className="table sessions">
        <thead><tr><th>Gerät</th><th>IP-Adresse (grob)</th><th>Zuletzt aktiv</th><th>Angemeldet seit</th><th /></tr></thead>
        <tbody>
          {sessions?.map((s) => {
            const d = describeUserAgent(s.userAgent);
            return (
              <tr key={s.id}>
                <td>
                  <span className="person" title={s.userAgent ?? undefined}>{ICON[d.kind]} <span>{d.label}</span>
                    {s.current && <Badge appearance="tint" color="brand" size="small" className="ml">Diese Sitzung</Badge>}
                    {s.sso && <Badge appearance="outline" size="small" className="ml" title={`Angemeldet über ${s.sso}`}>SSO</Badge>}
                  </span>
                </td>
                <td><small>{s.ip ?? "–"}</small></td>
                <td><small title={fmtDate(s.lastActiveAt)}>{s.current ? "jetzt" : relTime(s.lastActiveAt)}</small></td>
                <td><small>{fmtDate(s.createdAt)}</small></td>
                <td className="ta-right">
                  {!s.current && <Button size="small" appearance="subtle" onClick={() => void attempt(async () => {
                    if (!(await confirmAction({ title: `Sitzung „${d.label}“ abmelden?`, body: "Das Gerät muss sich neu anmelden.", confirm: "Abmelden", danger: true }))) return;
                    await api.endSession(s.id); notify("Sitzung abgemeldet"); await reload();
                  }, setError)}>Abmelden</Button>}
                </td>
              </tr>
            );
          })}
          {sessions?.length === 0 && <tr><td colSpan={5} className="muted">Keine Sitzungen.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
