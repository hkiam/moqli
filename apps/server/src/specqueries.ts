/**
 * Specs über REST (/api/q/<name>) und MCP (Welle 10.1): Markdown-Dokumente auf der Fläche lesen und schreiben.
 * Agenten beginnen damit „Idee → Spec → Screens → Code“: erst list_specs/get_spec lesen, dann Screens bauen und
 * mit Verweisen (`moqli://node/<id>`) in der Spec festhalten. Schreiben läuft wie propose_changes über einen
 * Änderungssatz (Vorschlag mit Review; apply: true wendet mit Bearbeitungsrecht sofort an).
 */
import { z } from "zod";
import { brokenRefs, buildChildIndex, isPartial, nodeLink, pageOf, SPEC_MAX_LENGTH, SPEC_SIZE, specOutline, specRefs, specTasks, specTitle, type MoqliDocument, type Node, type Op } from "@moqli/model";
import type { LoadedDocument } from "./documents.ts";
import type { Query, QueryContext } from "./queries.ts";
import { currentPages } from "./allpages.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.string().describe("Datei-ID aus list_files");
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });

/** Spec-Ebenen einer Datei in Seitenreihenfolge (ohne interne Seiten) */
export function listSpecs(d: Pick<LoadedDocument, "document" | "children">): Node[] {
  const doc = d.document;
  const out: Node[] = [];
  const visit = (id: string) => {
    for (const k of d.children.get(id) ?? []) {
      if (k.type === "spec" && k.spec) out.push(k);
      else if (k.type === "page" ? !k.internal : true) visit(k.id);
    }
  };
  visit(doc.rootId);
  return out;
}

/**
 * Specs großer Dateien Seite für Seite (Strang AK): je Seite die Specs in Ebenenreihenfolge (wie `listSpecs`), die
 * Seitenreihenfolge aus dem Kopf. undefined → ganzes Dokument wie bisher.
 */
async function specsByPage(ctx: QueryContext, fileId: string): Promise<{ page: Node | undefined; spec: Node }[] | undefined> {
  const r = await currentPages(ctx, fileId, "specs", (c) => {
    const children = buildChildIndex({ nodes: c.nodes } as MoqliDocument);
    const out: Node[] = [];
    const visit = (id: string) => { for (const k of children.get(id) ?? []) { if (k.type === "spec" && k.spec) out.push(k); else visit(k.id); } };
    visit(c.pageId);
    return out;
  }, { visibleOnly: true });
  if (!r) return undefined;
  const byPage = new Map(r.pages.map((p) => [p.id, p.value]));
  const out: { page: Node | undefined; spec: Node }[] = [];
  // wie `listSpecs`: Kinder der Wurzel in Ebenenreihenfolge; Inhalte außerhalb von Seiten stehen im Kopf (ohne Seite)
  const headKids = buildChildIndex(r.head);
  const visit = (n: Node) => { if (n.type === "spec" && n.spec) out.push({ page: undefined, spec: n }); else for (const k of headKids.get(n.id) ?? []) visit(k); };
  for (const top of headKids.get(r.head.rootId) ?? []) {
    if (top.type !== "page") visit(top);
    else if (!top.internal) for (const spec of byPage.get(top.id) ?? []) out.push({ page: top, spec });
  }
  return out;
}

/** Kurzform einer Spec für Listen (`page`: Seite, sonst aus dem Dokument) */
function summary(doc: MoqliDocument, n: Node, page: Node | undefined | null = null) {
  const md = n.spec?.markdown ?? "";
  if (page === null) { const pid = pageOf(doc, n.id); page = pid ? doc.nodes[pid] : undefined; }
  const tasks = specTasks(md);
  return {
    id: n.id, name: n.name, title: specTitle(md) ?? n.name, page: page ? { id: page.id, name: page.name } : null,
    headings: specOutline(md).filter((h) => h.level <= 2).map((h) => h.text).slice(0, 30),
    refs: specRefs(md).length, ...(tasks.total ? { tasks } : {}), length: md.length,
  };
}

/** Spec zu nodeId; ohne nodeId die einzige der Datei (bei mehreren Fehler mit Liste) */
function pick(d: Pick<LoadedDocument, "document" | "children">, nodeId?: string): Node {
  if (nodeId) {
    const n = d.document.nodes[nodeId];
    if (!n) throw notFound(`Knoten ${nodeId}`);
    if (n.type !== "spec") throw bad(`${n.name} (${nodeId}) ist keine Spec, sondern ${n.type} – list_specs nennt die Specs der Datei`);
    return n;
  }
  return only(listSpecs(d));
}

/**
 * Spec samt Dokument für ihre Verweise: große Dateien über die Liste je Seite und die Seitenpakete der Spec und ihrer
 * Verweisziele (Strang AK), sonst das ganze Dokument.
 */
