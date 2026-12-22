/**
 * Code-Ebenen über REST (/api/q/<name>) und MCP: Code einer Ebene lesen, setzen (TSX mit `export default`, CSS,
 * Props), aus dem Design erzeugen oder entfernen. Der Quelltext wird vor dem Speichern übersetzt (Syntaxfehler → 400).
 * Ausgeführt wird er nur im Browser, in einem abgeschotteten iframe.
 */
import { z } from "zod";
import { transform } from "sucrase";
import { setNodeFields, type CodeLayer } from "@moqli/model";
import { codeLayerFromDesign, codeLayerOf } from "@moqli/io-code";
import type { Query } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
export const CODE_LAYER_TYPES = new Set(["frame", "component", "instance", "rectangle"]);
const MAX_SOURCE = 200_000;

/** Quelltext prüfen: übersetzbar und mit Standard-Export */
export function checkCodeSource(source: string): void {
  try { transform(source, { transforms: ["typescript", "jsx", "imports"], jsxRuntime: "automatic", production: true }); }
  catch (e) { throw bad(`Code lässt sich nicht übersetzen: ${(e as Error).message}`); }
  if (!/export\s+default\b/.test(source) && !/export\s+(function|const)\s+\w+/.test(source)) throw bad("Code braucht einen Export: `export default function Komponente() { … }`");
}

const describe = (c: CodeLayer | undefined, from?: string) => (c ? { source: c.source, css: c.css ?? null, props: c.props ?? {}, ...(c.repo ? { repo: c.repo } : {}), ...(from ? { from } : {}) } : null);

export const codeQueries = [
  define({
    name: "get_code_layer",
    title: "Code-Ebene lesen",
    description: "Code einer Ebene (TSX-Quelltext, CSS, Props). Bei Instanzen der Code der Hauptkomponente (from = deren ID); null, wenn die Ebene keine Code-Ebene ist.",
    input: { fileId, nodeId: z.string().max(400) },
    async run(ctx, { fileId, nodeId }) {
      // nur die Seite der Ebene samt Hülle (Hauptkomponente), docs/19 Phase 4 Strang S
      const doc = (await ctx.loadDocFor(fileId, [nodeId])).document;
      const n = doc.nodes[nodeId.split(";").pop()!];
      if (!n) throw notFound(`Knoten ${nodeId}`);
      const cl = codeLayerOf(doc, n);
      return { json: { nodeId, code: describe(cl?.code, cl && cl.holder.id !== n.id ? cl.holder.id : undefined) } };
    },
  }),
  define({
    name: "set_code_layer",
    title: "Code-Ebene setzen",
    description: "Macht eine Ebene (Frame, Komponente, Rechteck) zur Code-Ebene: eine React-Komponente in TSX mit `export default`, die im Editor, im Prototyp und im exportierten React-Projekt an Stelle der Ebene läuft; das Design bleibt als Vorschau. fromDesign=true erzeugt den Quelltext aus dem Design (CSS-Module). Erlaubte Importe: react, react-dom, ein CSS-Modul (Inhalt in css). repo: Repository (url, branch, path) für den Coding-Agenten. props: Werte, die der Komponente übergeben werden. remove=true macht wieder eine normale Ebene daraus. Braucht Scope write.",
    input: {
      fileId, nodeId: z.string().max(200),
      source: z.string().max(MAX_SOURCE).optional(), css: z.string().max(MAX_SOURCE).nullable().optional(),
      props: z.record(z.string().regex(/^[A-Za-z_$][\w$]*$/), z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
      fromDesign: z.boolean().optional(), remove: z.boolean().optional(),
      repo: z.object({ url: z.string().min(1).max(500), branch: z.string().max(200).optional(), path: z.string().max(500).optional() }).nullable().optional()
        .describe("Anbindung an ein Repository (GitLab): Chat-Aufträge der Code-Ebene gehen dann an den Coding-Agenten; null entfernt sie"),
    },
    action: "write",
    async run(ctx, input) {
      if (input.nodeId.includes(";")) throw bad("Ebene in einer Instanz – den Code an der Hauptkomponente setzen");
      if (input.source !== undefined) checkCodeSource(input.source);
      await ctx.access.requireFile(ctx.principal, input.fileId, "write");
      // seitenweise: planen gegen das ganze Dokument (Design der Ebene), schreiben nur ihre Seite (docs/19 Phase 4)
      return { json: await ctx.live.changeScoped(ctx.principal, input.fileId, (doc) => {
        const n = doc.nodes[input.nodeId];
        if (!n) throw notFound(`Knoten ${input.nodeId}`);
        if (input.remove) return { state: { id: n.id, code: undefined as CodeLayer | undefined }, nodes: [n.id] };
        if (!CODE_LAYER_TYPES.has(n.type) || n.type === "instance") throw bad(`Eine Ebene vom Typ „${n.type}“ kann keine Code-Ebene werden (Frame, Komponente oder Rechteck)`);
        // aus dem Design: Repository-Anbindung bleibt
        let code: CodeLayer | undefined = input.fromDesign ? { ...codeLayerFromDesign(doc, n.id), ...(n.code?.repo ? { repo: n.code.repo } : {}) } : n.code ? { ...n.code } : undefined;
        if (input.source !== undefined) code = { ...(code ?? {}), source: input.source };
        if (!code) throw bad("source oder fromDesign angeben");
        if (input.css === null) delete code.css; else if (input.css !== undefined) code.css = input.css;
        if (input.props) { if (Object.keys(input.props).length) code.props = input.props; else delete code.props; }
        if (input.repo === null) delete code.repo; else if (input.repo) code.repo = input.repo;
        return { state: { id: n.id, code }, nodes: [n.id] };
      }, (ydoc, _doc, { id, code }) => {
        setNodeFields(ydoc, id, { code }, "server");
        return { nodeId: id, code: code ? describe(code) : null };
      }, { read: { pagesOf: [input.nodeId] } }) };
    },
  }),
];
