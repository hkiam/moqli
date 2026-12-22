/**
 * Branches: eine Kopie der Hauptdatei mit gemeinsamer Herkunft (Basis), die getrennt bearbeitet und per Review in
 * die Hauptdatei zurückgeführt wird. Der Branch ist eine normale Datei im selben Projekt (bearbeiten, Versionen,
 * Kommentare wie gewohnt); die Basis liegt als Dokument neben ihm (`files/<branch>/branch-base.json.gz`).
 *
 * Zusammenführen ist ein Drei-Wege-Merge je Knoten und Eigenschaft (`mergeDocuments`); Konflikte entscheidet,
 * wer zusammenführt. „Hauptdatei einholen“ macht dasselbe in die Gegenrichtung und setzt die Basis neu.
 * Für KI-Agenten: ein Branch je Agent, der Mensch übernimmt die Arbeit per Review.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { applyDocument, buildChildIndex, diffDocuments, mergeDocuments, migrateDocument, type DocDiff, type MergeConflict, type MoqliDocument, type Side } from "@moqli/model";
import { httpError, roleAllows, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { DocumentService } from "./documents.ts";
import type { EventHub } from "./events.ts";
import { gzipDocument, liveSnapshot } from "./livecopy.ts";
import type { LiveDocs } from "./livedoc.ts";
import { loadLiveDocument } from "./livedocument.ts";
import type { Mailer } from "./mailer.ts";
import type { Notifications } from "./notifications.ts";
import type { Roundtrip } from "./roundtrip.ts";
import { documentScope } from "./scopedchange.ts";
import type { AuditEntry } from "./services.ts";
import type { FileStore } from "./storage.ts";

export type BranchStatus = "open" | "review" | "merged" | "closed";
export type Verdict = "approve" | "changes" | "comment";

export interface Branch {
  id: string; mainId: string; mainName: string; name: string; title: string; description: string; status: BranchStatus;
  createdBy: { id: string; name: string } | null; createdVia: string; createdAt: string; baseAt: string;
  decidedBy: { id: string; name: string } | null; decidedAt: string | null;
  mergeSummary: unknown;
  reviews: { id: string; user: { id: string; name: string } | null; verdict: Verdict; comment: string; createdAt: string }[];
  /** Zusammenfassung des Review-Stands: jüngstes Urteil je Person */
  approvals: number; changesRequested: number;
  /** angefragte Prüfende (Welle 13.2) mit ihrem jüngsten Urteil */
  reviewers: { id: string; name: string; verdict: Verdict | null }[];
}

/** Seite eines Branch-Vergleichs: Stand bei der Abzweigung, Hauptdatei oder Branch (jeweils live) */
export type BranchSide = "base" | "main" | "branch";
const VERDICT_TEXT: Record<Verdict, string> = { approve: "hat freigegeben", changes: "verlangt Änderungen an", comment: "kommentiert" };

interface Row {
  file_id: string; main_id: string; title: string; description: string; status: BranchStatus; created_by: string | null; created_via: string;
  created_at: Date; base_at: Date; decided_by: string | null; decided_at: Date | null; merge_summary: unknown;
  creator: string | null; decider: string | null; name: string; main_name: string;
}

const SELECT = `select b.*, u.name as creator, d.name as decider, f.name, m.name as main_name from branches b
  join files f on f.id = b.file_id join files m on m.id = b.main_id
  left join users u on u.id = b.created_by left join users d on d.id = b.decided_by`;

export interface MergePreview {
  branch: Branch;
  /** Änderungen im Branch seit der Basis */
  branchChanges: DocDiff;
  /** Änderungen in der Hauptdatei seit der Basis */
  mainChanges: DocDiff;
  conflicts: (Omit<MergeConflict, "main" | "branch"> & { main: string; branch: string })[];
  /** Was der Merge in der Hauptdatei ändern würde (mit den übergebenen Entscheidungen) */
  result: DocDiff;
  dropped: string[];
}

