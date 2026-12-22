/**
 * Schriftsammlungen (TrueType/OpenType Collection, `.ttc`/`.otc`): opentype.js liest nur Einzelschriften. Viele
 * Systemschriften (z. B. auf macOS) liegen als Sammlung vor; hier wird ein Schnitt als eigenständige Schrift
 * herausgelöst (Tabellenverzeichnis neu, Tabellen unverändert).
 */
const u32 = (d: DataView, o: number) => d.getUint32(o);
const u16 = (d: DataView, o: number) => d.getUint16(o);

const view = (bytes: ArrayBuffer | Uint8Array) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return { u8, dv: new DataView(u8.buffer, u8.byteOffset, u8.byteLength) };
};

export function isCollection(bytes: ArrayBuffer | Uint8Array): boolean {
  const { u8 } = view(bytes);
  return u8.length >= 12 && u8[0] === 0x74 && u8[1] === 0x74 && u8[2] === 0x63 && u8[3] === 0x66; // „ttcf“
}

/** Anzahl der Schnitte (1 bei einer Einzelschrift) */
export function collectionSize(bytes: ArrayBuffer | Uint8Array): number {
  if (!isCollection(bytes)) return 1;
  return u32(view(bytes).dv, 8);
}

/** Schnitt `index` als eigenständige Schrift */
export function extractFace(bytes: ArrayBuffer | Uint8Array, index: number): Uint8Array {
  const { u8, dv } = view(bytes);
  if (!isCollection(u8)) return u8;
  const count = u32(dv, 8);
  if (index < 0 || index >= count) throw new Error(`Schnitt ${index} fehlt in der Sammlung (${count} Schnitte)`);
  const base = u32(dv, 12 + 4 * index);
  const numTables = u16(dv, base + 4);
  const tables: { tag: number; checksum: number; offset: number; length: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const r = base + 12 + 16 * i;
    tables.push({ tag: u32(dv, r), checksum: u32(dv, r + 4), offset: u32(dv, r + 8), length: u32(dv, r + 12) });
  }
  const pad = (n: number) => (n + 3) & ~3;
  let size = 12 + 16 * numTables;
  for (const t of tables) size += pad(t.length);
  const out = new Uint8Array(size);
  const od = new DataView(out.buffer);
  out.set(u8.subarray(base, base + 12), 0); // sfntVersion, numTables, searchRange, entrySelector, rangeShift
  let at = 12 + 16 * numTables;
  tables.forEach((t, i) => {
    const r = 12 + 16 * i;
    od.setUint32(r, t.tag); od.setUint32(r + 4, t.checksum); od.setUint32(r + 8, at); od.setUint32(r + 12, t.length);
    out.set(u8.subarray(t.offset, t.offset + t.length), at);
    at += pad(t.length);
  });
  return out;
}

/** PostScript-Name eines Schnitts (Name-ID 6) – zum Auswählen in einer Sammlung */
export function postscriptName(face: Uint8Array): string | undefined {
  const { dv } = view(face);
  const n = u16(dv, 4);
  let nameOff = -1;
  for (let i = 0; i < n; i++) if (u32(dv, 12 + 16 * i) === 0x6e616d65 /* name */) nameOff = u32(dv, 12 + 16 * i + 8);
  if (nameOff < 0) return undefined;
  const count = u16(dv, nameOff + 2), strings = nameOff + u16(dv, nameOff + 4);
  for (let i = 0; i < count; i++) {
    const r = nameOff + 6 + 12 * i;
    const platform = u16(dv, r), nameId = u16(dv, r + 6), len = u16(dv, r + 8), off = u16(dv, r + 10);
    if (nameId !== 6) continue;
    const at = strings + off;
    if (platform === 3 || platform === 0) { // UTF-16BE
      let s = "";
      for (let k = 0; k < len; k += 2) s += String.fromCharCode(u16(dv, at + k));
      return s;
    }
    if (platform === 1) { let s = ""; for (let k = 0; k < len; k++) s += String.fromCharCode(dv.getUint8(at + k)); return s; }
  }
  return undefined;
}

/** Einzelschrift aus Daten, die auch eine Sammlung sein können; mit PostScript-Name den passenden Schnitt wählen */
export function singleFace(bytes: ArrayBuffer | Uint8Array, postscript?: string): Uint8Array {
  if (!isCollection(bytes)) return view(bytes).u8;
  const n = collectionSize(bytes);
  for (let i = 0; i < n; i++) {
    const face = extractFace(bytes, i);
    if (!postscript || postscriptName(face) === postscript) return face;
  }
  return extractFace(bytes, 0);
}
