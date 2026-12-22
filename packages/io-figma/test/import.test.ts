import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeFig } from "../src/decode.ts";
import { decodeVectorNetworkBlob } from "../src/blobs.ts";
import { importDecoded, staleTextFields } from "../src/import.ts";
import { buildChildIndex, childrenOf, gridGeometry, gridPlace, inFlow, layoutInstance, materializeTree, reflow } from "@moqli/model";
import { realFigFiles } from "./helpers.ts";

const files = realFigFiles();

describe.skipIf(files.length === 0)("Import echter Figma-Dateien", () => {
  for (const file of files) {
    describe(file, () => {
      const decoded = decodeFig(readFileSync(file));
      const { document, report } = importDecoded(decoded);

      it("importiert ohne Warnungen und mit Dokumentwurzel", () => {
        expect(report.warnings).toEqual([]);
        expect(document.nodes[document.rootId]?.type).toBe("document");
        expect(report.pages.length).toBeGreaterThan(0);
      });

      it("Schriftgröße am Text passt zu Figmas Glyphen (veraltete Textstile korrigiert)", () => {
        for (const n of Object.values(document.nodes)) {
          const g = n.derived?.text?.glyphs;
          if (!n.text || !g?.length || n.text.runs?.some((r) => r.style?.fontSize)) continue;
          const sizes = new Map<number, number>();
          for (const x of g) if (x.fontSize) sizes.set(x.fontSize, (sizes.get(x.fontSize) ?? 0) + 1);
          const mode = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0];
          if (mode) expect(n.text.style.fontSize, `${n.id} ${n.name}`).toBeCloseTo(mode, 2);
        }
      });

      it("Variablen-Modes an Ebenen verweisen auf vorhandene Collections und Modes", () => {
        for (const n of Object.values(document.nodes)) for (const [c, m] of Object.entries(n.variableModes ?? {})) {
          expect(document.variableCollections[c]?.modes.some((x) => x.id === m), `${n.id} ${n.name}`).toBe(true);
        }
      });

      it("gefüllte Vektoren mit Vektornetz haben Geometrie (auch Bibliothekssymbole auf internen Seiten)", () => {
        for (const n of Object.values(document.nodes)) {
          if (n.type !== "vector" || !n.fills.some((f) => f.visible) || n.derived?.strokeGeometry?.length) continue;
          const net = ((n.ext?.figma as Record<string, unknown> | undefined)?.["vectorData"] as { paths?: { windingRule: string }[] } | undefined)?.paths ?? [];
          if (!net.some((p) => p.windingRule !== "NONE")) continue;
          expect(n.derived?.fillGeometry?.length, `${n.id} ${n.name}`).toBeGreaterThan(0);
          for (const g of n.derived!.fillGeometry!) expect(document.paths[g.pathId], `${n.id} ${g.pathId}`).toBeTruthy();
        }
      });

      it("jeder Knoten hat einen existierenden Elternknoten", () => {
        for (const n of Object.values(document.nodes)) if (n.parentId) expect(document.nodes[n.parentId], n.id).toBeDefined();
      });

      it("overrideKey ist immer eine ID im Format s:l (Regression)", () => {
        for (const n of Object.values(document.nodes)) expect(n.ext?.figma?.["overrideKey"]).toMatch(/^\d+:\d+$/);
      });

      it("Bildverweise werden aufgelöst, soweit die Datei Bilder enthält", () => {
        // Community-Exporte und reine fig-kiwi-Dateien enthalten nicht jedes Bild; fehlende dürfen dann
        // wirklich nicht im Archiv liegen (sonst stimmt die Zuordnung der Hashes nicht)
        const archive = decoded.archive.images;
        for (const h of report.images.missing) expect(archive.has(h), h).toBe(false);
        if (archive.size > 0 && report.images.referenced > 0) expect(report.images.missing.length).toBeLessThan(report.images.referenced);
      });

      it("Vector Networks lassen sich vollständig lesen", () => {
        const raw = decoded.message.nodeChanges!.filter((n) => (n as any).vectorData?.vectorNetworkBlob !== undefined).slice(0, 200);
        for (const n of raw) {
          const blob = decoded.message.blobs![(n as any).vectorData.vectorNetworkBlob]!.bytes;
          const vn = decodeVectorNetworkBlob(blob);
          for (const s of vn.segments) {
            expect(s.start).toBeLessThan(vn.vertices.length);
            expect(s.end).toBeLessThan(vn.vertices.length);
          }
          for (const r of vn.regions) for (const loop of r.loops) for (const i of loop) expect(i).toBeLessThan(vn.segments.length);
        }
      });

      it("Layout-Raster, Ligaturen, Eckenglättung und Seitenverhältnis werden übernommen", () => {
        const raw = new Map(decoded.message.nodeChanges!.map((n) => [`${n.guid!.sessionID}:${n.guid!.localID}`, n as any]));
        let grids = 0, matched = 0;
        for (const n of Object.values(document.nodes)) {
          const r = raw.get(n.id);
          const f = n.ext?.figma ?? {};
          for (const k of ["horizontalConstraint", "booleanOperation", "layoutGrids", "cornerSmoothing", "proportionsConstrained"]) expect(f[k], `${n.id} ${k}`).toBeUndefined();
          if (!r) continue;
          matched++;
          if (r.layoutGrids?.length) { grids++; expect(n.layoutGrids?.length, n.id).toBe(r.layoutGrids.length); }
          if (r.fontVariantContextualLigatures === false && n.text) expect(n.text.style.fontFeatures?.["calt"], n.id).toBe(false);
          if (r.cornerSmoothing > 0) expect(n.cornerSmoothing, n.id).toBe(r.cornerSmoothing);
          if (r.proportionsConstrained) expect(n.constrainProportions, n.id).toBe(true);
        }
        for (const n of Object.values(document.nodes)) for (const g of n.layoutGrids ?? []) if (g.pattern !== "grid" && g.alignment !== "stretch") expect(g.size, n.id).toBeGreaterThan(0);
        expect(matched).toBeGreaterThan(Object.keys(document.nodes).length / 2);
        void grids;
      });

      it("Auto Layout: Zeilenabstand endlich, Mindest-/Höchstmaße übernommen", () => {
        const raw = new Map(decoded.message.nodeChanges!.map((n) => [`${n.guid!.sessionID}:${n.guid!.localID}`, n as any]));
        for (const n of Object.values(document.nodes)) {
          if (n.autoLayout?.counterSpacing !== undefined) expect(Number.isFinite(n.autoLayout.counterSpacing), n.id).toBe(true);
          const r = raw.get(n.id);
          if (Number.isFinite(r?.maxSize?.value?.x)) expect(n.sizeLimits?.maxWidth, n.id).toBe(r.maxSize.value.x);
          if (Number.isFinite(r?.minSize?.value?.y)) expect(n.sizeLimits?.minHeight, n.id).toBe(r.minSize.value.y);
          expect(n.ext?.figma?.["maxSize"], n.id).toBeUndefined();
        }
      });

      it("Auto Layout: Neuberechnen ändert nichts an Figmas Lage und Größe", () => {
        const frames = Object.values(document.nodes).filter((n) => (n.autoLayout || n.grid) && n.type !== "instance").map((n) => n.id);
        const off: string[] = [];
        for (const [id, p] of Object.entries(reflow(document, frames))) {
          const n = document.nodes[id]!;
          const d = Math.max(p.size ? Math.max(Math.abs(p.size.x - n.size.x), Math.abs(p.size.y - n.size.y)) : 0, p.transform ? Math.max(Math.abs(p.transform[4] - n.transform[4]), Math.abs(p.transform[5] - n.transform[5])) : 0);
          if (!(d <= 0.5)) off.push(`${id} ${n.name}`);
        }
        expect(off).toEqual([]);
      });

      it("Auto Layout in Instanzen: Neuberechnen ändert (fast) nichts an Figmas Lage und Größe", () => {
        const index = buildChildIndex(document);
        const insts = Object.values(document.nodes).filter((n) => n.type === "instance" && n.component).slice(0, 400);
        const off: string[] = [];
        for (const i of insts) {
          const out = layoutInstance(document, i.id, index);
          if (out[i.id]?.size && Math.max(Math.abs(out[i.id]!.size!.x - i.size.x), Math.abs(out[i.id]!.size!.y - i.size.y)) > 0.5) { off.push(`${i.id} ${i.name}`); continue; }
          const derived = out[i.id]?.derived?.instance;
          if (!derived) continue;
          // abgeleitete Lagen vergleichen: vorher/nachher materialisiert
          const before = materializeTree(document, i.id, { children: index });
          const after = materializeTree({ ...document, nodes: { ...document.nodes, [i.id]: { ...i, ...out[i.id] } } }, i.id, { children: index });
          const moved = Object.keys(after).some((id) => {
            const a = before[id], b = after[id]!;
            return !a || Math.abs(a.transform[4] - b.transform[4]) > 0.5 || Math.abs(a.transform[5] - b.transform[5]) > 0.5 || Math.abs(a.size.x - b.size.x) > 0.5 || Math.abs(a.size.y - b.size.y) > 0.5;
          });
          if (moved) off.push(`${i.id} ${i.name}`);
        }
        expect(off.length, off.slice(0, 10).join("\n")).toBeLessThanOrEqual(Math.ceil(insts.length * 0.02));
      });

      it("Vektoren ohne Figma-Geometrie behalten die Pfade ihres Netzes", () => {
        for (const n of Object.values(document.nodes)) {
          const vd = n.ext?.figma?.["vectorData"] as { vectorNetworkBlob?: number; paths?: { d: string }[] } | undefined;
          if (!vd) continue;
          expect(vd.vectorNetworkBlob, n.id).toBeUndefined();
          if (vd.paths) for (const p of vd.paths) expect(p.d, n.id).toMatch(/^M/);
        }
      });

      it("Prototyp-Ziele verweisen auf vorhandene Knoten, Übergänge sind gültig", () => {
        for (const n of Object.values(document.nodes)) {
          for (const i of n.prototype?.interactions ?? []) {
            expect(i.actions.length, n.id).toBeGreaterThan(0);
            for (const a of i.actions) {
              if (a.target) expect(document.nodes[a.target], `${n.id} → ${a.target}`).toBeDefined();
              const t = a.transition;
              if (!t) continue;
              expect(t.duration, n.id).toBeGreaterThanOrEqual(0);
              if (t.direction) expect(["left", "right", "top", "bottom"]).toContain(t.direction);
              if (t.easing) { expect(t.easing).toHaveLength(4); expect(t.easing.every(Number.isFinite), n.id).toBe(true); }
            }
          }
        }
      });

      it("Grid Auto Layout: nachgerechnete Lage stimmt mit Figma überein", () => {
        const index = buildChildIndex(document);
        for (const f of Object.values(document.nodes)) {
          if (!f.grid) continue;
          const kids = childrenOf(document, f.id, index).filter((k) => inFlow(k, f));
          const geo = gridGeometry(f, kids)!;
          for (const k of kids) {
            expect(k.gridChild, k.id).toBeDefined();
            const p = gridPlace(f, geo, k);
            expect(Math.abs(p.x - k.transform[4]), `${k.id} x`).toBeLessThan(0.6);
            expect(Math.abs(p.y - k.transform[5]), `${k.id} y`).toBeLessThan(0.6);
          }
        }
      });

      it("Layout-Overrides in Instanzen sind gültig", () => {
        for (const n of Object.values(document.nodes)) {
          for (const o of n.component?.overrides ?? []) {
            const lc = o.props.layoutChild;
            if (lc?.alignSelf !== undefined) expect(["auto", "stretch"], n.id).toContain(lc.alignSelf);
            if (lc?.grow !== undefined) expect(lc.grow, n.id).toBeGreaterThanOrEqual(0);
            for (const v of Object.values(o.props.sizing ?? {})) expect(["hug", "fixed"], n.id).toContain(v);
          }
        }
      });

      it("Instanz-Tausch nur auf echte IDs, nie auf Figmas Platzhalter (Regression Große Testdatei)", () => {
        for (const n of Object.values(document.nodes)) {
          for (const o of n.component?.overrides ?? []) if (o.props.swapComponentId) expect(o.props.swapComponentId, n.id).not.toMatch(/^4294967295:/);
        }
      });

      it("Masken-Art steht nur an Masken", () => {
        for (const n of Object.values(document.nodes)) if (n.maskType) expect(n.isMask, n.id).toBe(true);
      });

      it("Export-Einstellungen sind gültig", () => {
        for (const n of Object.values(document.nodes)) {
          for (const s of n.exportSettings ?? []) {
            expect(["png", "jpg", "webp", "svg", "pdf"], n.id).toContain(s.format);
            expect(["scale", "width", "height"], n.id).toContain(s.constraint.type);
            expect(s.constraint.value, n.id).toBeGreaterThan(0);
            expect(typeof s.suffix, n.id).toBe("string");
          }
        }
      });
    });
  }
});

