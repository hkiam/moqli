/**
 * Abgeleitete Datei: Herkunft, eigene Abweichungen von der Basis und Abgleich – Änderungen der Basis übernehmen,
 * je Konflikt „Ableitung behalten“ oder „Basis übernehmen“.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Radio, RadioGroup, Spinner } from "@fluentui/react-components";
import { ArrowSyncRegular, LinkDismissRegular, OpenRegular } from "@fluentui/react-icons";
import { api, type DerivedPreview } from "./api.ts";
import { DiffList } from "./BranchDialog.tsx";
import { navigate } from "./router.ts";
import { attempt, confirmAction, ErrorNote, Modal, notify } from "./ui.tsx";

const show = (v: unknown) => {
  if (v === null || v === undefined) return "–";
  if (typeof v === "string") return v;
  if (typeof v === "object" && "characters" in (v as object)) return `„${String((v as { characters: string }).characters).slice(0, 60)}“`;
  const s = JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 77)}…` : s;
};

export function DerivedDialog({ fileId, editable, manage, onClose, onSynced }: { fileId: string; editable: boolean; manage: boolean; onClose(): void; onSynced(): void }) {
  const [pv, setPv] = useState<DerivedPreview>();
  const [resolve, setResolve] = useState<Record<string, "derived" | "base">>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(async (r: Record<string, "derived" | "base">) => { await attempt(async () => setPv(await api.derivedPreview(fileId, r)), setError); }, [fileId]);
  useEffect(() => { void load({}); }, [load]);

  const open = pv?.conflicts.filter((c) => !resolve[c.key]).length ?? 0;
  const pick = (key: string, v: "derived" | "base") => { const next = { ...resolve, [key]: v }; setResolve(next); void load(next); };
  const sync = async () => {
    setBusy(true);
    const ok = await attempt(() => api.derivedSync(fileId, resolve), setError);
    setBusy(false);
    if (ok) { notify("Änderungen der Basis übernommen", "success"); onSynced(); onClose(); }
  };
  const detach = async () => {
    if (!(await confirmAction({ title: "Verbindung zur Basis lösen?", body: "Die Datei bleibt erhalten, holt aber keine Änderungen der Basis mehr.", confirm: "Lösen", danger: true }))) return;
    if (await attempt(() => api.derivedDetach(fileId), setError)) { notify("Verbindung gelöst"); onSynced(); onClose(); }
  };

  const d = pv?.derivation;
  return (
    <Modal title="Ableitung" onClose={onClose} wide>
      <ErrorNote error={error} />
      {!pv || !d ? <Spinner size="tiny" /> : <>
        <p>
          Abgeleitet von {d.baseId ? <button type="button" className="link" onClick={() => navigate(`/file/${d.baseId}`)}>„{d.baseName}“ <OpenRegular /></button> : <strong>„{d.baseName}“</strong>}
          {" "}· abgeglichen mit v{d.baseVersion}{d.baseCurrentVersion !== null ? `, Basis heute v${d.baseCurrentVersion}` : " (Basis nicht mehr verfügbar)"}
        </p>
        <h4>Eigene Abweichungen</h4>
        <DiffList diff={pv.deviations} branchId={fileId} side="branch" />
        <h4>Änderungen der Basis seither</h4>
        <DiffList diff={pv.baseChanges} branchId={fileId} side="main" />
        {pv.conflicts.length > 0 && <>
          <h4>Konflikte ({pv.conflicts.length}{open ? `, ${open} offen` : ""})</h4>
          <ul className="derived-conflicts">
            {pv.conflicts.map((c) => (
              <li key={c.key}>
                <div><strong>{c.name}</strong> <span className="muted">– {c.label}</span></div>
                <RadioGroup layout="horizontal" value={resolve[c.key] ?? ""} onChange={(_, x) => pick(c.key, x.value as "derived" | "base")}>
                  <Radio value="derived" label={`Ableitung behalten: ${show(c.derived)}`} />
                  <Radio value="base" label={`Basis übernehmen: ${show(c.base)}`} />
                </RadioGroup>
              </li>
            ))}
          </ul>
        </>}
        <div className="row">
          {editable && <Button appearance="primary" icon={<ArrowSyncRegular />} disabled={busy || open > 0 || !(pv.baseChanges.nodes.length || pv.baseChanges.tables.length)} onClick={() => void sync()}>
            {busy ? "Übernehme …" : "Änderungen der Basis übernehmen"}
          </Button>}
          {manage && <Button appearance="subtle" icon={<LinkDismissRegular />} onClick={() => void detach()}>Verbindung lösen</Button>}
        </div>
      </>}
    </Modal>
  );
}
