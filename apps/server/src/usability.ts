/**
 * Usability-Tests auf Prototypen: Aufgaben (Start-Bildschirm, Ziel-Bildschirme, Zeitlimit) an einer Datei, ein
 * öffentlicher Testlink ohne Anmeldung, Testläufe mit Klickpfaden und Klicks je Bildschirm. Die Auswertung fasst
 * je Aufgabe Erfolg, Zeit, Fehlklicks, Einschätzung (SEQ 1–7) und die häufigsten Pfade zusammen.
 *
 * Der Testlink zeigt nur den Prototyp der gespeicherten Version (keine Kommentare, keine Ebenen, kein Editor).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { httpError, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { DocumentService } from "./documents.ts";
import { iso } from "./services.ts";

export const TEST_STATUS = ["draft", "open", "closed"] as const;
export type TestStatus = (typeof TEST_STATUS)[number];
export const OUTCOMES = ["success", "gave-up", "timeout"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const taskInput = z.object({
  id: z.string().regex(/^[\w-]{1,40}$/).optional(),
  title: z.string().trim().min(1, "Aufgabe ohne Titel").max(200),
  description: z.string().max(2000).default(""),
  /** Start-Bildschirm (oberster Frame) */
  start: z.string().min(1).max(100),
  /** Ziel-Bildschirme: Die Aufgabe ist gelöst, sobald einer davon erscheint */
  success: z.array(z.string().min(1).max(100)).min(1, "Mindestens ein Ziel-Bildschirm").max(20),
  timeLimitSec: z.number().int().min(10).max(3600).optional(),
});
export type UsabilityTask = z.infer<typeof taskInput> & { id: string };

export const testInput = z.object({
  title: z.string().trim().min(1).max(200),
  intro: z.string().max(5000).default(""),
  tasks: z.array(taskInput).max(20).default([]),
  status: z.enum(TEST_STATUS).optional(),
});

const step = z.object({ screen: z.string().max(100), t: z.number().min(0).max(36e5) });
const click = z.object({ screen: z.string().max(100), x: z.number().min(-1e5).max(1e5), y: z.number().min(-1e5).max(1e5), t: z.number().min(0).max(36e5), hit: z.boolean() });
export const resultInput = z.object({
  taskId: z.string().max(40),
  outcome: z.enum(OUTCOMES),
  durationMs: z.number().int().min(0).max(36e5),
  path: z.array(step).max(500),
  clicks: z.array(click).max(1000),
  /** Einschätzung „Wie leicht war die Aufgabe?“ 1 (sehr schwer) … 7 (sehr leicht) */
  rating: z.number().int().min(1).max(7).optional(),
  comment: z.string().max(2000).optional(),
});
export type TaskResult = z.infer<typeof resultInput>;

/** Änderungen: ohne Vorgaben (sonst überschreibt ein Statuswechsel Einleitung und Aufgaben) */
export const testPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  intro: z.string().max(5000).optional(),
  tasks: z.array(taskInput).max(20).optional(),
  status: z.enum(TEST_STATUS).optional(),
});

export const sessionInput = z.object({
  participant: z.string().trim().max(100).optional(),
  viewport: z.object({ w: z.number().int().min(0).max(20000), h: z.number().int().min(0).max(20000) }).optional(),
});

export interface UsabilityTest {
  id: string; fileId: string; title: string; intro: string; tasks: UsabilityTask[]; status: TestStatus;
  token: string; path: string; sessions: number; completed: number;
  createdBy: { id: string; name: string } | null; createdAt: string | null; updatedAt: string | null;
}

export interface TaskSummary {
  taskId: string; title: string; attempts: number; success: number; gaveUp: number; timeout: number;
  successRate: number | null; medianMs: number | null; misclicksPerAttempt: number | null; directRate: number | null;
  rating: number | null;
  /** häufigste Pfade (Bildschirm-IDs) mit Anzahl und Anteil erfolgreicher Läufe */
  paths: { screens: string[]; count: number; success: number }[];
  /** Klicks je Bildschirm (für die Heatmap; höchstens 2000 je Bildschirm) */
  clicks: Record<string, { x: number; y: number; hit: boolean }[]>;
  comments: string[];
}

