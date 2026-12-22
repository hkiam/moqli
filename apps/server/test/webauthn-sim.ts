/** Nachgebildetes Authenticator-Gerät für Tests (ES256, attestation "none") */
import { createHash, generateKeyPairSync, sign, randomBytes, type KeyObject } from "node:crypto";

type V = number | Buffer | string | V[] | Map<V, V>;

export function encodeCbor(v: V): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v, "utf8"); return Buffer.concat([head(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(encodeCbor)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [encodeCbor(k), encodeCbor(x)])]);
}

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();

export class FakeAuthenticator {
  readonly id = randomBytes(16);
  private readonly priv: KeyObject;
  private readonly pub: KeyObject;
  counter = 0;
  /** Personen-ID, die das Gerät bei der Einrichtung gespeichert hat (userHandle; nur auffindbare Passkeys liefern sie) */
  userHandle?: string;
  constructor(readonly origin: string, readonly rpId: string, readonly useCounter = true) {
    const k = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.priv = k.privateKey; this.pub = k.publicKey;
  }

  private authData(flags: number, extra?: Buffer) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.useCounter ? this.counter : 0);
    return Buffer.concat([sha256(this.rpId), Buffer.from([flags]), count, extra ?? Buffer.alloc(0)]);
  }

  /** `uv`: Benutzerprüfung (Standard ja), `be`: synchronisierbar (Flag BE) */
  create(challenge: string, opts: { origin?: string; rpId?: string; uv?: boolean; be?: boolean } = {}) {
    const jwk = this.pub.export({ format: "jwk" });
    const cose = new Map<V, V>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]);
    const len = Buffer.alloc(2); len.writeUInt16BE(this.id.length);
    const attested = Buffer.concat([Buffer.alloc(16), len, this.id, encodeCbor(cose)]);
    const rp = opts.rpId ?? this.rpId;
    const count = Buffer.alloc(4);
    const flags = 0x01 | (opts.uv === false ? 0 : 0x04) | (opts.be ? 0x08 : 0) | 0x40;
    const authData = Buffer.concat([sha256(rp), Buffer.from([flags]), count, attested]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin: opts.origin ?? this.origin }));
    const attestationObject = encodeCbor(new Map<V, V>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return { clientDataJSON: clientDataJSON.toString("base64url"), attestationObject: attestationObject.toString("base64url"), transports: ["internal"] };
  }

  get(challenge: string, opts: { origin?: string; counter?: number; uv?: boolean; userHandle?: string } = {}) {
    this.counter = opts.counter ?? this.counter + 1;
    const authData = this.authData(0x01 | (opts.uv === false ? 0 : 0x04));
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: opts.origin ?? this.origin }));
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.priv);
    const userHandle = opts.userHandle ?? this.userHandle;
    return {
      id: this.id.toString("base64url"), clientDataJSON: clientDataJSON.toString("base64url"), authenticatorData: authData.toString("base64url"), signature: signature.toString("base64url"),
      ...(userHandle ? { userHandle } : {}),
    };
  }
}
