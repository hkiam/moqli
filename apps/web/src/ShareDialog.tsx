/** Teilen: Personen einladen und sehen, wer Zugriff hat (AccessPanel), Link kopieren, Exportsperre, Freigabelinks ohne Konto. */
import { useCallback, useEffect, useState } from "react";
import { Button, Input, Select, Switch, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { CheckmarkRegular, CodeRegular, CopyRegular, LinkAddRegular, LinkRegular } from "@fluentui/react-icons";
import { FileAccessSection } from "./AccessPanel.tsx";
import { api, type FileMeta, type ShareLink } from "./api.ts";
import { attempt, confirmAction, ErrorNote, fmtDate, Modal, notify } from "./ui.tsx";

function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="row-form">
      <Input className="grow" value={value} readOnly aria-label={label} onFocus={(e) => e.target.select()} />
      <Button icon={done ? <CheckmarkRegular /> : <CopyRegular />} onClick={() => { void navigator.clipboard.writeText(value); setDone(true); notify("Link kopiert"); setTimeout(() => setDone(false), 1500); }}>
        {done ? "Kopiert" : "Kopieren"}
      </Button>
    </div>
  );
}

/** Einbettungscode (iframe) für Wikis, Tickets und Präsentationen: öffnet den Prototyp im Player */
export function embedCode(url: string) {
  const src = `${url}${url.includes("?") ? "&" : "?"}embed=1`;
  return `<iframe src="${src}" width="800" height="600" style="border:1px solid #ddd;border-radius:8px" allow="fullscreen; clipboard-write" allowfullscreen></iframe>`;
}
function EmbedField({ url }: { url: string }) {
  return <CopyField value={embedCode(url)} label="Einbettungscode" />;
}

/** Link bzw. Einbettungscode eines bestehenden Freigabelinks kopieren (Welle 13.4); ältere Links haben keine Adresse mehr */
function CopyExisting({ link }: { link: ShareLink }) {
  const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => notify(`${what} kopiert`), () => notify("Kopieren nicht möglich", "error"));
  if (!link.url) {
    return <Tooltip relationship="description" content="Vor dem Update angelegt: Moqli kennt nur den Fingerabdruck. Bei Bedarf neu erstellen und den alten widerrufen."><small className="muted">nicht mehr kopierbar</small></Tooltip>;
  }
  const url = link.url;
  return (
    <>
      <Tooltip content="Link kopieren" relationship="label"><Button size="small" appearance="subtle" icon={<LinkRegular />} onClick={() => copy(url, "Link")} /></Tooltip>
      <Tooltip content="Einbettungscode kopieren" relationship="label"><Button size="small" appearance="subtle" icon={<CodeRegular />} onClick={() => copy(embedCode(url), "Einbettungscode")} /></Tooltip>
    </>
  );
}

