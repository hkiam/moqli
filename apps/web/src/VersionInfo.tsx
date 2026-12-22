/**
 * Versionsanzeige für Admins (Seitenleiste): Stand des Servers und der Web-App. Passt die geladene Web-App nach einem
 * Einspielen nicht mehr zum Server, bietet sie das Neuladen an.
 */
import { useEffect, useState } from "react";
import { Tooltip } from "@fluentui/react-components";
import { api, type ServerVersion } from "./api.ts";
import { notify } from "./ui.tsx";

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "–");

export function VersionInfo() {
  const [v, setV] = useState<ServerVersion>();
  useEffect(() => { api.version().then(setV).catch(() => {}); }, []);
  if (!v) return null;
  const web = __MOQLI_COMMIT__;
  // nur mit festem Stand (Einspielen) vergleichen; in der Entwicklung ändert sich git laufend
  const stale = v.source === "build-info" && !!web && !!v.commit && web !== v.commit;
  const label = v.commit ? `${v.commit.slice(0, 7)}${v.dirty ? "+" : ""}` : "unbekannt";
  const details = [
    `Server: ${v.commit ?? "unbekannt"}${v.dirty ? " (mit lokalen Änderungen)" : ""}`,
    `Stand vom ${date(v.commitDate)}${v.subject ? ` – ${v.subject}` : ""}`,
    `Web-App: ${web || "unbekannt"}`,
    `Datenbankschema v${v.schema}`,
    `${v.builtAt ? `Gebaut ${date(v.builtAt)} · ` : ""}Server gestartet ${date(v.startedAt)}`,
  ].join("\n");
  return (
    <div className="version-info">
      <Tooltip content={<span style={{ whiteSpace: "pre-line" }}>{details}</span>} relationship="description">
        <button type="button" className="version-chip" aria-label={`Version ${label}, Details kopieren`}
          onClick={() => { void navigator.clipboard?.writeText(details).then(() => notify("Versionsangaben kopiert"), () => {}); }}>
          Version {label} · {v.commitDate ? new Date(v.commitDate).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "–"}
        </button>
      </Tooltip>
      {stale && <button type="button" className="version-stale" onClick={() => location.reload()}>Neue Version – neu laden</button>}
    </div>
  );
}
