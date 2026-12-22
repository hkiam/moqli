import { describe, expect, it } from "vitest";
import { formatMb, uploadText } from "../src/UploadStatus.tsx";

describe("Importfortschritt", () => {
  it("zeigt beim Hochladen Prozent und Megabyte", () => {
    expect(uploadText("„a.fig“", { phase: "upload", loaded: 18 * 1024 * 1024, total: 36 * 1024 * 1024 }, 0)).toBe("„a.fig“: Hochladen 50 % (18 MB von 36 MB)");
    expect(formatMb(1.5 * 1024 * 1024)).toBe("1,5 MB");
  });
  it("zeigt bei der Verarbeitung erst ab drei Sekunden die verstrichene Zeit", () => {
    expect(uploadText("„a.fig“", { phase: "processing" }, 1)).toBe("„a.fig“: Verarbeiten …");
    expect(uploadText("„a.fig“", { phase: "processing" }, 12)).toBe("„a.fig“: Verarbeiten … 12 s");
    expect(uploadText("„a.fig“", undefined, 0)).toBe("„a.fig“ …");
  });
});
