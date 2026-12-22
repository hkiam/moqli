/**
 * Spike zu ADR 0004: Loro (verschiebbarer Baum) gegen Yjs (flache Knotentabelle) mit einem echten Dokument.
 *
 *   npm run bench -w @moqli/crdt-spike -- <datei.fig> [--ops 1000]
 *
 * Misst Aufbau, Snapshot-Größe, Laden, Speicher, Zusammenführen von 2 × N gleichzeitigen Änderungen und
 * gleichzeitiges Verschieben über Kreuz (Zyklus). Ergebnisse als Tabelle; keine Daten verlassen die Maschine.
 */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { LoroDoc, type LoroMap, type TreeID } from "loro-crdt";
import * as Y from "yjs";
import { decodeFig, importDecoded } from "@moqli/io-figma";
import type { MoqliDocument, Node } from "@moqli/model";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { ops: { type: "string", default: "1000" }, moves: { type: "string", default: "0.2" }, "skip-json": { type: "boolean", default: false }, "no-derived": { type: "boolean", default: false } } });
const file = positionals[0];
if (!file) { console.error("Aufruf: bench <datei.fig> [--ops 1000] [--no-derived]"); process.exit(1); }
const OPS = Number(values.ops);
const MOVES = Number(values.moves);
/** JSON mit sortierten Schlüsseln (Reihenfolge in Maps ist nicht Teil der Konvergenz) */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

const t0 = performance.now();
const { document: doc } = importDecoded(decodeFig(new Uint8Array(readFileSync(file))));
console.log(`Import: ${Object.keys(doc.nodes).length} Knoten in ${ms(t0)}`);

// Deterministischer Zufall
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;