export function ShareDialog({ file, canManage, allowLinks, onClose, onFileChange }: { file: FileMeta; canManage: boolean; allowLinks: boolean; onClose(): void; onFileChange?(meta: FileMeta): void }) {
  const [viewerExport, setViewerExport] = useState(file.viewerExport !== false);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [created, setCreated] = useState<string>();
  const [role, setRole] = useState<"viewer" | "commenter">("viewer");
  const [days, setDays] = useState("30");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const reload = useCallback(() => { if (canManage) api.links(file.id).then(setLinks).catch((e: Error) => setError(e.message)); }, [file.id, canManage]);
  useEffect(reload, [reload]);
  const internal = `${location.origin}/file/${file.id}${location.search}`;

  return (
    <Modal title={`„${file.name}“ teilen`} onClose={onClose} wide>
      <div className="form">
        <ErrorNote error={error} />
        <FileAccessSection file={file} onFileChange={onFileChange} />

        <h3>Link kopieren</h3>
        <CopyField value={internal} label="Link für Personen mit Zugang" />
        <p className="hint">Führt zur aktuellen Seite und Auswahl. Wer keinen Zugriff hat, kann über den Link Zugriff anfragen.</p>

        {canManage && (
          <>
            <h3>Betrachter</h3>
            <Switch checked={viewerExport} label="Betrachter und Kommentierende dürfen exportieren, als Bild kopieren und Prototypen aufnehmen"
              onChange={(_, d) => void attempt(async () => {
                const meta = await api.updateFile(file.id, { viewerExport: d.checked });
                setViewerExport(meta.viewerExport !== false); onFileChange?.(meta);
                notify(d.checked ? "Export für Betrachter erlaubt" : "Export für Betrachter gesperrt");
              }, setError)} />
            <p className="hint">Gilt auch für Freigabelinks. Wer entwickeln oder bearbeiten darf, kann immer exportieren.</p>
          </>
        )}

        {canManage && (
          <>
            <h3>Freigabelink (ohne Konto ansehen)</h3>
            {!allowLinks ? <p className="muted">Freigabelinks sind in dieser Organisation abgeschaltet.</p> : (
              <>
                <div className="row-form">
                  <Select className="grow" value={role} onChange={(_, d) => setRole(d.value as "viewer" | "commenter")} aria-label="Recht">
                    <option value="viewer">Ansehen</option>
                    <option value="commenter">Ansehen, Kommentieren mit Konto</option>
                  </Select>
                  <Select value={days} onChange={(_, d) => setDays(d.value)} aria-label="Gültigkeit">
                    <option value="1">1 Tag gültig</option>
                    <option value="7">7 Tage gültig</option>
                    <option value="30">30 Tage gültig</option>
                    <option value="">unbegrenzt</option>
                  </Select>
                  <Button appearance="primary" icon={<LinkAddRegular />} onClick={() => void attempt(async () => { const l = await api.createLink(file.id, role, days ? Number(days) : undefined, password || undefined); setCreated(l.url); setPassword(""); reload(); }, setError)}>Link erstellen</Button>
                </div>
                <div className="row-form">
                  <Input className="grow" type="password" value={password} onChange={(_, d) => setPassword(d.value)} placeholder="Passwort (optional, mindestens 6 Zeichen)" aria-label="Passwort für den Link" autoComplete="new-password" />
                </div>
                {created && <CopyField value={created} label="Neuer Freigabelink" />}
                {created && <EmbedField url={created} />}
                <p className="hint">Wer den Link hat, sieht diese Datei – nicht das Projekt. Mit Passwort fragt Moqli es beim Öffnen ab (das Passwort getrennt weitergeben). Link und Einbettungscode lassen sich unten jederzeit wieder kopieren; widerrufen geht ebenso.</p>
                {links.length > 0 && (
                  <Table size="small" aria-label="Freigabelinks">
                    <TableHeader><TableRow><TableHeaderCell>Recht</TableHeaderCell><TableHeaderCell>Erstellt</TableHeaderCell><TableHeaderCell>Läuft ab</TableHeaderCell><TableHeaderCell /></TableRow></TableHeader>
                    <TableBody>
                      {links.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell>{l.role === "viewer" ? "Ansehen" : "Kommentieren"}{l.protected ? " · mit Passwort" : ""}</TableCell>
                          <TableCell><small>{fmtDate(l.createdAt)}{l.createdBy ? ` · ${l.createdBy}` : ""}</small></TableCell>
                          <TableCell><small>{l.expiresAt ? fmtDate(l.expiresAt) : "nie"}</small></TableCell>
                          <TableCell className="ta-right nowrap">
                            <CopyExisting link={l} />
                            <Button size="small" appearance="subtle" onClick={() => void attempt(async () => {
                              if (await confirmAction({ title: "Freigabelink widerrufen?", body: "Wer den Link hat, kommt danach nicht mehr an die Datei.", confirm: "Widerrufen", danger: true })) { await api.revokeLink(l.id); reload(); notify("Link widerrufen"); }
                            }, setError)}>Widerrufen</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
