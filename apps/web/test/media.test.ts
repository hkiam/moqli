import { describe, expect, it } from "vitest";
import { isMediaFile, mediaKind } from "../src/media.ts";

const file = (bytes: number[], name: string, type = "") => new File([new Uint8Array(bytes)], name, { type });

describe("Bewegtbild-Dateien", () => {
  it("erkennt Video und Lottie an Typ und Endung", async () => {
    expect(isMediaFile(file([], "clip.mp4"))).toBe(true);
    expect(isMediaFile(file([], "x", "video/webm"))).toBe(true);
    expect(isMediaFile(file([], "lade.json"))).toBe(true);
    expect(isMediaFile(file([], "bild.png", "image/png"))).toBe(false);
    expect(await mediaKind(file([], "clip.MOV.webm"))).toBe("video");
    expect(await mediaKind(file([], "anim.json", "application/json"))).toBe("lottie");
  });

  it("erkennt ein Video ohne Endung am Inhalt", async () => {
    expect(await mediaKind(file([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0], "aufnahme"))).toBe("video");
    expect(await mediaKind(file([1, 2, 3], "unbekannt"))).toBeUndefined();
  });
});