function ms(start: number) { return `${Math.round(performance.now() - start)} ms`; }
const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
const mem = () => { (globalThis as { gc?: () => void }).gc?.(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };

/** Eigenschaften eines Knotens ohne Baumfelder (die bildet das CRDT ab) */
function props(n: Node): Record<string, unknown> {
  const { parentId: _p, position: _pos, ...rest } = n;
  if (values["no-derived"]) delete (rest as { derived?: unknown }).derived;
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
}

/** Eltern vor Kindern, Geschwister nach Bruchindex */
function ordered(d: MoqliDocument): Node[] {
  const kids = new Map<string | null, Node[]>();
  for (const n of Object.values(d.nodes)) { const k = n.parentId ?? null; kids.set(k, [...(kids.get(k) ?? []), n]); }
  for (const l of kids.values()) l.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  const out: Node[] = [];
  const walk = (p: string | null) => { for (const n of kids.get(p) ?? []) { out.push(n); walk(n.id); } };
  walk(null);
  // Waisen (Eltern fehlen) hinten anhängen
  const seen = new Set(out.map((n) => n.id));
  for (const n of Object.values(d.nodes)) if (!seen.has(n.id)) out.push(n);
  return out;
}

const containers = Object.values(doc.nodes).filter((n) => n.type === "frame" || n.type === "group" || n.type === "section").map((n) => n.id);
const all = Object.keys(doc.nodes);

// ---------------- Loro ----------------
function loroBuild() {
  const ld = new LoroDoc();
  ld.setPeerId(1n);
  const tree = ld.getTree("nodes");
  tree.enableFractionalIndex(0);
  const ids = new Map<string, TreeID>();
  for (const n of ordered(doc)) {
    const parent = n.parentId ? ids.get(n.parentId) : undefined;
    const tn = tree.createNode(parent);
    const data = tn.data as LoroMap;
    for (const [k, v] of Object.entries(props(n))) data.set(k, v as never);
    ids.set(n.id, tn.id);
  }
  ld.commit();
  return { ld, ids };
}

function loroOps(ld: LoroDoc, ids: Map<string, TreeID>, peer: bigint, n: number) {
  const tree = ld.getTree("nodes");
  let moves = 0, refused = 0;
  for (let i = 0; i < n; i++) {
    const r = rnd();
    const id = ids.get(pick(all))!;
    const node = tree.getNodeByID(id);
    if (!node) continue;
    if (r < 0.7) {
      const data = node.data as LoroMap;
      if (r < 0.35) data.set("name", `geändert ${peer}-${i}`);
      else data.set("transform", [1, 0, 0, 1, Math.round(rnd() * 1000), Math.round(rnd() * 1000)] as never);
    } else if (r < 0.7 + MOVES) {
      const target = tree.getNodeByID(ids.get(pick(containers))!);
      try { node.move(target); moves++; } catch { refused++; } // Zyklus: Loro lehnt ab
    } else {
      const parent = ids.get(pick(containers));
      const c = tree.createNode(parent);
      (c.data as LoroMap).set("name", `neu ${peer}-${i}`);
    }
    if (i % 50 === 49) ld.commit();
  }
  ld.commit();
  return { moves, refused };
}

// ---------------- Yjs ----------------
function yBuild() {
  const yd = new Y.Doc();
  yd.clientID = 1;
  const nodes = yd.getMap<Y.Map<unknown>>("nodes");
  yd.transact(() => {
    for (const n of ordered(doc)) {
      const m = new Y.Map<unknown>();
      for (const [k, v] of Object.entries(props(n))) m.set(k, v);
      m.set("parentId", n.parentId ?? null);
      m.set("position", n.position);
      nodes.set(n.id, m);
    }
  });
  return yd;
}

/** Würde parent unter id landen? (Zyklusprüfung, die bei Yjs die Anwendung übernehmen muss) */
function yIsAncestor(nodes: Y.Map<Y.Map<unknown>>, id: string, maybeChild: string) {
  for (let cur: string | null = maybeChild, i = 0; cur && i < 10000; i++) {
    if (cur === id) return true;
    cur = (nodes.get(cur)?.get("parentId") as string | null) ?? null;
  }
  return false;
}

function yOps(yd: Y.Doc, peer: number, n: number) {
  const nodes = yd.getMap<Y.Map<unknown>>("nodes");
  let moves = 0, refused = 0;
  for (let i = 0; i < n; i += 50) {
    yd.transact(() => {
      for (let j = i; j < Math.min(n, i + 50); j++) {
        const r = rnd();
        const id = pick(all);
        const m = nodes.get(id);
        if (!m) continue;
        if (r < 0.7) {
          if (r < 0.35) m.set("name", `geändert ${peer}-${j}`);
          else m.set("transform", [1, 0, 0, 1, Math.round(rnd() * 1000), Math.round(rnd() * 1000)]);
        } else if (r < 0.7 + MOVES) {
          const target = pick(containers);
          if (yIsAncestor(nodes, id, target)) { refused++; continue; }
          m.set("parentId", target); m.set("position", `z${peer}${j}`); moves++;
        } else {
          const c = new Y.Map<unknown>();
          c.set("name", `neu ${peer}-${j}`); c.set("parentId", pick(containers)); c.set("position", `z${peer}${j}`);
          nodes.set(`n${peer}:${j}`, c);
        }
      }
    });
  }
  return { moves, refused };
}

function yCycles(yd: Y.Doc) {
  const nodes = yd.getMap<Y.Map<unknown>>("nodes");
  let cyc = 0;
  for (const id of nodes.keys()) {
    const seen = new Set<string>();
    for (let cur: string | null = id; cur; cur = (nodes.get(cur)?.get("parentId") as string | null) ?? null) {
      if (seen.has(cur)) { cyc++; break; }
      seen.add(cur);
    }
  }
  return cyc;
}

// ---------------- Messen ----------------
const rows: Record<string, [string, string]> = {};
const row = (k: string, l: string, y: string) => { rows[k] = [l, y]; console.error(`… ${k}: ${l} | ${y}`); };
const T = performance.now();
const step = (s: string) => console.error(`[${Math.round(performance.now() - T)} ms] ${s}`);

{
  let m0 = mem(); let t = performance.now();
  step("Loro aufbauen");
  const { ld, ids } = loroBuild();
  step("Loro gebaut");
  const buildL = ms(t); const memL = mem() - m0;
  t = performance.now(); const snap = ld.export({ mode: "snapshot" }); const expL = ms(t);
  t = performance.now(); const ld2 = LoroDoc.fromSnapshot(snap); const loadL = ms(t);
  t = performance.now(); if (!values["skip-json"]) ld2.toJSON(); const jsonL = values["skip-json"] ? "übersprungen" : ms(t);

  step("Yjs aufbauen");
  m0 = mem(); t = performance.now();
  const yd = yBuild();
  step("Yjs gebaut");
  const buildY = ms(t); const memY = mem() - m0;
  t = performance.now(); const yupd = Y.encodeStateAsUpdate(yd); const expY = ms(t);
  t = performance.now(); const yd2 = new Y.Doc(); Y.applyUpdate(yd2, yupd); const loadY = ms(t);
  t = performance.now(); yd2.getMap("nodes").toJSON(); const jsonY = ms(t);

  row("Aufbau aus Dokument", buildL, buildY);
  row("Speicher (Heap + Puffer, ca.)", kb(memL), kb(memY));
  row("Snapshot", `${kb(snap.byteLength)} (gzip ${kb(gzipSync(snap).byteLength)})`, `${kb(yupd.byteLength)} (gzip ${kb(gzipSync(yupd).byteLength)})`);
  row("Snapshot schreiben", expL, expY);
  row("Snapshot laden", loadL, loadY);
  row("Ganzes Dokument lesen (toJSON)", jsonL, jsonY);

  // 2 × OPS gleichzeitige Änderungen auf zwei Replikaten, dann gegenseitig zusammenführen
  {
    const a = LoroDoc.fromSnapshot(snap); a.setPeerId(2n);
    const b = LoroDoc.fromSnapshot(snap); b.setPeerId(3n);
    const base = a.oplogVersion();
    step("Loro Änderungen"); seed = 7; const ra = loroOps(a, ids, 2n, OPS);
    seed = 8; const rb = loroOps(b, ids, 3n, OPS);
    const ua = a.export({ mode: "update", from: base }), ub = b.export({ mode: "update", from: base });
    step("Loro zusammenführen");
    t = performance.now(); a.import(ub); const half = ms(t); b.import(ua); const mergeL = `${ms(t)} (erste Hälfte ${half})`;
    step("Loro vergleichen");
    const same = values["skip-json"] ? (a.frontiers().toString() === b.frontiers().toString()) : canon(a.toJSON()) === canon(b.toJSON());
    row(`Zusammenführen 2 × ${OPS} Änderungen`, `${mergeL}, Updates ${kb(ua.byteLength + ub.byteLength)}`, "");
    row("… konvergiert / Moves / abgelehnt", `${same ? "ja" : "NEIN"} / ${ra.moves + rb.moves} / ${ra.refused + rb.refused}`, "");
  }
  {
    const a = new Y.Doc(); a.clientID = 2; Y.applyUpdate(a, yupd);
    const b = new Y.Doc(); b.clientID = 3; Y.applyUpdate(b, yupd);
    const sa = Y.encodeStateVector(a), sb = Y.encodeStateVector(b);
    step("Yjs Änderungen"); seed = 7; const ra = yOps(a, 2, OPS);
    seed = 8; const rb = yOps(b, 3, OPS);
    const ua = Y.encodeStateAsUpdate(a, sb), ub = Y.encodeStateAsUpdate(b, sa);
    t = performance.now(); Y.applyUpdate(a, ub); Y.applyUpdate(b, ua); const mergeY = ms(t);
    const same = canon(a.getMap("nodes").toJSON()) === canon(b.getMap("nodes").toJSON());
    rows[`Zusammenführen 2 × ${OPS} Änderungen`]![1] = `${mergeY}, Updates ${kb(ua.byteLength + ub.byteLength)}`;
    rows["… konvergiert / Moves / abgelehnt"]![1] = `${same ? "ja" : "NEIN"} / ${ra.moves + rb.moves} / ${ra.refused + rb.refused}`;
    row("Zyklen nach dem Zusammenführen", "", String(yCycles(a)));
  }

  // Über-Kreuz-Verschieben: A hängt X unter Y, B gleichzeitig Y unter X
  {
    const [x, y] = containers.filter((id) => doc.nodes[id]!.parentId && doc.nodes[doc.nodes[id]!.parentId!]?.type === "page").slice(0, 2);
    const a = LoroDoc.fromSnapshot(snap); a.setPeerId(4n);
    const b = LoroDoc.fromSnapshot(snap); b.setPeerId(5n);
    const base = a.oplogVersion();
    a.getTree("nodes").getNodeByID(ids.get(x!)!)!.move(a.getTree("nodes").getNodeByID(ids.get(y!)!)); a.commit();
    b.getTree("nodes").getNodeByID(ids.get(y!)!)!.move(b.getTree("nodes").getNodeByID(ids.get(x!)!)); b.commit();
    a.import(b.export({ mode: "update", from: base })); b.import(a.export({ mode: "update", from: base }));
    const px = a.getTree("nodes").getNodeByID(ids.get(x!)!)!.parent()?.id, py = a.getTree("nodes").getNodeByID(ids.get(y!)!)!.parent()?.id;
    const cycle = px === ids.get(y!) && py === ids.get(x!);
    rows["Zyklen nach dem Zusammenführen"]![0] = "0";
    row("Über-Kreuz-Verschieben (Zyklus)", cycle ? "ZYKLUS" : "aufgelöst, kein Zyklus", "");

    const ya = new Y.Doc(); ya.clientID = 4; Y.applyUpdate(ya, yupd);
    const yb = new Y.Doc(); yb.clientID = 5; Y.applyUpdate(yb, yupd);
    const sva = Y.encodeStateVector(ya), svb = Y.encodeStateVector(yb);
    ya.getMap<Y.Map<unknown>>("nodes").get(x!)!.set("parentId", y);
    yb.getMap<Y.Map<unknown>>("nodes").get(y!)!.set("parentId", x);
    Y.applyUpdate(ya, Y.encodeStateAsUpdate(yb, sva)); Y.applyUpdate(yb, Y.encodeStateAsUpdate(ya, svb));
    rows["Über-Kreuz-Verschieben (Zyklus)"]![1] = yCycles(ya) ? `Zyklus (${yCycles(ya)} Knoten) – Anwendung muss reparieren` : "kein Zyklus";
  }
}

const w0 = Math.max(...Object.keys(rows).map((k) => k.length));
console.log(`\n${"".padEnd(w0)} | Loro ${"".padEnd(30)} | Yjs`);
for (const [k, [l, y]] of Object.entries(rows)) console.log(`${k.padEnd(w0)} | ${l.padEnd(35)} | ${y}`);
