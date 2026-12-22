import { describe, expect, it } from "vitest";
import { gunzipSync } from "node:zlib";
import { strFromU8, unzipSync } from "fflate";
import { buildChildIndex, migrateDocument, pagePackage, resolveTree, type MoqliDocument } from "../../../packages/model/src/index.ts";
import { clientGz, generateBigfile, moqliFile } from "../generate.ts";

describe("Synthetischer Testkörper (docs/19, Phase 0.1)", () => {
  const big = generateBigfile({ nodes: 5000, seed: 7 });
  const doc = big.doc;
  const ch = buildChildIndex(doc);

  it("hat die gewünschte Größe und Struktur", () => {
    const n = Object.keys(doc.nodes).length;
    expect(n).toBeGreaterThanOrEqual(5000);
    expect(n).toBeLessThan(5300);
    const pages = ch.get(doc.rootId)!;
    expect(pages.filter((p) => p.internal)).toHaveLength(1);
    expect(pages.length).toBeGreaterThan(2);
    const nodes = Object.values(doc.nodes);
    expect(nodes.some((x) => x.type === "component-set" && x.componentProps?.some((d) => d.type === "slot"))).toBe(true);
    expect(nodes.some((x) => x.slotOf)).toBe(true);
    expect(nodes.some((x) => x.component?.overrides.some((o) => o.props.swapComponentId))).toBe(true);
    expect(nodes.some((x) => x.derived?.instance?.length)).toBe(true);
    expect(nodes.some((x) => x.fills.some((f) => f.type === "image"))).toBe(true);
    expect(Object.keys(doc.variables).length).toBeGreaterThan(100);
  });

  it("ist durch den Seed bestimmt", () => {
    const again = generateBigfile({ nodes: 5000, seed: 7 }).doc;
    expect(JSON.stringify(again)).toBe(JSON.stringify(doc));
  });

  it("Orakel: jede Seite stellt sich aus ihrem Paket genauso dar wie aus dem Volldokument", () => {
    let tops = 0;
    for (const p of ch.get(doc.rootId) ?? []) {
      const pkg = pagePackage(doc, ch, [p.id]);
      const pch = buildChildIndex(pkg);
      for (const top of ch.get(p.id) ?? []) {
        tops++;
        const a = JSON.stringify(resolveTree(doc, top.id, { children: ch, includeHidden: true }));
        const b = JSON.stringify(resolveTree(pkg, top.id, { children: pch, includeHidden: true }));
        expect(b, `${p.name} / ${top.name}`).toBe(a);
      }
    }
    expect(tops).toBeGreaterThan(20);
  });

  it("lässt sich als .moqli und im Client-Format (Glyphen gepackt) lesen", () => {
    const small = generateBigfile({ nodes: 1500, seed: 7 });
    const doc = small.doc;
    const zip = unzipSync(moqliFile(small));
    expect(Object.keys(zip)[0]).toBe("moqli.json");
    const m = JSON.parse(strFromU8(zip["moqli.json"]!));
    expect(m.format).toBe("moqli-file");
    expect(m.file.pages.filter((p: { internal: boolean }) => p.internal)).toHaveLength(1);
    const client = JSON.parse(gunzipSync(clientGz(doc)).toString()) as MoqliDocument & { glyphRuns?: unknown[] };
    expect(client.glyphRuns?.length).toBeGreaterThan(0);
    expect(Object.keys(migrateDocument(client).nodes)).toHaveLength(Object.keys(doc.nodes).length);
    expect(Object.keys(zip).filter((k) => k.startsWith("assets/")).length).toBe(Object.keys(doc.assets).length);
  });
});