interface Row {
  id: string; file_id: string; title: string; intro: string; tasks: UsabilityTask[]; status: TestStatus; token: string;
  created_by: string | null; creator: string | null; created_at: Date; updated_at: Date; sessions?: string; completed?: string;
}
interface SessionRow { id: string; test_id: string; participant: string | null; results: TaskResult[]; started_at: Date; finished_at: Date | null }

const SELECT = `select t.*, u.name as creator,
  (select count(*) from usability_sessions s where s.test_id = t.id) as sessions,
  (select count(*) from usability_sessions s where s.test_id = t.id and s.finished_at is not null) as completed
  from usability_tests t left join users u on u.id = t.created_by`;

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2); };
const ratio = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);

/** Pfad ohne direkte Wiederholungen (Overlays, erneutes Laden desselben Bildschirms) */
export const compactPath = (path: { screen: string }[]) => path.map((p) => p.screen).filter((s, i, a) => i === 0 || a[i - 1] !== s);

/** Auswertung je Aufgabe */
export function summarizeTask(task: UsabilityTask, results: TaskResult[]): TaskSummary {
  const rs = results.filter((r) => r.taskId === task.id);
  const ok = rs.filter((r) => r.outcome === "success");
  // direkter Erfolg: kürzester Pfad, der unter den erfolgreichen vorkommt
  const okPaths = ok.map((r) => compactPath(r.path));
  const shortest = okPaths.length ? Math.min(...okPaths.map((p) => p.length)) : 0;
  const byPath = new Map<string, { screens: string[]; count: number; success: number }>();
  for (const r of rs) {
    const screens = compactPath(r.path);
    const k = screens.join(">");
    const e = byPath.get(k) ?? { screens, count: 0, success: 0 };
    e.count++;
    if (r.outcome === "success") e.success++;
    byPath.set(k, e);
  }
  const clicks: TaskSummary["clicks"] = {};
  for (const r of rs) for (const c of r.clicks) { const list = (clicks[c.screen] ??= []); if (list.length < 2000) list.push({ x: Math.round(c.x), y: Math.round(c.y), hit: c.hit }); }
  const ratings = rs.flatMap((r) => (r.rating ? [r.rating] : []));
  return {
    taskId: task.id, title: task.title, attempts: rs.length,
    success: ok.length, gaveUp: rs.filter((r) => r.outcome === "gave-up").length, timeout: rs.filter((r) => r.outcome === "timeout").length,
    successRate: ratio(ok.length, rs.length),
    medianMs: median(ok.map((r) => r.durationMs)),
    misclicksPerAttempt: rs.length ? Math.round((rs.reduce((s, r) => s + r.clicks.filter((c) => !c.hit).length, 0) / rs.length) * 10) / 10 : null,
    directRate: ratio(okPaths.filter((p) => p.length === shortest).length, rs.length),
    rating: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
    paths: [...byPath.values()].sort((a, b) => b.count - a.count).slice(0, 8),
    clicks,
    comments: rs.flatMap((r) => (r.comment?.trim() ? [r.comment.trim()] : [])).slice(0, 100),
  };
}

export class UsabilityTests {
  constructor(private readonly d: { sql: Sql; access: Access; docs: DocumentService; audit(p: Principal, e: { orgId?: string; action: string; targetType?: string; targetId?: string; data?: unknown }): Promise<void> }) {}