/** Konfliktwert kurz beschreiben (für Liste und Agenten) */
function describe(v: unknown): string {
  if (v === null || v === undefined) return "–";
  if (typeof v === "object" && "characters" in (v as object)) return `„${String((v as { characters: string }).characters).slice(0, 60)}“`;
  if (Array.isArray(v)) {
    const solid = v.find((p) => (p as { type?: string }).type === "solid") as { color?: { r: number; g: number; b: number } } | undefined;
    if (solid?.color) return `#${[solid.color.r, solid.color.g, solid.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}${v.length > 1 ? ` (+${v.length - 1})` : ""}`;
    return `${v.length} Einträge`;
  }
  if (typeof v === "object") { const n = (v as { name?: unknown }).name; if (typeof n === "string") return n; }
  const s = JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 77)}…` : s;
}

export class Branches {
  constructor(private readonly d: { sql: Sql; files: FileStore; docs: DocumentService; live: LiveDocs; access: Access; hub: EventHub; roundtrip: Roundtrip; mailer?: Mailer | undefined; notifications?: Notifications | undefined; audit(p: Principal, e: AuditEntry): Promise<void> }) {}

  private baseKey(id: string) { return `files/${id}/branch-base.json.gz`; }
  private async writeBase(id: string, doc: MoqliDocument) { await this.d.files.blobs.put(this.baseKey(id), await gzipDocument(doc), "application/gzip"); }
  private async readBase(id: string): Promise<MoqliDocument> {
    const b = await this.d.files.blobs.get(this.baseKey(id));
    if (!b) throw httpError(500, "Basis des Branches fehlt");
    return migrateDocument(JSON.parse(gunzipSync(b).toString("utf8")) as MoqliDocument);
  }
  /** Live-Stand nur lesen – seitenweise ohne Gesamtsicht und ohne Seiten-Docs (docs/19 Phase 4, Strang O1) */
  private async liveDoc(fileId: string) { return (await this.d.live.document(fileId)).doc; }

  private async toBranch(r: Row): Promise<Branch> {
    const reviews = await this.d.sql.query<{ id: string; user_id: string | null; name: string | null; verdict: Verdict; comment: string; created_at: Date }>(
      "select r.*, u.name from branch_reviews r left join users u on u.id = r.user_id where r.branch_id = $1 order by r.created_at", [r.file_id]);
    const latest = new Map<string, Verdict>();
    for (const x of reviews) if (x.verdict !== "comment" && x.user_id) latest.set(x.user_id, x.verdict);
    const asked = await this.d.sql.query<{ user_id: string; name: string }>(
      "select r.user_id, u.name from branch_reviewers r join users u on u.id = r.user_id where r.branch_id = $1 order by r.requested_at, u.name", [r.file_id]);
    // Urteile vor dem letzten Einholen der Hauptdatei bleiben gültig; Änderungen danach sieht man im Diff
    return {
      id: r.file_id, mainId: r.main_id, mainName: r.main_name, name: r.name, title: r.title, description: r.description, status: r.status,
      createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null, createdVia: r.created_via,
      createdAt: new Date(r.created_at).toISOString(), baseAt: new Date(r.base_at).toISOString(),
      decidedBy: r.decided_by ? { id: r.decided_by, name: r.decider ?? "" } : null, decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
      mergeSummary: r.merge_summary ?? null,
      reviews: reviews.map((x) => ({ id: x.id, user: x.user_id ? { id: x.user_id, name: x.name ?? "" } : null, verdict: x.verdict, comment: x.comment, createdAt: new Date(x.created_at).toISOString() })),
      approvals: [...latest.values()].filter((v) => v === "approve").length,
      changesRequested: [...latest.values()].filter((v) => v === "changes").length,
      reviewers: asked.map((x) => ({ id: x.user_id, name: x.name, verdict: latest.get(x.user_id) ?? null })),
    };
  }

  private async row(id: string): Promise<Row> {
    const r = await this.d.sql.one<Row>(`${SELECT} where b.file_id = $1`, [id]);
    if (!r) throw httpError(404, "Branch nicht gefunden");
    return r;
  }

  /** Ist die Datei ein Branch? (für die Dateiansicht) */
  async of(p: Principal, fileId: string): Promise<Branch | null> {
    await this.d.access.requireFile(p, fileId, "read");
    const r = await this.d.sql.one<Row>(`${SELECT} where b.file_id = $1`, [fileId]);
    return r ? this.toBranch(r) : null;
  }

  async get(p: Principal, id: string): Promise<Branch> {
    await this.d.access.requireFile(p, id, "read");
    return this.toBranch(await this.row(id));
  }

  /** Branches einer Hauptdatei (ohne geschlossene, außer `all`) */
  async list(p: Principal, mainId: string, all = false): Promise<Branch[]> {
    await this.d.access.requireFile(p, mainId, "read");
    const rows = await this.d.sql.query<Row>(`${SELECT} where b.main_id = $1 ${all ? "" : "and b.status in ('open','review')"} order by b.created_at desc`, [mainId]);
    return Promise.all(rows.map((r) => this.toBranch(r)));
  }

  async create(p: Principal, mainId: string, input: { title: string; description?: string | undefined }): Promise<Branch> {
    // geschützter Hauptstand: Bearbeitende dürfen abzweigen, obwohl sie die Hauptdatei nicht ändern dürfen
    const acc = await this.d.access.requireFile(p, mainId, "read");
    if (!roleAllows(acc.role, "write") && !(acc.protectedMain && roleAllows(acc.baseRole, "write"))) this.d.access.check(p, acc.role, "write");
    this.d.access.check(p, "editor", "write"); // Token-Scope
    const { orgId, projectId } = acc;
    if (await this.d.sql.one("select 1 from branches where file_id = $1", [mainId])) throw httpError(400, "Branches von Branches gibt es nicht – bitte von der Hauptdatei abzweigen");
    const main = await this.d.files.get(mainId);
    if (!main) throw httpError(404, "Datei nicht gefunden");
    // seitenweise kopieren (Strang X): unveränderte Seiten als Blobs, ohne das gespeicherte Dokument zu laden
    const snap = await liveSnapshot(this.d.live, mainId);
    const doc = snap.doc;
    const meta = await this.d.docs.createFromLive(mainId, projectId, p.user?.id ?? null, `${main.name} ⎇ ${input.title}`, snap);
    await this.writeBase(meta.id, doc);
    // eingebundene Bibliotheken samt festgehaltener Version übernehmen – sonst fehlen im Branch alle Bibliothekskomponenten
    await this.d.sql.query("insert into file_libraries (file_id, library_id, pinned) select $1, library_id, pinned from file_libraries where file_id = $2 on conflict do nothing", [meta.id, mainId]);
    await this.d.sql.query("insert into branches (file_id, main_id, title, description, created_by, created_via) values ($1, $2, $3, $4, $5, $6)",
      [meta.id, mainId, input.title, input.description ?? "", p.user?.id ?? null, p.via]);
    await this.d.audit(p, { orgId, action: "branch.created", targetType: "file", targetId: mainId, data: { branch: meta.id, title: input.title } });
    this.d.hub.emit(mainId, "branch", { id: meta.id, status: "open" });
    return this.get(p, meta.id);
  }

  /** Dokument einer Seite des Vergleichs zum Rendern (Bilder vorher/nachher, Welle 13.2) */
  async sideDocument(p: Principal, id: string, side: BranchSide) {
    const b = await this.get(p, id);
    if (side === "main") { await this.d.access.requireFile(p, b.mainId, "read"); return loadLiveDocument(this.d.docs, this.d.live, b.mainId); }
    const own = await loadLiveDocument(this.d.docs, this.d.live, id);
    if (side === "branch") return own;
    const base = await this.readBase(id);
    const document = { ...base, paths: { ...own.document.paths, ...base.paths } };
    return { ...own, document, children: buildChildIndex(document) };
  }

  /** Vorschau eines Merges: Änderungen beider Seiten, Konflikte und das Ergebnis mit den Entscheidungen */
  async preview(p: Principal, id: string, resolve: Record<string, Side> = {}): Promise<MergePreview> {
    const branch = await this.get(p, id);
    await this.d.access.requireFile(p, branch.mainId, "read");
    const [base, main, br] = await Promise.all([this.readBase(id), this.liveDoc(branch.mainId), this.liveDoc(id)]);
    const r = mergeDocuments(base, main, br, resolve);
    return {
      branch,
      branchChanges: diffDocuments(base, br),
      mainChanges: diffDocuments(base, main),
      conflicts: r.conflicts.map((c) => ({ ...c, main: describe(c.main), branch: describe(c.branch), ...(resolve[c.key] ? { resolution: resolve[c.key] } : {}) })),
      result: diffDocuments(main, r.doc),
      dropped: r.dropped,
    };
  }

  private async setStatus(p: Principal, id: string, status: BranchStatus, extra: { summary?: unknown } = {}) {
    await this.d.sql.query("update branches set status = $2, decided_by = $3, decided_at = case when $2 in ('merged','closed') then now() else decided_at end, merge_summary = coalesce($4, merge_summary) where file_id = $1",
      [id, status, ["merged", "closed"].includes(status) ? (p.user?.id ?? null) : null, extra.summary === undefined ? null : JSON.stringify(extra.summary)]);
  }

  private async event(p: Principal, b: Branch, action: string, data: Record<string, unknown> = {}) {
    const { orgId } = await this.d.access.requireFile(p, b.id, "read");
    await this.d.audit(p, { orgId, action, targetType: "file", targetId: b.mainId, data: { branch: b.id, title: b.title, ...data } });
    this.d.hub.emit(b.mainId, "branch", { id: b.id, action });
    this.d.hub.emit(b.id, "branch", { id: b.id, action });
  }

  /**
   * Wer einen Branch prüfen kann: Mitglieder der Organisation mit Bearbeitungsrecht an der Hauptdatei (bei geschütztem
   * Hauptstand zählt die Rolle ohne Schutz) – außer der Person, die fragt.
   */
  async reviewerCandidates(p: Principal, id: string): Promise<{ id: string; name: string; email: string }[]> {
    const b = await this.get(p, id);
    const { orgId } = await this.d.access.requireFile(p, b.mainId, "read");
    const members = await this.d.sql.query<{ id: string; email: string; name: string; is_admin: boolean; disabled: boolean }>(
      "select u.id, u.email, u.name, u.is_admin, u.disabled from org_members m join users u on u.id = m.user_id where m.org_id = $1 and not u.disabled order by u.name", [orgId]);
    const out: { id: string; name: string; email: string }[] = [];
    for (const u of members) {
      if (u.id === p.user?.id) continue;
      const r = await this.d.access.fileRole({ user: { id: u.id, email: u.email, name: u.name, isAdmin: u.is_admin, disabled: u.disabled }, via: "session" }, b.mainId);
      if (roleAllows(r?.role, "write") || (r?.protectedMain && roleAllows(r.baseRole, "write"))) out.push({ id: u.id, name: u.name, email: u.email });
    }
    return out;
  }

  /**
   * Review anfragen, optional mit Prüfenden (nur Mitglieder mit Bearbeitungsrecht an der Hauptdatei). Prüfende
   * bekommen eine E-Mail, wenn der Versand eingerichtet ist (`mailed`); sonst sehen sie die Anfrage am Branch.
   */
  async requestReview(p: Principal, id: string, note?: string, reviewers: string[] = []): Promise<{ branch: Branch; requested: string[]; mailed: boolean }> {
    await this.d.access.requireFile(p, id, "develop");
    const b = await this.get(p, id);
    if (b.status !== "open" && b.status !== "review") throw httpError(409, "Branch ist schon abgeschlossen");
    let requested: string[] = [];
    if (reviewers.length) {
      const allowed = new Set((await this.reviewerCandidates(p, id)).map((c) => c.id));
      const bad = reviewers.filter((r) => !allowed.has(r));
      if (bad.length) throw httpError(400, "Prüfen können nur Mitglieder mit Bearbeitungsrecht an der Hauptdatei");
      requested = [...new Set(reviewers)].filter((r) => !b.reviewers.some((x) => x.id === r));
    }
    await this.setStatus(p, id, "review");
    if (note?.trim()) await this.d.sql.query("insert into branch_reviews (id, branch_id, user_id, verdict, comment) values ($1, $2, $3, 'comment', $4)", [randomUUID(), id, p.user?.id ?? null, note.trim()]);
    for (const r of requested) await this.d.sql.query("insert into branch_reviewers (branch_id, user_id, requested_by) values ($1, $2, $3) on conflict do nothing", [id, r, p.user?.id ?? null]);
    await this.event(p, b, "branch.review_requested", requested.length ? { reviewers: requested } : {});
    const mailed = !!this.d.mailer?.enabled && requested.length > 0;
    if (requested.length) {
      this.d.mailer?.notify(requested, p.user?.id, `Review angefragt: ${b.title}`,
        [`${p.user?.name ?? "Ein Agent"} bittet dich, den Branch „${b.title}“ von „${b.mainName}“ zu prüfen.`, ...(b.description ? [b.description] : []), ...(note?.trim() ? [note.trim()] : [])],
        `/file/${id}?panel=branches`, "Branch prüfen");
      // Glocke in Moqli – auch ohne E-Mail-Versand
      await this.d.notifications?.add(requested, p.user?.id, { kind: "review", title: `${p.user?.name ?? "Ein Agent"} bittet um ein Review: ${b.title}`,
        body: `Branch von „${b.mainName}“${note?.trim() ? ` – ${note.trim()}` : ""}`, link: `/file/${id}?panel=branches`, fileId: id, actorId: p.user?.id });
    }
    return { branch: await this.get(p, id), requested, mailed };
  }

  async review(p: Principal, id: string, verdict: Verdict, comment = ""): Promise<Branch> {
    await this.d.access.requireFile(p, id, "comment");
    const b = await this.get(p, id);
    if (b.status === "merged" || b.status === "closed") throw httpError(409, "Branch ist schon abgeschlossen");
    if (verdict !== "comment" && b.createdBy && b.createdBy.id === p.user?.id && p.via !== "token") throw httpError(400, "Den eigenen Branch kann man nicht freigeben – bitte jemand anderen um ein Review");
    if (verdict === "changes" && !comment.trim()) throw httpError(400, "Bitte beschreiben, was geändert werden soll");
    await this.d.sql.query("insert into branch_reviews (id, branch_id, user_id, verdict, comment) values ($1, $2, $3, $4, $5)", [randomUUID(), id, p.user?.id ?? null, verdict, comment.trim()]);
    await this.event(p, b, `branch.reviewed`, { verdict });
    // Mail bei einem Review: an die Person, die den Branch angelegt hat
    if (b.createdBy) {
      this.d.mailer?.notify([b.createdBy.id], p.user?.id, `${verdict === "approve" ? "Freigegeben" : verdict === "changes" ? "Änderungen verlangt" : "Kommentar"}: ${b.title}`,
        [`${p.user?.name ?? "Ein Agent"} ${VERDICT_TEXT[verdict]} „${b.title}“.`, ...(comment.trim() ? [comment.trim()] : [])], `/file/${id}?panel=branches`, "Branch öffnen");
      await this.d.notifications?.add([b.createdBy.id], p.user?.id, { kind: "review", title: `${p.user?.name ?? "Ein Agent"} ${VERDICT_TEXT[verdict]} „${b.title}“`,
        body: comment.trim(), link: `/file/${id}?panel=branches`, fileId: id, actorId: p.user?.id });
    }
    return this.get(p, id);
  }

  /**
   * Branch in die Hauptdatei übernehmen. Offene Konflikte müssen entschieden sein (`resolve`), sonst 409 mit der
   * Liste. Danach wird die Hauptdatei als Version gespeichert („Merge: <Titel>“).
   */
  async merge(p: Principal, id: string, resolve: Record<string, Side> = {}, opts: { requireApproval?: boolean | undefined; force?: boolean | undefined } = {}) {
    const b = await this.get(p, id);
    // geschützter Hauptstand: nur mit Freigabe; dann dürfen auch Bearbeitende zusammenführen
    const acc = await this.d.access.requireFile(p, b.mainId, "read");
    if (acc.protectedMain) {
      if (!roleAllows(acc.baseRole, "write")) this.d.access.check(p, acc.role, "write");
      this.d.access.check(p, "editor", "write"); // Token-Scope
      if (b.approvals < 1 && !(opts.force && roleAllows(acc.role, "manage"))) throw Object.assign(httpError(409, "Hauptstand geschützt: Zusammenführen erst nach Freigabe im Review"), { code: "protected-main" });
    } else this.d.access.check(p, acc.role, "write");
    if (b.status === "merged" || b.status === "closed") throw httpError(409, "Branch ist schon abgeschlossen");
    if (opts.requireApproval && b.approvals < 1) throw httpError(409, "Noch keine Freigabe im Review");
    if (b.changesRequested > 0 && b.approvals === 0 && !opts.force) throw httpError(409, "Im Review wurden Änderungen verlangt – trotzdem zusammenführen mit force");
    const [base, br] = await Promise.all([this.readBase(id), this.liveDoc(id)]);
    // seitenweise: nur Kopf und die Seiten der geänderten Knoten schreiben (scopedchange.ts)
    const out = await this.d.live.changeScoped(p, b.mainId, (main) => {
      const r = mergeDocuments(base, main, br, resolve);
      if (r.unresolved.length) {
        throw Object.assign(httpError(409, `${r.unresolved.length} Konflikt(e) offen – bitte je Konflikt „main“ oder „branch“ wählen`), { conflicts: r.unresolved });
      }
      return { state: r, ...documentScope(main, r.doc) };
    }, (ydoc, main, r) => {
      const applied = applyDocument(ydoc, main, r.doc, "branch");
      return { applied, taken: r.taken, dropped: r.dropped, conflicts: r.conflicts.length, assets: r.doc.assets };
    });
    await this.d.docs.copyAssets(id, b.mainId, out.assets);
    const saved = await this.d.live.commit(p, b.mainId, (doc) => this.d.roundtrip.saveDocumentVersion(p, b.mainId, doc, `Merge: ${b.title}`, false, true), true);
    const summary = { ...out.taken, conflicts: out.conflicts, dropped: out.dropped.length, version: saved.version };
    await this.setStatus(p, id, "merged", { summary });
    await this.event(p, b, "branch.merged", summary);
    return { branch: await this.get(p, id), summary };
  }

  /** Änderungen der Hauptdatei in den Branch holen; danach ist der jetzige Stand der Hauptdatei die neue Basis */
  async updateFromMain(p: Principal, id: string, resolve: Record<string, Side> = {}) {
    await this.d.access.requireFile(p, id, "write");
    const b = await this.get(p, id);
    if (b.status === "merged" || b.status === "closed") throw httpError(409, "Branch ist schon abgeschlossen");
    const [base, main] = await Promise.all([this.readBase(id), this.liveDoc(b.mainId)]);
    // Gegenrichtung: „main“-Seite des Merges ist hier der Branch; Entscheidungen beziehen sich weiterhin auf main/branch
    const flip = (s: Side): Side => (s === "main" ? "branch" : "main");
    const res = await this.d.live.changeScoped(p, id, (cur) => {
      const r = mergeDocuments(base, cur, main, Object.fromEntries(Object.entries(resolve).map(([k, v]) => [k, flip(v)])));
      if (r.unresolved.length) throw Object.assign(httpError(409, `${r.unresolved.length} Konflikt(e) offen – bitte je Konflikt „main“ oder „branch“ wählen`), { conflicts: r.unresolved });
      return { state: r, ...documentScope(cur, r.doc) };
    }, (ydoc, cur, r) => ({ applied: applyDocument(ydoc, cur, r.doc, "branch"), taken: r.taken, assets: r.doc.assets }));
    await this.d.docs.copyAssets(b.mainId, id, res.assets);
    await this.writeBase(id, main);
    await this.d.sql.query("update branches set base_at = now() where file_id = $1", [id]);
    await this.event(p, b, "branch.updated", res.taken);
    return { branch: await this.get(p, id), taken: res.taken };
  }

  async close(p: Principal, id: string): Promise<Branch> {
    const { role } = await this.d.access.requireFile(p, id, "develop");
    const b = await this.get(p, id);
    if (b.status === "merged" || b.status === "closed") throw httpError(409, "Branch ist schon abgeschlossen");
    if (b.createdBy?.id !== p.user?.id && !roleAllows(role, "write")) throw httpError(403, "Nur eigene Branches oder mit Bearbeitungsrecht");
    await this.setStatus(p, id, "closed");
    await this.event(p, b, "branch.closed");
    return this.get(p, id);
  }
}