async function specFor(ctx: QueryContext, fileId: string, nodeId?: string): Promise<{ d: Pick<LoadedDocument, "document" | "children">; n: Node }> {
  const id = nodeId ?? (await specsByPage(ctx, fileId).then((l) => l && only(l.map((x) => x.spec)).id));
  if (!id) { const d = await ctx.loadDoc(fileId); return { d, n: pick(d) }; }
  const p = await ctx.loadDocFor(fileId, [id]);
  if (!isPartial(p.document)) return { d: p, n: pick(p, nodeId) };
  const n = pick(p, id);
  const d = await ctx.loadDocFor(fileId, [n.id, ...specRefs(n.spec?.markdown ?? "").map((r) => r.id)]);
  return { d, n: d.document.nodes[n.id] ?? n };
}

/** die einzige Spec (bei keiner bzw. mehreren Fehler mit Liste) */
function only(all: Node[]): Node {
  if (all.length === 1) return all[0]!;
  if (!all.length) throw notFound("Spec (die Datei hat keine; update_spec ohne nodeId legt eine an)");
  throw bad(`Die Datei hat ${all.length} Specs – nodeId angeben: ${all.map((n) => `${n.id} „${n.name}“`).join(", ")}`);
}

/** Verweise mit Name und Typ der Ziele (fehlende als missing) */
function resolveRefs(doc: MoqliDocument, md: string) {
  return specRefs(md).map((r) => {
    const t = doc.nodes[r.id];
    return t ? { id: r.id, label: r.label, name: t.name, type: t.type, page: doc.nodes[pageOf(doc, r.id) ?? ""]?.name } : { id: r.id, label: r.label, missing: true };
  });
}

/** Freie Stelle rechts neben dem Inhalt der Seite */
function freeSpot(d: Pick<LoadedDocument, "children">, pageId: string): { x: number; y: number } {
  const kids = d.children.get(pageId) ?? [];
  if (!kids.length) return { x: 0, y: 0 };
  let right = -Infinity, top = Infinity;
  for (const k of kids) { right = Math.max(right, k.transform[4] + k.size.x); top = Math.min(top, k.transform[5]); }
  return { x: Math.round(right + 120), y: Math.round(top) };
}

async function requirementsOf(ctx: QueryContext, fileId: string, nodeId: string) {
  try {
    return (await ctx.requirements.list(ctx.principal, fileId, nodeId)).map((r) => ({
      id: r.id, title: r.title, status: r.status, criteria: r.criteria.map((c) => ({ text: c.text, done: c.done })),
      issues: r.issues.map((i) => ({ system: i.system, key: i.key, url: i.url, ...(i.title ? { title: i.title } : {}), ...(i.state ? { state: i.state } : {}) })),
    }));
  } catch { return []; }
}

