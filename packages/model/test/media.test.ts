import { describe, expect, it } from "vitest";
import { assetExt, isMotionMime, lottieInfo, mediaHashes, mediaOptions, sniffVideo, type MoqliDocument } from "../src/index.ts";

const lottie = { v: "5.7.4", fr: 30, ip: 0, op: 90, w: 400, h: 300, nm: "Lade", layers: [] };

describe("Bewegtbilder", () => {
  it("erkennt MP4 und WebM am Dateianfang", () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    expect(sniffVideo(mp4)).toBe("video/mp4");
    expect(sniffVideo(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe("video/webm");
    expect(sniffVideo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeUndefined();
  });

  it("prüft Lottie-JSON und liefert Größe und Dauer", () => {
    expect(lottieInfo(lottie).info).toEqual({ width: 400, height: 300, fps: 30, frames: 90, duration: 3, name: "Lade" });
    expect(lottieInfo(JSON.stringify(lottie)).info?.duration).toBe(3);
    expect(lottieInfo("{kaputt").error).toBe("Kein gültiges JSON");
    expect(lottieInfo({ name: "x" }).error).toContain("Keine Lottie-Datei");
    expect(lottieInfo({ ...lottie, op: 0 }).error).toContain("keine Dauer");
    expect(lottieInfo({ ...lottie, w: 0 }).error).toContain("Ungültige Größe");
  });

  it("Optionen mit Standardwerten, MIME-Typen und Endungen", () => {
    expect(mediaOptions({ kind: "video", hash: "a" })).toEqual({ autoplay: true, loop: true, muted: true, speed: 1 });
    expect(mediaOptions({ kind: "lottie", hash: "a", loop: false, speed: 0 })).toEqual({ autoplay: true, loop: false, muted: true, speed: 1 });
    expect(isMotionMime("video/webm")).toBe(true);
    expect(isMotionMime("application/json")).toBe(true);
    expect(isMotionMime("image/png")).toBe(false);
    expect(isMotionMime(undefined)).toBe(false);
    expect(["video/mp4", "video/webm", "application/json", "image/jpeg", undefined].map(assetExt)).toEqual(["mp4", "webm", "json", "jpg", "png"]);
  });

  it("sammelt die Bewegtbild-Assets eines Dokuments", () => {
    const doc = { nodes: {
      a: { fills: [{ type: "image", imageHash: "p1", media: { kind: "video", hash: "v1" } }] },
      b: { fills: [{ type: "image", imageHash: "p2" }, { type: "solid" }] },
    } } as unknown as MoqliDocument;
    expect([...mediaHashes(doc)]).toEqual(["v1"]);
  });
});
