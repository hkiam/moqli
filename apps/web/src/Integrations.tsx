/**
 * Verwaltung → Integrationen (docs/15): Ticketsysteme, Chats und Automationen als Plugins für die Organisation
 * aktivieren. Projekte richten danach unter Projekteinstellungen → Webhooks ihre Verbindungen ein.
 */
import { useCallback, useEffect, useState } from "react";
import { Badge, Spinner, Switch } from "@fluentui/react-components";
import { PlugConnectedRegular } from "@fluentui/react-icons";
import { api, type Integration } from "./api.ts";
import { attempt, confirmAction, ErrorNote, notify } from "./ui.tsx";

const GROUPS: [Integration["category"], string, string][] = [
  ["tickets", "Ticketsysteme", "Freigaben werden zu Tickets, Anforderungen an Frames lassen sich als Ticket anlegen, verknüpfen und abgleichen."],
  ["tests", "Testmanagement", "Testfälle zu Anforderungen an Frames anlegen (Abnahmekriterien als Schritte, Soll-Bild als Anhang), verknüpfen und das letzte Ergebnis am Frame zeigen."],
  ["chat", "Chat", "Versionen, Dev-Status, Kommentare und Freigaben als Nachricht in einem Kanal."],
  ["automation", "Automation", "Design-Ereignisse starten Abläufe, etwa einen Coding-Agenten."],
  ["export", "Code-Export", "Weitere Code-Ziele neben React, SwiftUI und Compose: im Prüfen-Tab des Editors und für Agenten (generate_code mit target)."],
];
const CAPABILITY: Record<string, string> = { reviews: "Freigaben als Tickets", issues: "Tickets zu Anforderungen", notify: "Benachrichtigungen", repository: "Code-Repository", codeExport: "Code-Ziel", tests: "Testfälle zu Anforderungen" };

export function IntegrationsAdmin({ orgId }: { orgId: string }) {
  const [list, setList] = useState<Integration[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const reload = useCallback(() => void attempt(async () => setList(await api.orgIntegrations(orgId)), setError), [orgId]);
  useEffect(reload, [reload]);

  const toggle = async (p: Integration, on: boolean) => {
    if (!on && p.inUse > 0 && !(await confirmAction({
      title: `${p.name} deaktivieren?`,
      body: `${p.inUse} Verbindung(en) in Projekten nutzen ${p.name}. Sie bleiben erhalten, werden aber nicht mehr beliefert, bis die Integration wieder aktiv ist.`,
      confirm: "Deaktivieren", danger: true,
    }))) return;
    setBusy(p.id);
    if (await attempt(async () => setList(await api.setIntegration(orgId, p.id, on)), setError)) notify(`${p.name} ${on ? "aktiviert" : "deaktiviert"}`, "success");
    setBusy(undefined);
  };

  return (
    <div className="form webhooks integrations">
      <h3><PlugConnectedRegular /> Integrationen</h3>
      <p className="hint">Fremdsysteme sind auswechselbare Plugins. Aktiviert wird nur, was die Organisation nutzt; Projekte richten die Verbindungen anschließend unter Projekteinstellungen → Webhooks ein. Ein Wechsel, etwa zu einem anderen Ticketsystem, braucht nur ein anderes aktives Plugin.</p>
      <ErrorNote error={error} />
      {!list && !error && <Spinner size="small" />}
      {list && GROUPS.map(([cat, title, hint]) => {
        const items = list.filter((p) => p.category === cat);
        if (!items.length) return null;
        return (
          <section key={cat} className="integration-group">
            <h4>{title}</h4>
            <p className="hint">{hint}</p>
            <ul className="integration-list">
              {items.map((p) => (
                <li key={p.id} className={p.enabled ? "on" : ""}>
                  <div className="integration-main">
                    <div className="integration-title">
                      <strong>{p.name}</strong>
                      {p.source === "extern" && <Badge appearance="outline" size="small" color="informative">Eigenes Plugin{p.version ? ` ${p.version}` : ""}</Badge>}
                      {p.inUse > 0 && <span className="muted small">{p.inUse} Verbindung{p.inUse === 1 ? "" : "en"}</span>}
                    </div>
                    <p className="small muted">{p.description}</p>
                    <div className="integration-caps">{p.capabilities.map((c) => <Badge key={c} appearance="tint" size="small">{c === "notify" && p.category === "automation" ? "Startet Workflows" : CAPABILITY[c] ?? c}</Badge>)}</div>
                  </div>
                  <Switch checked={p.enabled} disabled={busy === p.id} onChange={(_, d) => void toggle(p, d.checked)} label={p.enabled ? "Aktiv" : "Aus"} aria-label={`${p.name} aktivieren`} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="hint">Eigene Plugins (etwa für ein hauseigenes Ticketsystem) legt der Betrieb als Datei im Verzeichnis <code>MOQLI_PLUGIN_DIR</code> ab; sie erscheinen nach dem Neustart hier. Die Schnittstelle beschreibt docs/15.</p>
    </div>
  );
}