export const specQueries = [
  define({
    name: "list_specs",
    title: "Specs einer Datei",
    description: "Specs (Markdown-Dokumente auf der Fläche: Idee, Ziele, Anforderungen, Abläufe) einer Datei mit Titel, Seite, Hauptüberschriften, Zahl der Verweise auf Frames und offenen Aufgaben. Agenten lesen die Spec zuerst (get_spec), bevor sie Screens bauen oder Code erzeugen: „Idee → Spec → Screens → Code“ in einer Datei.",
    input: { fileId },
    async run(ctx, { fileId }) {
      const found = await specsByPage(ctx, fileId);
      const d = found ? undefined : await ctx.loadDoc(fileId);
      const specs = found ? found.map((x) => summary(undefined as unknown as MoqliDocument, x.spec, x.page)) : listSpecs(d!).map((n) => summary(d!.document, n));
      return { json: { specs, ...(specs.length ? {} : { hint: "Keine Spec in der Datei. update_spec ohne nodeId legt eine an (Vorschlag)." }) } };
    },
  }),
  define({
    name: "get_spec",
    title: "Spec lesen",
    description: "Markdown-Inhalt einer Spec mit Gliederung, Aufgaben, aufgelösten Verweisen (Links moqli://node/<id> auf Frames und Komponenten: Name, Typ, Seite; fehlende als missing) und den Anforderungen samt verknüpften Tickets (Redmine, Jira, GitLab …) an der Spec. Ohne nodeId die einzige Spec der Datei. Vor dem Bauen von Screens und vor generate_code lesen.",
    input: { fileId, nodeId: z.string().max(200).optional().describe("ID der Spec (list_specs)") },
    async run(ctx, { fileId, nodeId }) {
      const { d, n } = await specFor(ctx, fileId, nodeId);
      const md = n.spec?.markdown ?? "";
      return { json: {
        ...summary(d.document, n), markdown: md, outline: specOutline(md), refs: resolveRefs(d.document, md),
        requirements: await requirementsOf(ctx, fileId, n.id),
        hint: `Verweise auf Ebenen schreiben: [Name](${nodeLink("<id>")}). Ändern mit update_spec (ganzer Text).`,
      } };
    },
  }),
  define({
    name: "update_spec",
    title: "Spec schreiben",
    description: [
      "Schreibt den Markdown-Inhalt einer Spec (ersetzt den ganzen Text) oder legt ohne nodeId eine neue Spec an (auf pageId bzw. der ersten Seite, rechts neben dem Inhalt; name optional, sonst die erste Überschrift).",
      `Markdown: Überschriften, Listen, Aufgaben (- [ ] / - [x]), Tabellen, Code, Zitate; Verweise auf Frames und Komponenten als [Name](${nodeLink("<id>")}).`,
      "Wie propose_changes entsteht ein Änderungssatz, den Menschen im Editor annehmen oder verwerfen; apply: true wendet ihn mit Bearbeitungsrecht sofort an. Braucht Rolle Entwickeln und Scope write.",
    ].join(" "),
    input: {
      fileId, nodeId: z.string().max(200).optional().describe("ID der Spec; fehlt = neue Spec anlegen"),
      markdown: z.string().max(SPEC_MAX_LENGTH),
      name: z.string().min(1).max(200).optional().describe("Name der Ebene (Standard: erste Überschrift)"),
      pageId: z.string().max(200).optional().describe("Nur beim Anlegen: Seite"),
      x: z.number().optional(), y: z.number().optional(),
      width: z.number().min(120).max(4000).optional(), height: z.number().min(80).max(20000).optional(),
      title: z.string().min(1).max(200).optional().describe("Titel des Änderungssatzes"),
      description: z.string().max(5000).optional(),
      apply: z.boolean().optional().describe("sofort anwenden statt vorschlagen (Bearbeitungsrecht)"),
    },
    action: "develop",
    async run(ctx, input) {
      // große Dateien: Seitenpaket der Spec bzw. der Zielseite und der Verweisziele (Strang AK)
      const visible = (await ctx.files.get(input.fileId))?.pages.filter((p) => !p.internal) ?? [];
      const anchor = input.nodeId ?? (input.pageId ? visible.find((p) => p.id === input.pageId)?.id : visible[0]?.id);
      const d = await ctx.loadDocFor(input.fileId, [...(anchor ? [anchor] : []), ...specRefs(input.markdown).map((r) => r.id)]);
      const doc = d.document;
      let ops: Op[];
      let target: Node | undefined;
      if (input.nodeId) {
        target = pick(d, input.nodeId);
        ops = [{ op: "update", id: target.id, props: { markdown: input.markdown, ...(input.name ? { name: input.name } : {}), ...(input.width !== undefined ? { width: input.width } : {}), ...(input.height !== undefined ? { height: input.height } : {}), ...(input.x !== undefined ? { x: input.x } : {}), ...(input.y !== undefined ? { y: input.y } : {}) } }];
      } else {
        const pages = d.meta.pages.filter((p) => !p.internal);
        const page = input.pageId ? pages.find((p) => p.id === input.pageId) : pages[0];
        if (!page) throw notFound(`Seite ${input.pageId ?? ""}`.trim());
        const at = freeSpot(d, page.id);
        ops = [{ op: "create", ref: "spec", type: "spec", parent: page.id, props: {
          markdown: input.markdown, ...(input.name ? { name: input.name } : {}),
          x: input.x ?? at.x, y: input.y ?? at.y, width: input.width ?? SPEC_SIZE.x, height: input.height ?? SPEC_SIZE.y,
        } }];
      }
      const title = input.title ?? (target ? `Spec „${target.name}“ aktualisieren` : `Spec „${input.name ?? specTitle(input.markdown) ?? "Spec"}“ anlegen`);
      const broken = brokenRefs(input.markdown, (id) => !!doc.nodes[id]).map((r) => r.id);
      const warnings = broken.length ? { warnings: [`Verweise auf unbekannte Ebenen: ${broken.join(", ")}`] } : {};
      if (input.apply) {
        const { changeSet, plan } = await ctx.changeSets.proposeApplied(ctx.principal, input.fileId, { title, description: input.description, ops });
        const id = target?.id ?? plan.refs["spec"];
        return { json: { changeSet: changeSet.id, status: changeSet.status, nodeId: id, ...warnings, hint: "Angewendet; get_spec liest den neuen Stand." } };
      }
      const r = await ctx.changeSets.propose(ctx.principal, input.fileId, { title, description: input.description, ops });
      return { json: { changeSet: r.changeSet.id, status: r.changeSet.status, ...(target ? { nodeId: target.id } : {}), ...warnings, hint: "Vorschlag angelegt; angenommen wird im Editor (oder mit apply_change_set, wenn du bearbeiten darfst)." } };
    },
  }),
];
