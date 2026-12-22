/**
 * Branches einer Datei: anlegen und auflisten (Hauptdatei) bzw. vergleichen, prüfen und zusammenführen (Branch).
 * Vergleich je Ebene und Eigenschaft, Konflikte mit Wahl „Hauptdatei“ oder „Branch“, Review mit Freigabe oder
 * Änderungswunsch, „Hauptdatei einholen“ und „Zusammenführen“ (speichert in der Hauptdatei eine Version).
 * Welle 13.2: Bilder vorher/nachher je Frame (CompareDialog), Prüfende wählen (Mitglieder mit Bearbeitungsrecht, E-Mail).
 */
import { useEffect, useState } from "react";
import { Badge, Button, Checkbox, Input, Radio, RadioGroup, Spinner, Textarea } from "@fluentui/react-components";
import { ArrowSyncRegular, BranchForkRegular, CheckmarkCircleRegular, ColumnDoubleCompareRegular, DismissCircleRegular, MergeRegular, OpenRegular } from "@fluentui/react-icons";
import { api, type Branch, type BranchDocDiff, type BranchPreview, type BranchStatus } from "./api.ts";
import { compareImages, compareTargets, reviewRequestNote, type CompareTarget } from "./branchcompare.ts";
import { CompareDialog } from "./DevPanel.tsx";
import { navigate } from "./router.ts";
import { confirmAction, Modal, notify } from "./ui.tsx";

const STATUS_LABEL: Record<BranchStatus, string> = { open: "In Arbeit", review: "Im Review", merged: "Zusammengeführt", closed: "Geschlossen" };
const STATUS_COLOR = { open: "informative", review: "warning", merged: "success", closed: "subtle" } as const;
const CHANGE_LABEL = { added: "neu", removed: "gelöscht", changed: "geändert" } as const;
const FIELD_LABEL: Record<string, string> = {
  name: "Name", parentId: "Ebene", position: "Reihenfolge", visible: "Sichtbarkeit", locked: "Sperre", opacity: "Deckkraft", blendMode: "Mischmodus",
  transform: "Position", size: "Größe", fills: "Füllung", stroke: "Kontur", effects: "Effekte", cornerRadius: "Ecken", text: "Text",
  autoLayout: "Auto Layout", layoutChild: "Layout", component: "Komponente", prototype: "Prototyp", bindings: "Bindungen", constraints: "Constraints",
  type: "Ebenentyp", clipsContent: "Inhalt beschneiden", isMask: "Maske", maskType: "Maskenart", grid: "Raster-Layout", gridChild: "Rasterzelle", layoutGrids: "Layout-Raster",
  cornerSmoothing: "Eckenglättung", polygon: "Ecken und Strahlen", arc: "Bogen", constrainProportions: "Seitenverhältnis", sizeLimits: "Min./Max. Größe", booleanOp: "Boolesche Operation",
  device: "Gerät", adaptive: "Adaptiv", versionGroup: "Gerätefassungen", exportSettings: "Export", pluginData: "Plugin-Daten", background: "Hintergrund",
  componentProps: "Eigenschaften", docs: "Dokumentation", deprecated: "Veraltet", exposed: "Nach außen", guides: "Hilfslinien", propRefs: "Eigenschafts-Bindungen", slotOf: "Slot",
  styleRefs: "Stile", variableModes: "Variablen-Mode", data: "Datenbindung", dataRow: "Datensatz", visibleVariable: "Sichtbar, wenn", textVariable: "Text-Variable", code: "Code-Ebene",
  vector: "Pfad", derived: "Abgeleitete Werte", library: "Bibliothek", internal: "Intern", ext: "Weitere Felder",
};
const TABLE_LABEL: Record<string, string> = { variables: "Variable", variableCollections: "Collection", styles: "Stil", assets: "Bild", languages: "Sprache", translations: "Übersetzung", dataSources: "Datenquelle" };
const date = (iso: string) => new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });

