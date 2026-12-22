import { describe, expect, it } from "vitest";
import { uuidV4 } from "../src/insecure.ts";

describe("Ersatz für unsichere Kontexte", () => {
  it("erzeugt UUID v4", () => {
    const a = uuidV4(), b = uuidV4();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});