  private toTest(r: Row): UsabilityTest {
    return {
      id: r.id, fileId: r.file_id, title: r.title, intro: r.intro, tasks: r.tasks, status: r.status, token: r.token,
      path: `/t/${r.token}`, sessions: Number(r.sessions ?? 0), completed: Number(r.completed ?? 0),
      createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
  }

  /** Aufgaben prüfen: Start und Ziele müssen Frames der Datei sein; IDs vergeben */
  private async checkTasks(fileId: string, tasks: z.infer<typeof taskInput>[]): Promise<UsabilityTask[]> {
    const doc = (await this.d.docs.load(fileId)).document;
    const seen = new Set<string>();
    return tasks.map((t, i) => {
      for (const id of [t.start, ...t.success]) {
        const n = doc.nodes[id];
        if (!n || !["frame", "component", "instance", "section"].includes(n.type)) throw httpError(400, `Aufgabe ${i + 1}: ${id} ist kein Frame der gespeicherten Version`);
      }
      let id = t.id ?? `a${i + 1}`;
      while (seen.has(id)) id = `${id}x`;
      seen.add(id);
      return { ...t, id };
    });
  }

  private async row(id: string): Promise<Row> {
    const r = await this.d.sql.one<Row>(`${SELECT} where t.id = $1`, [id]);
    if (!r) throw httpError(404, "Test nicht gefunden");
    return r;
  }

  async list(p: Principal, fileId: string): Promise<UsabilityTest[]> {
    await this.d.access.requireFile(p, fileId, "read");
    return (await this.d.sql.query<Row>(`${SELECT} where t.file_id = $1 order by t.created_at desc`, [fileId])).map((r) => this.toTest(r));
  }

  async get(p: Principal, id: string): Promise<UsabilityTest> {
    const r = await this.row(id);
    await this.d.access.requireFile(p, r.file_id, "read");
    return this.toTest(r);
  }

  async create(p: Principal, fileId: string, input: z.input<typeof testInput>): Promise<UsabilityTest> {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    const v = testInput.parse(input);
    const tasks = await this.checkTasks(fileId, v.tasks);
    const id = randomUUID();
    await this.d.sql.query("insert into usability_tests (id, file_id, title, intro, tasks, status, token, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, fileId, v.title, v.intro, JSON.stringify(tasks), v.status ?? "draft", randomBytes(18).toString("base64url"), p.user?.id ?? null]);
    await this.d.audit(p, { orgId, action: "usability.created", targetType: "file", targetId: fileId, data: { id, title: v.title } });
    return this.get(p, id);
  }

  async update(p: Principal, id: string, input: z.input<typeof testPatch>): Promise<UsabilityTest> {
    const r = await this.row(id);
    await this.d.access.requireFile(p, r.file_id, "write");
    const v = testPatch.parse(input);
    const tasks = v.tasks ? await this.checkTasks(r.file_id, v.tasks) : undefined;
    // Aufgaben nach dem Start ändern verfälscht die Auswertung: nur Texte und neue Aufgaben
    if (tasks && Number(r.sessions ?? 0) > 0) {
      for (const old of r.tasks) {
        const t = tasks.find((x) => x.id === old.id);
        if (t && (t.start !== old.start || JSON.stringify(t.success) !== JSON.stringify(old.success))) throw httpError(409, `„${old.title}“ hat schon Testläufe – Start und Ziele lassen sich nicht mehr ändern (neue Aufgabe anlegen)`);
      }
    }
    await this.d.sql.query("update usability_tests set title = coalesce($2, title), intro = coalesce($3, intro), tasks = coalesce($4, tasks), status = coalesce($5, status), updated_at = now() where id = $1",
      [id, v.title ?? null, v.intro ?? null, tasks ? JSON.stringify(tasks) : null, v.status ?? null]);
    return this.get(p, id);
  }

  async remove(p: Principal, id: string): Promise<void> {
    const r = await this.row(id);
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "write");
    await this.d.sql.query("delete from usability_tests where id = $1", [id]);
    await this.d.audit(p, { orgId, action: "usability.deleted", targetType: "file", targetId: r.file_id, data: { id, title: r.title } });
  }

  /** Testlink neu erzeugen (der alte gilt nicht mehr) */
  async rotateToken(p: Principal, id: string): Promise<UsabilityTest> {
    const r = await this.row(id);
    await this.d.access.requireFile(p, r.file_id, "write");
    await this.d.sql.query("update usability_tests set token = $2, updated_at = now() where id = $1", [id, randomBytes(18).toString("base64url")]);
    return this.get(p, id);
  }

  async results(p: Principal, id: string) {
    const test = await this.get(p, id);
    const sessions = await this.d.sql.query<SessionRow>("select * from usability_sessions where test_id = $1 order by started_at", [id]);
    const all = sessions.flatMap((s) => s.results);
    return {
      test,
      sessions: sessions.map((s) => ({ id: s.id, participant: s.participant, startedAt: iso(s.started_at), finishedAt: iso(s.finished_at), tasks: s.results.length, success: s.results.filter((r) => r.outcome === "success").length })),
      tasks: test.tasks.map((t) => summarizeTask(t, all)),
    };
  }

  /** Alle Ergebnisse als CSV (eine Zeile je Aufgabe und Testlauf) */
  async csv(p: Principal, id: string): Promise<string> {
    const test = await this.get(p, id);
    const sessions = await this.d.sql.query<SessionRow>("select * from usability_sessions where test_id = $1 order by started_at", [id]);
    const nodes = (await this.d.docs.load(test.fileId)).document.nodes;
    const name = (id: string) => nodes[id]?.name ?? id;
    const q = (v: unknown) => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [["Testlauf", "Teilnehmende", "Beginn", "Aufgabe", "Ergebnis", "Dauer (s)", "Klicks", "Fehlklicks", "Einschätzung", "Pfad", "Kommentar"].join(";")];
    for (const s of sessions) for (const r of s.results) {
      const t = test.tasks.find((x) => x.id === r.taskId);
      lines.push([s.id.slice(0, 8), s.participant ?? "", iso(s.started_at), t?.title ?? r.taskId, { success: "gelöst", "gave-up": "aufgegeben", timeout: "Zeit abgelaufen" }[r.outcome],
        (r.durationMs / 1000).toFixed(1).replace(".", ","), r.clicks.length, r.clicks.filter((c) => !c.hit).length, r.rating ?? "", compactPath(r.path).map(name).join(" > "), r.comment ?? ""].map(q).join(";"));
    }
    return `﻿${lines.join("\r\n")}\r\n`;
  }

  // ---------- öffentlich über den Testlink ----------

  async byToken(token: string): Promise<Row> {
    if (!/^[\w-]{10,64}$/.test(token)) throw httpError(404, "Test nicht gefunden");
    const r = await this.d.sql.one<Row>(`${SELECT} where t.token = $1`, [token]);
    if (!r) throw httpError(404, "Test nicht gefunden");
    if (r.status === "draft") throw httpError(403, "Dieser Test ist noch nicht freigegeben");
    if (r.status === "closed") throw httpError(410, "Dieser Test ist beendet");
    return r;
  }

  async publicTest(token: string) {
    const r = await this.byToken(token);
    const d = await this.d.docs.load(r.file_id);
    const pageOf = (id: string) => { let n = d.document.nodes[id]; while (n && n.type !== "page") n = n.parentId ? d.document.nodes[n.parentId] : undefined; return n?.id; };
    return { title: r.title, intro: r.intro, fileId: r.file_id, version: d.meta.version, tasks: r.tasks.map((t) => ({ ...t, pageId: pageOf(t.start) })) };
  }

  async startSession(token: string, input: z.input<typeof sessionInput>, userAgent: string | undefined): Promise<{ id: string }> {
    const r = await this.byToken(token);
    const v = sessionInput.parse(input);
    const count = await this.d.sql.one<{ n: string }>("select count(*) as n from usability_sessions where test_id = $1", [r.id]);
    if (Number(count?.n ?? 0) >= 5000) throw httpError(429, "Zu viele Testläufe");
    const id = randomUUID();
    await this.d.sql.query("insert into usability_sessions (id, test_id, participant, user_agent, viewport) values ($1, $2, $3, $4, $5)",
      [id, r.id, v.participant || null, userAgent?.slice(0, 300) ?? null, v.viewport ? JSON.stringify(v.viewport) : null]);
    return { id };
  }

  private async session(token: string, sessionId: string): Promise<{ test: Row; s: SessionRow }> {
    const test = await this.byToken(token);
    if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw httpError(404, "Testlauf nicht gefunden");
    const s = await this.d.sql.one<SessionRow>("select * from usability_sessions where id = $1 and test_id = $2", [sessionId, test.id]);
    if (!s) throw httpError(404, "Testlauf nicht gefunden");
    if (s.finished_at) throw httpError(409, "Testlauf ist schon abgeschlossen");
    return { test, s };
  }

  async submit(token: string, sessionId: string, input: z.input<typeof resultInput>): Promise<{ ok: true }> {
    const { test, s } = await this.session(token, sessionId);
    const v = resultInput.parse(input);
    if (!test.tasks.some((t) => t.id === v.taskId)) throw httpError(400, "Unbekannte Aufgabe");
    const results = [...s.results.filter((r) => r.taskId !== v.taskId), v];
    await this.d.sql.query("update usability_sessions set results = $2 where id = $1", [s.id, JSON.stringify(results)]);
    return { ok: true };
  }

  async finish(token: string, sessionId: string): Promise<{ ok: true }> {
    const { s } = await this.session(token, sessionId);
    await this.d.sql.query("update usability_sessions set finished_at = now() where id = $1", [s.id]);
    return { ok: true };
  }
}
