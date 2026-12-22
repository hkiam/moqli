/**
 * Schriften dieser Datei: welche Familien und Schnitte die Texte nutzen und welche der Organisation fehlen.
 * Die Verwaltung kann fehlende Schriften direkt hochladen oder – wenn der Server es darf – von Google Fonts holen.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Dialog, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner, Switch } from "@fluentui/react-components";
import { ArrowDownloadRegular, ArrowUploadRegular, DismissRegular } from "@fluentui/react-icons";
import { api, type FontReport, type FontUse } from "./api.ts";
import { notify } from "./ui.tsx";
import { localFontsSupported, localFontsWanted, type FontService } from "./fonts.ts";

const STATUS: Record<FontUse["status"], { label: string; color: "danger" | "warning" | "success" }> = {
  missing: { label: "fehlt", color: "danger" }, partial: { label: "Schnitte fehlen", color: "warning" }, available: { label: "vorhanden", color: "success" },
};

export function FontsDialog({ open, orgId, isAdmin, report, fonts, onClose, onChanged }: {
  open: boolean; orgId: string; isAdmin: boolean; report: FontReport | undefined; onClose(): void;
  /** Schriftdienst (für lokale Schriften dieses Geräts) */
  fonts?: FontService | undefined;
  /** Schriften der Organisation haben sich geändert: Bericht und Katalog neu laden */
  onChanged(): void;
}) {
  const [busy, setBusy] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  const upload = useCallback(async (files: File[]) => {
    if (!files.length) return;
    setBusy("upload");
    try {
      const r = await api.uploadFonts(orgId, files);
      notify(`${r.length} ${r.length === 1 ? "Schnitt" : "Schnitte"} hochgeladen: ${[...new Set(r.map((f) => f.family))].join(", ")}`, "success");
      onChanged();
    } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(undefined); }
  }, [orgId, onChanged]);

  const fromGoogle = async (family: string) => {
    setBusy(family);
    try {
      const r = await api.googleFont(orgId, family);
      notify(`${family}: ${r.length} ${r.length === 1 ? "Schnitt" : "Schnitte"} von Google Fonts übernommen`, "success");
      onChanged();
    } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(undefined); }
  };

  useEffect(() => { if (!open) setBusy(undefined); }, [open]);

  // Lokale Schriften: an/aus und welche fehlenden Familien auf diesem Gerät vorhanden sind
  const [localOn, setLocalOn] = useState(localFontsWanted);
  const [localFamilies, setLocalFamilies] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!open || !fonts || !localOn) { setLocalFamilies(new Set()); return; }
    let off = false;
    fonts.families().then((f) => { if (!off) setLocalFamilies(new Set(f.filter((x) => x.local).map((x) => x.family.toLowerCase()))); }, () => {});
    return () => { off = true; };
  }, [open, fonts, localOn, report]);
  const toggleLocal = async (on: boolean) => {
    if (!fonts) return;
    setBusy("local");
    try {
      const n = await fonts.setLocal(on);
      if (on && !n) notify("Keine lokalen Schriften verfügbar – der Browser hat den Zugriff abgelehnt oder findet keine.", "info");
      else if (on) notify(`${n} ${n === 1 ? "Schriftfamilie" : "Schriftfamilien"} dieses Geräts verfügbar.`, "success");
      setLocalOn(on && n > 0);
      onChanged();
    } finally { setBusy(undefined); }
  };
  const open_ = report?.families.filter((f) => f.status !== "available") ?? [];
  const fine = report?.families.filter((f) => f.status === "available") ?? [];

  return (
    <Dialog open={open} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="variables-dialog fonts-dialog" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
        <DialogBody>
          <DialogTitle action={<Button appearance="subtle" aria-label="Schließen" icon={<DismissRegular />} onClick={onClose} />}>Schriften dieser Datei</DialogTitle>
          <DialogContent>
            {!report ? <Spinner size="small" label="Wird geprüft …" /> : <>
              <p className="hint">
                {open_.length
                  ? <>Texte mit fehlenden Schriften werden beim Ändern mit <strong>{report.fallback}</strong> bzw. dem nächsten vorhandenen Schnitt gesetzt. Unveränderte Texte aus Figma behalten ihre Form.</>
                  : "Alle Schriften dieser Datei sind in der Organisation vorhanden."}
              </p>
              {open_.length > 0 && (
                <table className="fonts-table">
                  <thead><tr><th>Familie</th><th>Texte</th><th>Schnitte</th><th /></tr></thead>
                  <tbody>
                    {open_.map((f) => (
                      <tr key={f.family}>
                        <td><strong>{f.family}</strong><br /><Badge size="small" appearance="tint" color={STATUS[f.status].color}>{STATUS[f.status].label}</Badge>
                          {localFamilies.has(f.family.toLowerCase()) && <> <Badge size="small" appearance="tint" color="informative" title="Auf diesem Gerät installiert: geänderte Texte setzt du damit, andere sehen weiter die Ersatzschrift">auf diesem Gerät</Badge></>}</td>
                        <td className="num">{f.texts}</td>
                        <td><div className="styles">{f.styles.map((s) => <span key={`${s.weight}${s.italic}`} className={s.available ? "ok" : "miss"} title={s.available ? "vorhanden" : "fehlt"}>{s.style}</span>)}</div></td>
                        <td className="act">
                          {isAdmin && f.google && <Button size="small" icon={busy === f.family ? <Spinner size="extra-tiny" /> : <ArrowDownloadRegular />} disabled={!!busy} onClick={() => void fromGoogle(f.family)}>Von Google Fonts</Button>}
                          {report.googleFonts && f.google === false && <span className="hint">nicht bei Google Fonts</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {open_.length > 0 && (isAdmin
                ? <div className="row">
                    <input ref={input} type="file" multiple accept=".ttf,.otf,.woff" hidden onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ""; }} />
                    <Button icon={busy === "upload" ? <Spinner size="extra-tiny" /> : <ArrowUploadRegular />} disabled={!!busy} onClick={() => input.current?.click()}>Schriftdateien hochladen …</Button>
                    <span className="hint">TTF, OTF oder WOFF; gilt für die ganze Organisation. Lizenz der Schrift beachten.</span>
                  </div>
                : <p className="hint">Hochladen kann die Verwaltung der Organisation (Verwaltung › Schriften).</p>)}
              {open_.length > 0 && !report.googleFonts && isAdmin && <p className="hint">Freie Schriften von Google Fonts lassen sich direkt übernehmen, wenn der Server mit <code>MOQLI_GOOGLE_FONTS=1</code> läuft.</p>}
              {localFontsSupported() && fonts && (
                <div className="fonts-local">
                  <Switch checked={localOn} disabled={busy === "local"} label="Schriften dieses Geräts verwenden" onChange={(_, d) => void toggleLocal(d.checked)} />
                  <p className="hint">Installierte Schriften erscheinen in der Schriftauswahl mit „(lokal)“. Sie bleiben auf diesem Gerät und werden nicht hochgeladen; wer sie nicht hat, sieht geänderte Texte mit Ersatzschrift.</p>
                </div>
              )}
              {fine.length > 0 && <p className="hint fonts-fine">Vorhanden: {fine.map((f) => `${f.family} (${f.texts})`).join(", ")}</p>}
              <p className="hint">Bereits mit Ersatzschrift geänderte Texte werden neu gesetzt, sobald man sie wieder ändert. Für Agenten: Abfrage <code>get_fonts</code>.</p>
            </>}
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Bericht laden (und nach Änderungen neu); `undefined` solange er lädt oder ohne Leserecht */
export function useFontReport(fileId: string | undefined, rev: number) {
  const [report, setReport] = useState<FontReport>();
  useEffect(() => {
    if (!fileId) return;
    let off = false;
    api.fileFonts(fileId).then((r) => { if (!off) setReport(r); }, () => {});
    return () => { off = true; };
  }, [fileId, rev]);
  return report;
}