describe("Veraltete Textfelder", () => {
  const glyphs = (size: number, n = 3) => ({ glyphs: Array.from({ length: n }, () => ({ fontSize: size })), fontMetaData: [{ key: { family: "Noto Sans", style: "Bold", postscript: "" } }] });
  const node = { fontName: { family: "Arial", style: "Bold" }, fontSize: 36, lineHeight: { value: 40, units: "PIXELS" }, derivedTextData: glyphs(48) };
  const style = { fontName: { family: "Noto Sans", style: "Bold" }, fontSize: 48, lineHeight: { value: 1.25, units: "RAW" }, letterSpacing: { value: 0, units: "PERCENT" } };

  it("übernimmt den verknüpften Stil, wenn Figmas Glyphen ihn bestätigen", () => {
    expect(staleTextFields(node, style)).toEqual({ via: "style", fields: { fontName: style.fontName, fontSize: 48, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing } });
  });

  it("ohne passenden Stil: Größe aus den Glyphen, Zeilenhöhe in px mitskaliert, Schrift aus fontMetaData", () => {
    expect(staleTextFields(node, { ...style, fontSize: 20 })).toEqual({ via: "glyphs", fields: { fontSize: 48, lineHeight: { value: 53.33, units: "PIXELS" }, fontName: { family: "Noto Sans", style: "Bold", postscript: "" } } });
  });

  it("lässt stimmige Texte und Texte mit eigenen Größen in Abschnitten in Ruhe", () => {
    expect(staleTextFields({ ...node, fontSize: 48 }, style)).toBeUndefined();
    expect(staleTextFields({ ...node, textData: { styleOverrideTable: [{ fontSize: 12 }] } }, style)).toBeUndefined();
    expect(staleTextFields({ ...node, derivedTextData: undefined }, style)).toBeUndefined();
  });
});