type Listing = { branch: Branch } | { branches: Branch[] };
const query = <T,>(name: string, input: Record<string, unknown>) => api.query<T>(name, input);

export function BranchDialog({ fileId, editable, userId, onClose, onBranchChanged }: { fileId: string; editable: boolean; userId: string | undefined; onClose(): void; /** Zustand des geöffneten Branches hat sich geändert (Kennzeichen im Kopf nachziehen) */ onBranchChanged?(b: Branch): void }) {
  const [listing, setListing] = useState<Listing>();
  const [all, setAll] = useState(false);
  const reload = () => query<Listing>("list_branches", { fileId, all }).then(setListing).catch((e: Error) => notify(e.message, "error"));
  useEffect(() => { void reload(); }, [fileId, all]);

  return (
    <Modal title={listing && "branch" in listing ? `Branch „${listing.branch.title}“` : "Branches"} onClose={onClose} wide>
      {!listing ? <Spinner size="small" /> : "branch" in listing
        ? <BranchDetail branch={listing.branch} editable={editable} userId={userId} onChanged={(b) => { setListing({ branch: b }); onBranchChanged?.(b); }} />
        : <BranchList fileId={fileId} branches={listing.branches} editable={editable} userId={userId} all={all} onAll={setAll} />}
    </Modal>
  );
}

