import { describe, expect, it } from "vitest";
import { readPluginFiles } from "../src/pluginstore.ts";

const file = (name: string, text: string) => new File([text], name);

describe("Plugin aus Dateien", () => {
  it("Manifest plus einzige JavaScript-Datei", async () => {
    const p = await readPluginFiles([file("manifest.json", JSON.stringify({ id: "a.b", name: "A" })), file("plugin.js", "moqli.close()")]);
    expect(p).toEqual({ manifest: { id: "a.b", name: "A", api: 1 }, code: "moqli.close()" });
  });
  it("„main“ wählt unter mehreren Skripten", async () => {
    const p = await readPluginFiles([file("manifest.json", JSON.stringify({ id: "a.b", name: "A", main: "dist/code.js" })), file("hilfe.js", "x"), file("code.js", "y")]);
    expect(p.code).toBe("y");
  });
  it("verständliche Fehler", async () => {
    await expect(readPluginFiles([file("code.js", "x")])).rejects.toThrow(/manifest.json fehlt/);
    await expect(readPluginFiles([file("manifest.json", "{kaputt")])).rejects.toThrow(/kein gültiges JSON/);
    await expect(readPluginFiles([file("manifest.json", JSON.stringify({ id: "a.b", name: "A" }))])).rejects.toThrow(/JavaScript-Datei fehlt/);
    await expect(readPluginFiles([file("manifest.json", JSON.stringify({ id: "a.b", name: "A" })), file("a.js", ""), file("b.js", "")])).rejects.toThrow(/„main“/);
    await expect(readPluginFiles([file("manifest.json", JSON.stringify({ id: "A B" })), file("a.js", "")])).rejects.toThrow(/Manifest ungültig/);
  });
});
