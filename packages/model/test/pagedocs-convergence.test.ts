import { describe, expect, it } from "vitest";
import {
  collectNodeChanges, forwardMovedChanges, insertNodes, joinPageDocs, moveNodesToPage, nodesMap, readPageNodes, setNodeFields, setTableEntries,
  splitToPageDocs, Y, type NodeId, type PageDocs,
} from "../src/index.ts";
import { bigSample, node, replica } from "./pagedocs-fixtures.ts";

/** Client mit Kopf und einer Teilmenge von Seiten (Replikate) */
interface Client { head: Y.Doc; pages: Map<NodeId, Y.Doc> }
const client = (p: PageDocs, pages: NodeId[]): Client => ({ head: replica(p.head), pages: new Map(pages.map((id) => [id, replica(p.pages.get(id)!)])) });

/** Abgleich über den Server (Kopf und je Seite getrennt adressiert, wie `(fileId, docId)`) */
function exchange(srv: PageDocs, c: Client) {
  const up = (s: Y.Doc, d: Y.Doc) => Y.encodeStateAsUpdate(d, Y.encodeStateVector(s));
  Y.applyUpdate(srv.head, up(srv.head, c.head), "remote");
  for (const [id, d] of c.pages) {
    const s = srv.pages.get(id)!;
    const ch = collectNodeChanges(s, () => Y.applyUpdate(s, up(s, d), "remote"));
    forwardMovedChanges(s, ch, (pid) => srv.pages.get(pid));
  }
}
function receive(srv: PageDocs, c: Client) {
  Y.applyUpdate(c.head, Y.encodeStateAsUpdate(srv.head, Y.encodeStateVector(c.head)), "remote");
  for (const [id, d] of c.pages) Y.applyUpdate(d, Y.encodeStateAsUpdate(srv.pages.get(id)!, Y.encodeStateVector(d)), "remote");
}

function edits(c: Client, n: number, seed: number, tag: string) {
  let s = seed;
  const rnd = (k: number) => { s = (s * 1103515245 + 12345) % 2 ** 31; return s % k; };
  const pages = [...c.pages.keys()];
  for (let i = 0; i < n; i++) {
    const pid = pages[rnd(pages.length)]!;
    const d = c.pages.get(pid)!;
    const ids = Object.keys(readPageNodes(d));
    const id = ids[rnd(ids.length)]!;
    switch (rnd(10)) {
      case 0: insertNodes(d, [node(`${tag}${i}`, "rectangle", id, `z${i}`)]); break;
      case 1: setTableEntries(c.head, "variables", { [`${tag}v${i % 20}`]: { id: `${tag}v${i % 20}`, value: i } }); break;
      case 2: setNodeFields(c.head, pid, { name: `${tag} ${i}` }); break;
      default: setNodeFields(d, id, { name: `${tag}${i}`, opacity: (i % 10) / 10 }); break;
    }
  }
}

const state = (c: { head: Y.Doc; pages: Map<NodeId, Y.Doc> }, pages: NodeId[]) => joinPageDocs(c.head, pages.map((id) => [id, c.pages.get(id)!] as [NodeId, Y.Doc]));

describe("Konvergenz seitenweiser Docs (2 Clients × 1.000 gleichzeitige Änderungen)", () => {
  const { doc, ids } = bigSample(6000, 3);
  const [p0, p1] = ids.pages as [NodeId, NodeId];

  it("verschiedene Seiten", () => {
    const srv = splitToPageDocs(doc);
    const a = client(srv, [p0]), b = client(srv, [p1]);
    edits(a, 1000, 1, "A"); edits(b, 1000, 2, "B");
    exchange(srv, a); exchange(srv, b); receive(srv, a); receive(srv, b);
    expect(state(a, [p0])).toEqual(state(srv, [p0]));
    expect(state(b, [p1])).toEqual(state(srv, [p1]));
    expect(a.head.getMap("variables").toJSON()).toEqual(b.head.getMap("variables").toJSON());
  });

  it("gleiche Seite", () => {
    const srv = splitToPageDocs(doc);
    const a = client(srv, [p0, p1]), b = client(srv, [p0]);
    edits(a, 1000, 3, "A"); edits(b, 1000, 4, "B");
    exchange(srv, b); exchange(srv, a); receive(srv, a); receive(srv, b);
    expect(state(a, [p0])).toEqual(state(b, [p0]));
    expect(state(a, [p0, p1])).toEqual(state(srv, [p0, p1]));
  });

  it("gleichzeitig mit seitenübergreifendem Verschieben auf dem Server", () => {
    const srv = splitToPageDocs(doc);
    const a = client(srv, [p0, p1]), b = client(srv, [p1]);
    edits(a, 1000, 5, "A"); edits(b, 1000, 6, "B");
    // Server verschiebt drei Bildschirme von p0 nach p1, bevor die Änderungen ankommen
    const sp0 = srv.pages.get(p0)!;
    const screens = [...nodesMap(sp0).entries()].filter(([, m]) => m.get("parentId") === p0).slice(0, 3).map(([id]) => id);
    const { moved } = moveNodesToPage(sp0, srv.pages.get(p1)!, screens);
    const local = readPageNodes(a.pages.get(p0)!);
    exchange(srv, a); exchange(srv, b); receive(srv, a); receive(srv, b);
    expect(state(a, [p0, p1])).toEqual(state(srv, [p0, p1]));
    expect(state(b, [p1])).toEqual(state(srv, [p1]));
    const all = state(srv, [p0, p1]);
    for (const x of screens) expect(all.nodes[x]!.parentId).toBe(p1);
    // späte Änderungen von A an den verschobenen Knoten sind am Ziel angekommen, neue Kinder sind mitgezogen
    let edited = 0;
    for (const id of moved) { expect(all.nodes[id]!.name).toBe(local[id]!.name); if (local[id]!.name.startsWith("A")) edited++; }
    expect(edited).toBeGreaterThan(0);
    const kids = Object.values(local).filter((n) => n.id.startsWith("A") && moved.includes(n.parentId!));
    for (const k of kids) expect(readPageNodes(srv.pages.get(p1)!)[k.id]).toBeDefined();
  });
});
