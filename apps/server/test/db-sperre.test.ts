/** Sperre des PGlite-Datenverzeichnisses gegen einen zweiten Serverprozess */
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { lockDataDir } from "../src/db.ts";

describe("lockDataDir", () => {
  it("legt die Sperre an, gibt sie frei und übernimmt verwaiste Sperren", () => {
    const dir = mkdtempSync(join(tmpdir(), "moqli-lock-"));
    writeFileSync(join(dir, "moqli-server.lock"), "999999");
    const unlock = lockDataDir(dir);
    expect(readFileSync(join(dir, "moqli-server.lock"), "utf8")).toBe(String(process.pid));
    unlock();
    expect(existsSync(join(dir, "moqli-server.lock"))).toBe(false);
  });
  it("verweigert ein Verzeichnis, das ein laufender Prozess hält", async () => {
    const dir = mkdtempSync(join(tmpdir(), "moqli-lock-"));
    const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},5000)"]);
    try {
      writeFileSync(join(dir, "moqli-server.lock"), String(child.pid));
      expect(() => lockDataDir(dir)).toThrow(/bereits von Prozess/);
    } finally { child.kill(); }
  });
});
