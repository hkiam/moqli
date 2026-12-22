/**
 * Geheimnisse in der Datenbank (z. B. API-Schlüssel eines KI-Anbieters je Organisation): mit MOQLI_SECRET_KEY
 * per AES-256-GCM verschlüsselt („v1:…“), sonst im Klartext (wie Webhook-Geheimnisse). Lesen kann beides,
 * damit sich der Schlüssel nachträglich einführen lässt.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export class Secrets {
  private readonly key: Buffer | undefined;
  constructor(secret: string | undefined) {
    this.key = secret ? createHash("sha256").update(secret).digest() : undefined;
  }
  get encrypted() { return !!this.key; }

  seal(plain: string): string {
    if (!this.key) return plain;
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return `v1:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
  }

  open(stored: string): string {
    if (!stored.startsWith("v1:")) return stored;
    if (!this.key) throw new Error("Verschlüsseltes Geheimnis, aber MOQLI_SECRET_KEY fehlt");
    const raw = Buffer.from(stored.slice(3), "base64");
    const d = createDecipheriv("aes-256-gcm", this.key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  }
}