function BranchList({ fileId, branches, editable, userId, all, onAll }: { fileId: string; branches: Branch[]; editable: boolean; userId: string | undefined; all: boolean; onAll(v: boolean): void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const r = await query<{ branch: Branch }>("create_branch", { fileId, title: title.trim(), ...(description.trim() ? { description: description.trim() } : {}) });
      notify("Branch angelegt");
      navigate(`/file/${r.branch.id}`);
    } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return (
    <div className="branch-list">
      <p className="muted">Ein Branch ist eine Kopie dieser Datei zum Ausprobieren. Änderungen kommen erst nach Review und Zusammenführen in die Hauptdatei – auch für KI-Agenten (ein Branch je Agent).</p>
      {editable && (
        <div className="branch-new">
          <Input placeholder="Titel, z. B. „Neue Navigation“" value={title} onChange={(_, d) => setTitle(d.value)} aria-label="Titel des Branches"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && title.trim() && !busy) { e.preventDefault(); void create(); } }} />
          <Textarea placeholder="Worum geht es? (optional)" value={description} onChange={(_, d) => setDescription(d.value)} resize="vertical" aria-label="Beschreibung" />
          <Button appearance="primary" icon={<BranchForkRegular />} disabled={!title.trim() || busy} onClick={() => void create()}>Branch anlegen</Button>
        </div>
      )}
      <div className="br-row between">
        <h4>{all ? "Alle Branches" : "Offene Branches"}</h4>
        <Button size="small" appearance="subtle" onClick={() => onAll(!all)}>{all ? "Nur offene" : "Auch abgeschlossene"}</Button>
      </div>
      {!branches.length && <p className="muted">Noch keine Branches.</p>}
      <ul className="branch-items">
        {branches.map((b) => (
          <li key={b.id}>
            <button className="bare branch-item" onClick={() => navigate(`/file/${b.id}`)}>
              <BranchForkRegular />
              <span className="br-grow"><strong>{b.title}</strong><span className="muted"> · {b.createdBy?.name ?? "Agent"} ({b.createdVia === "token" ? "Token" : "Web"}) · {date(b.createdAt)}</span></span>
              {b.approvals > 0 && <Badge appearance="tint" color="success" size="small">{b.approvals} Freigabe{b.approvals > 1 ? "n" : ""}</Badge>}
              {b.changesRequested > 0 && <Badge appearance="tint" color="danger" size="small">Änderungen verlangt</Badge>}
              {b.status === "review" && b.reviewers.some((r) => r.id === userId && !r.verdict) && <Badge appearance="filled" color="warning" size="small">Dein Review</Badge>}
              <Badge appearance="tint" color={STATUS_COLOR[b.status]} size="small">{STATUS_LABEL[b.status]}</Badge>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DiffList({ diff, branchId, side }: { diff: BranchDocDiff; branchId: string; side: "branch" | "main" }) {
  const [compare, setCompare] = useState<CompareTarget>();
  const total = diff.counts.added + diff.counts.removed + diff.counts.changed + diff.counts.tables;
  if (!total) return <p className="muted">Keine Änderungen.</p>;
  // nach oberstem Frame gruppieren
  const groups = new Map<string, { name: string; items: BranchDocDiff["nodes"] }>();
  for (const n of diff.nodes) {
    const key = n.frame?.id ?? n.page?.id ?? "";
    const g = groups.get(key) ?? { name: n.frame ? `${n.page?.name ?? ""} / ${n.frame.name}` : n.page?.name ?? "Dokument", items: [] };
    g.items.push(n);
    groups.set(key, g);
  }
  const open = (id: string, mainId?: string) => navigate(`/file/${side === "branch" ? branchId : mainId}?node=${encodeURIComponent(id)}`);
  const targets = new Map(compareTargets(diff.nodes).map((t) => [t.id, t]));
  return (
    <div className="branch-diff">
      {compare && <CompareDialog fileId={branchId} from={0} to={0} frame={compare} images={compareImages(branchId, side, compare.id)} onClose={() => setCompare(undefined)} />}
      <p className="muted">{diff.counts.changed} geändert · {diff.counts.added} neu · {diff.counts.removed} gelöscht{diff.counts.tables ? ` · ${diff.counts.tables} Variablen/Stile` : ""}{diff.truncated ? ` (gekürzt, ${diff.truncated} Ebenen)` : ""}</p>
      {[...groups.entries()].map(([key, g]) => (
        <details key={g.name} open={groups.size <= 6}>
          <summary>{g.name} <span className="muted">({g.items.length})</span>
            {targets.has(key) && <Button size="small" appearance="subtle" className="compare-btn" icon={<ColumnDoubleCompareRegular />}
              title={side === "branch" ? "Bilder vergleichen: bei der Abzweigung ↔ im Branch" : "Bilder vergleichen: bei der Abzweigung ↔ in der Hauptdatei"} aria-label={`${g.name}: Bilder vergleichen`}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setCompare(targets.get(key)); }} />}
          </summary>
          <ul>
            {g.items.map((n) => (
              <li key={n.id}>
                <Badge appearance="outline" size="small" color={n.change === "added" ? "success" : n.change === "removed" ? "danger" : "informative"}>{CHANGE_LABEL[n.change]}</Badge>{" "}
                {n.change !== "removed" && side === "branch" ? <button className="link" onClick={() => open(n.id)}>{n.name}</button> : <span>{n.name}</span>}
                {n.fields && <span className="muted"> – {n.fields.map((f) => FIELD_LABEL[f] ?? f).join(", ")}</span>}
              </li>
            ))}
          </ul>
        </details>
      ))}
      {!!diff.tables.length && (
        <details open>
          <summary>Variablen, Stile und Übersetzungen <span className="muted">({diff.tables.length})</span></summary>
          <ul>{diff.tables.map((t) => <li key={`${t.table}:${t.id}`}><Badge appearance="outline" size="small">{CHANGE_LABEL[t.change]}</Badge> {TABLE_LABEL[t.table] ?? t.table}: {t.name}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function BranchDetail({ branch, editable, userId, onChanged }: { branch: Branch; editable: boolean; userId: string | undefined; onChanged(b: Branch): void }) {
  const [preview, setPreview] = useState<BranchPreview>();
  const [tab, setTab] = useState<"branch" | "main" | "conflicts" | "review">("branch");
  const [resolve, setResolve] = useState<Record<string, "main" | "branch">>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const done = branch.status === "merged" || branch.status === "closed";
  // Hauptdatei ist eine veröffentlichte Bibliothek: Übernommenes kommt erst nach dem Veröffentlichen bei den Nutzern an
  const [mainLibrary, setMainLibrary] = useState<{ version: number }>();
  useEffect(() => {
    if (branch.status !== "merged") return;
    api.libraryInfo(branch.mainId).then((r) => setMainLibrary(r.published ? { version: r.published.version } : undefined)).catch(() => {});
  }, [branch.status, branch.mainId]);
  const load = () => query<BranchPreview>("get_branch_diff", { branchId: branch.id, resolve }).then((p) => { setPreview(p); onChanged(p.branch); }).catch((e: Error) => notify(e.message, "error"));
  useEffect(() => { void load(); }, [branch.id]);
  const open = preview?.conflicts.filter((c) => !resolve[c.key]).length ?? 0;
  const branchCount = preview ? preview.branchChanges.nodes.length + preview.branchChanges.tables.length : 0;
  const mainCount = preview ? preview.mainChanges.nodes.length + preview.mainChanges.tables.length : 0;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); notify(ok); await load(); } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const review = (verdict: "approve" | "changes" | "comment") => run(async () => { await query("review_branch", { branchId: branch.id, verdict, comment }); setComment(""); },
    verdict === "approve" ? "Freigegeben" : verdict === "changes" ? "Änderungen verlangt" : "Kommentar gespeichert");
  const merge = async () => {
    if (!(await confirmAction({ title: `„${branch.title}“ in „${branch.mainName}“ übernehmen?`, body: "Die Änderungen werden in die Hauptdatei geschrieben und dort als Version gespeichert.", confirm: "Zusammenführen" }))) return;
    await run(() => query("merge_branch", { branchId: branch.id, resolve, ...(branch.changesRequested && !branch.approvals ? { force: true } : {}) }), "Zusammengeführt");
  };
  const own = branch.createdBy?.id === userId;
  const [reviewers, setReviewers] = useState<string[]>([]);
  const requestReview = async () => {
    setBusy(true);
    try {
      const r = await query<{ requested: string[]; mailed: boolean }>("request_branch_review", { branchId: branch.id, ...(comment.trim() ? { note: comment.trim() } : {}), ...(reviewers.length ? { reviewers } : {}) });
      setComment(""); setReviewers([]);
      notify(reviewRequestNote(r));
      await load();
    } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(false); }
  };

  return (
    <div className="branch-detail">
      <div className="br-row">
        <Badge appearance="tint" color={STATUS_COLOR[branch.status]}>{STATUS_LABEL[branch.status]}</Badge>
        <span className="muted">von <button className="link" onClick={() => navigate(`/file/${branch.mainId}`)}>{branch.mainName}</button> · {branch.createdBy?.name ?? "Agent"} · Basis {date(branch.baseAt)}</span>
      </div>
      {branch.description && <p>{branch.description}</p>}
      {branch.status === "merged" && branch.mergeSummary && <p className="note-ok">Zusammengeführt {branch.decidedAt ? date(branch.decidedAt) : ""} als Version v{branch.mergeSummary.version} der Hauptdatei ({branch.mergeSummary.changed} geändert, {branch.mergeSummary.added} neu, {branch.mergeSummary.removed} gelöscht).</p>}
      {!preview ? <Spinner size="small" /> : (
        <>
          <div className="br-tabs" role="tablist">
            {([["branch", `Im Branch (${branchCount})`], ["main", `In der Hauptdatei (${mainCount})`],
              ["conflicts", `Konflikte (${preview.conflicts.length})`], ["review", `Review (${branch.reviews.length})`]] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
          {tab === "branch" && <DiffList diff={preview.branchChanges} branchId={branch.id} side="branch" />}
          {tab === "main" && <><p className="muted">Seit der Abzweigung in der Hauptdatei geändert – „Hauptdatei einholen“ übernimmt das in den Branch.</p><DiffList diff={preview.mainChanges} branchId={branch.id} side="main" /></>}
          {tab === "conflicts" && (
            !preview.conflicts.length ? <p className="muted">Keine Konflikte – beide Seiten haben verschiedene Dinge geändert.</p> : (
              <div className="branch-conflicts">
                <p className="muted">Beide Seiten haben dasselbe geändert. Bitte je Konflikt wählen, was gelten soll.</p>
                <div className="br-row">
                  <Button size="small" onClick={() => setResolve(Object.fromEntries(preview.conflicts.map((c) => [c.key, "branch"])))}>Alle aus dem Branch</Button>
                  <Button size="small" onClick={() => setResolve(Object.fromEntries(preview.conflicts.map((c) => [c.key, "main"])))}>Alle aus der Hauptdatei</Button>
                </div>
                {preview.conflicts.map((c) => (
                  <div key={c.key} className="branch-conflict">
                    <div><strong>{c.name}</strong> <span className="muted">– {c.label}{c.frame ? ` · ${c.frame.name}` : ""}</span></div>
                    <RadioGroup layout="horizontal" value={resolve[c.key] ?? ""} onChange={(_, d) => setResolve((r) => ({ ...r, [c.key]: d.value as "main" | "branch" }))} aria-label={`Entscheidung für ${c.name}`}>
                      <Radio value="main" label={`Hauptdatei: ${c.main}`} />
                      <Radio value="branch" label={`Branch: ${c.branch}`} />
                    </RadioGroup>
                  </div>
                ))}
              </div>
            )
          )}
          {tab === "review" && (
            <div className="branch-review">
              {branch.reviewers.length > 0 && (
                <p className="branch-reviewers">Angefragt: {branch.reviewers.map((r, i) => (
                  <span key={r.id}>{i > 0 && ", "}{r.name}{" "}
                    <Badge appearance="tint" size="small" color={r.verdict === "approve" ? "success" : r.verdict === "changes" ? "danger" : "subtle"}>{r.verdict === "approve" ? "freigegeben" : r.verdict === "changes" ? "Änderungen" : "offen"}</Badge>
                  </span>))}</p>
              )}
              {!branch.reviews.length && <p className="muted">Noch kein Review.</p>}
              <ul className="branch-reviews">
                {branch.reviews.map((r) => (
                  <li key={r.id}>
                    {r.verdict === "approve" ? <CheckmarkCircleRegular className="ok" /> : r.verdict === "changes" ? <DismissCircleRegular className="bad" /> : <span className="dot" />}
                    <strong>{r.user?.name ?? "Agent"}</strong> <span className="muted">{r.verdict === "approve" ? "hat freigegeben" : r.verdict === "changes" ? "verlangt Änderungen" : "kommentiert"} · {date(r.createdAt)}</span>
                    {r.comment && <div>{r.comment}</div>}
                  </li>
                ))}
              </ul>
              {!done && (
                <>
                  {editable && <ReviewerPicker branchId={branch.id} asked={branch.reviewers.map((r) => r.id)} value={reviewers} onChange={setReviewers} />}
                  <Textarea placeholder="Kommentar zum Review" value={comment} onChange={(_, d) => setComment(d.value)} resize="vertical" aria-label="Kommentar zum Review" />
                  <div className="br-row">
                    {(branch.status === "open" || reviewers.length > 0) && <Button disabled={busy} onClick={() => void requestReview()}>{branch.status === "open" ? "Review anfragen" : "Prüfende hinzufügen"}</Button>}
                    {!own && <Button appearance="primary" icon={<CheckmarkCircleRegular />} disabled={busy} onClick={() => void review("approve")}>Freigeben</Button>}
                    {!own && <Button icon={<DismissCircleRegular />} disabled={busy || !comment.trim()} onClick={() => void review("changes")}>Änderungen verlangen</Button>}
                    <Button appearance="subtle" disabled={busy || !comment.trim()} onClick={() => void review("comment")}>Nur kommentieren</Button>
                  </div>
                </>
              )}
            </div>
          )}
          {!done && editable && (
            <div className="br-row branch-actions">
              <Button icon={<ArrowSyncRegular />} disabled={busy} disabledFocusable={!busy && !mainCount} title={mainCount ? undefined : "Die Hauptdatei hat sich seit der Abzweigung nicht geändert"} onClick={() => void run(() => query("update_branch_from_main", { branchId: branch.id, resolve }), "Hauptdatei eingeholt")}>Hauptdatei einholen</Button>
              <Button appearance="primary" icon={<MergeRegular />} disabled={busy || open > 0} disabledFocusable={!busy && !open && !branchCount} title={branchCount ? undefined : "Im Branch ist noch nichts geändert"} onClick={() => void merge()}>
                {open > 0 ? `Zusammenführen (${open} Konflikt${open > 1 ? "e" : ""} offen)` : "Zusammenführen"}
              </Button>
              <Button appearance="subtle" disabled={busy} onClick={() => void (async () => {
                if (await confirmAction({ title: "Branch schließen?", body: "Die Änderungen werden nicht übernommen; die Datei bleibt erhalten.", confirm: "Schließen", danger: true })) await run(() => query("close_branch", { branchId: branch.id }), "Branch geschlossen");
              })()}>Schließen ohne Übernahme</Button>
              <span className="br-grow" />
              <Button appearance="subtle" icon={<OpenRegular />} onClick={() => navigate(`/file/${branch.mainId}`)}>Hauptdatei öffnen</Button>
            </div>
          )}
          {done && mainLibrary && (
            <p className="hint">Die Hauptdatei ist eine Bibliothek (v{mainLibrary.version}): Die übernommenen Änderungen kommen erst bei den verwendenden Dateien an, wenn dort eine neue Version veröffentlicht wird.</p>
          )}
          {done && (
            <div className="br-row branch-actions">
              <span className="br-grow" />
              {mainLibrary && <Button appearance="primary" icon={<OpenRegular />} onClick={() => navigate(`/file/${branch.mainId}?panel=libraries`)}>Hauptdatei öffnen und veröffentlichen</Button>}
              <Button appearance={branch.status === "merged" && !mainLibrary ? "primary" : "subtle"} icon={<OpenRegular />} onClick={() => navigate(`/file/${branch.mainId}`)}>Hauptdatei öffnen</Button>
            </div>
          )}
          {preview.dropped.length > 0 && <p className="muted">{preview.dropped.length} neue Ebene(n) im Branch liegen in Rahmen, die in der Hauptdatei gelöscht wurden – sie werden nicht übernommen.</p>}
        </>
      )}
      {busy && <Spinner size="tiny" />}
    </div>
  );
}

/** Prüfende wählen: Mitglieder mit Bearbeitungsrecht an der Hauptdatei (Welle 13.2) */
function ReviewerPicker({ branchId, asked, value, onChange }: { branchId: string; asked: string[]; value: string[]; onChange(v: string[]): void }) {
  const [list, setList] = useState<{ id: string; name: string; email: string }[]>();
  useEffect(() => { query<{ reviewers: { id: string; name: string; email: string }[] }>("list_branch_reviewers", { branchId }).then((r) => setList(r.reviewers), () => setList([])); }, [branchId]);
  if (!list) return <Spinner size="tiny" />;
  const open = list.filter((p) => !asked.includes(p.id));
  if (!list.length) return <p className="muted">Niemand sonst hat Bearbeitungsrecht an der Hauptdatei – das Review kann jede Person mit Zugriff abgeben.</p>;
  if (!open.length) return null;
  return (
    <fieldset className="reviewer-picker">
      <legend>Prüfende wählen <span className="muted">(mit Bearbeitungsrecht an der Hauptdatei; bekommen eine E-Mail, falls eingerichtet)</span></legend>
      {open.map((p) => (
        <Checkbox key={p.id} label={<>{p.name} <span className="muted">{p.email}</span></>} checked={value.includes(p.id)}
          onChange={(_, d) => onChange(d.checked ? [...value, p.id] : value.filter((x) => x !== p.id))} />
      ))}
    </fieldset>
  );
}
