/**
 * Strang G: Große Yjs-Updates in Abschnitte zerlegen (updatechunks.ts). Nacheinander angewendet ergeben die Abschnitte
 * denselben Stand wie das ganze Update, ohne wartende Structs – auch mit mehreren Clients, verschachtelten Typen,
 * Text, Löschungen und Verschiebungen über Clients hinweg.
 */
import { describe, expect, it } from "vitest";
import { Y } from "@moqli/model";
import { sliceUpdate } from "../src/updatechunks.ts";

function busyDoc(seed: number): Y.Doc {
  let s = seed;
  const rnd = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; };
  const docs = [new Y.Doc(), new Y.Doc(), new Y.Doc()];
  const sync = () => { for (const a of docs) for (const b of docs) if (a !== b) Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b))); };
  for (let round = 0; round < 30; round++) {
    for (const [i, d] of docs.entries()) {
      const nodes = d.getMap<Y.Map<unknown>>("nodes");
      const id = `n${rnd(60)}`;
      let m = nodes.get(id);
      if (!m) { m = new Y.Map(); nodes.set(id, m); m.set("children", new Y.Array<string>()); m.set("text", new Y.Text()); }
      m.set("name", `${id}-${round}-${i} äöü 🎨`);
      m.set("data", { x: rnd(1000), y: [1.5, true, null, "s"], big: 2 ** 40 + rnd(9), neg: -rnd(50) });
      m.set("bin", new Uint8Array([rnd(255), 1, 2]));
      const ch = m.get("children") as Y.Array<string>;
      ch.insert(rnd(ch.length + 1), [`c${round}`, `d${i}`]);
      if (ch.length > 4 && rnd(2)) ch.delete(rnd(ch.length - 1), 1);
      const t = m.get("text") as Y.Text;
      t.insert(rnd(t.length + 1), `Text ${round} 🧪 `);
      if (t.length > 10 && rnd(3) === 0) t.delete(rnd(t.length - 5), 3);
      if (rnd(5) === 0) nodes.delete(`n${rnd(60)}`);
    }
    if (round % 3 === 0) sync();
  }
  sync();
  return docs[0]!;
}

const stateOf = (u: Uint8Array) => { const d = new Y.Doc(); Y.applyUpdate(d, u); return d; };

describe("Update in Abschnitte zerlegen (Strang G)", () => {
  for (const seed of [1, 7, 42]) {
    it(`gleicher Stand, keine wartenden Structs (Seed ${seed})`, () => {
      const src = busyDoc(seed);
      const whole = Y.encodeStateAsUpdate(src);
      for (const max of [64, 512, 4096]) {
        const chunks = sliceUpdate(whole, max)!;
        expect(chunks.length).toBeGreaterThan(1);
        const d = new Y.Doc();
        for (const c of chunks) {
          Y.applyUpdate(d, c);
          const store = (d as unknown as { store: { pendingStructs: unknown; pendingDs: unknown } }).store;
          expect(store.pendingStructs).toBeNull();
        }
        expect(d.getMap("nodes").toJSON()).toEqual(src.getMap("nodes").toJSON());
        expect(Buffer.from(Y.encodeStateVector(d))).toEqual(Buffer.from(Y.encodeStateVector(src)));
        // auch die Löschmenge ist vollständig (Diff gegen den Zustandsvektor des Originals leer bis auf die Löschmenge)
        expect(Buffer.from(Y.encodeStateAsUpdate(stateOf(whole), Y.encodeStateVector(d)))).toEqual(Buffer.from(Y.encodeStateAsUpdate(d, Y.encodeStateVector(d))));
      }
    });
  }

  it("kleine Updates bleiben ungeteilt, unlesbare → undefined", () => {
    const d = new Y.Doc();
    d.getMap("m").set("a", 1);
    const u = Y.encodeStateAsUpdate(d);
    expect(sliceUpdate(u, 1 << 20)).toEqual([u]);
    expect(sliceUpdate(Uint8Array.of(5, 1, 2), 1)).toBeUndefined();
  });
});
