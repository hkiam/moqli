/**
 * Großes Yjs-Update (Format V1) in kleinere Updates zerlegen, die nacheinander angewendet denselben Stand ergeben
 * (Strang G, docs/19 Phase 5). Zweck: Ein Seiten-Doc mit 70k Knoten (≈ 100 MB Update) baut sich im Hauptthread nicht
 * in einem Stück auf (0,5–1,8 s Blockade), sondern in Abschnitten von ≈ 1 MB mit Abgabe an die Ereignisschleife.
 *
 * Yjs kennt nur eine Untergrenze (`diffUpdate` mit Zustandsvektor), keine Obergrenze. Deshalb liest dieser Baustein die
 * Struct-Grenzen selbst (nur Längen und Abhängigkeiten, keine Inhalte) und kopiert Byte-Bereiche: Im Format V1 ist jedes
 * Struct für sich kodiert (keine gemeinsamen Tabellen), ein Abschnitt ist also Kopf + zusammenhängende Struct-Bytes je
 * Client. Reihenfolge: Ein Struct kommt erst in einen Abschnitt, wenn alles, worauf es zeigt (`origin`,
 * `rightOrigin`, Eltern-ID), schon in diesem oder einem früheren Abschnitt liegt – so entstehen beim Anwenden keine
 * wartenden Structs. Die Löschmenge hängt am letzten Abschnitt. Unbekannte Inhalte → `undefined` (dann ungeteilt).
 *
 * Seit Strang AA im Modell: Auch der Browser zerlegt damit das Seiten-Doc beim Anhängen (im Worker, syncworker.ts).
 */

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  byte(): number {
    if (this.pos >= this.b.length) throw new Error("Update zu kurz");
    return this.b[this.pos++]!;
  }
  /** lib0 varUint (bis 2^53) */
  uint(): number {
    let n = 0, mult = 1;
    for (;;) {
      const r = this.byte();
      n += (r & 127) * mult;
      if (r < 128) return n;
      mult *= 128;
      if (mult > 2 ** 56) throw new Error("Zahl zu groß");
    }
  }
  skip(n: number) { this.pos += n; if (this.pos > this.b.length) throw new Error("Update zu kurz"); }
  /** lib0 varString überspringen; Länge in UTF-16-Einheiten (wie `String.length`) */
  string(): number {
    const len = this.uint();
    const end = this.pos + len;
    if (end > this.b.length) throw new Error("Update zu kurz");
    let units = 0;
    for (let i = this.pos; i < end; i++) {
      const c = this.b[i]!;
      if ((c & 0xc0) !== 0x80) units += c >= 0xf0 ? 2 : 1;
    }
    this.pos = end;
    return units;
  }
  /** lib0 readAny überspringen */
  any(): void {
    const t = this.byte();
    switch (t) {
      case 127: case 126: case 121: case 120: return;
      case 125: { let r: number; do r = this.byte(); while (r & 128); return; }
      case 124: this.skip(4); return;
      case 123: case 122: this.skip(8); return;
      case 119: this.string(); return;
      case 118: { const n = this.uint(); for (let i = 0; i < n; i++) { this.string(); this.any(); } return; }
      case 117: { const n = this.uint(); for (let i = 0; i < n; i++) this.any(); return; }
      case 116: this.skip(this.uint()); return;
      default: throw new Error(`unbekannter Wert-Typ ${t}`);
    }
  }
}

interface Section { client: number; startClock: number; begin: number[]; clock: number[]; len: number[]; deps: number[][]; end: number }

/** Structs eines V1-Updates lesen: je Client Byte-Anfang, Uhr, Länge und Abhängigkeiten ([client, clock, …]) */
function parse(u: Uint8Array): { sections: Section[]; ds: Uint8Array } {
  const r = new Reader(u);
  const sections: Section[] = [];
  const n = r.uint();
  for (let s = 0; s < n; s++) {
    const count = r.uint();
    const client = r.uint();
    let clock = r.uint();
    const sec: Section = { client, startClock: clock, begin: [], clock: [], len: [], deps: [], end: 0 };
    for (let j = 0; j < count; j++) {
      sec.begin.push(r.pos);
      sec.clock.push(clock);
      const info = r.byte();
      const ref = info & 31;
      const deps: number[] = [];
      let len = 1;
      if (ref === 0 || ref === 10) len = r.uint(); // GC bzw. Skip
      else {
        if (info & 128) deps.push(r.uint(), r.uint());
        if (info & 64) deps.push(r.uint(), r.uint());
        if ((info & 192) === 0) {
          if (r.uint() === 1) r.string(); // Wurzeltyp über Namen
          else deps.push(r.uint(), r.uint()); // Eltern-ID
          if (info & 32) r.string(); // Schlüssel in der Map
        }
        switch (ref) {
          case 1: len = r.uint(); break; // gelöscht
          case 2: { len = r.uint(); for (let i = 0; i < len; i++) r.string(); break; } // JSON
          case 3: r.skip(r.uint()); break; // binär
          case 4: len = r.string(); break; // Text
          case 5: r.string(); break; // Embed
          case 6: r.string(); r.string(); break; // Format
          case 7: { const tr = r.uint(); if (tr === 3 || tr === 5) r.string(); break; } // Typ
          case 8: { len = r.uint(); for (let i = 0; i < len; i++) r.any(); break; } // Any
          case 9: r.string(); r.any(); break; // Subdoc
          default: throw new Error(`unbekannter Inhalt ${ref}`);
        }
      }
      sec.len.push(len);
      sec.deps.push(deps);
      clock += len;
    }
    sec.end = r.pos;
    sections.push(sec);
  }
  return { sections, ds: u.subarray(r.pos) };
}

function writeUint(out: number[], n: number) {
  while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
}

/**
 * Update in Abschnitte von ungefähr `maxBytes` zerlegen (siehe Dateikopf). Ergebnis: Updates, die nacheinander
 * angewendet denselben Stand ergeben wie das ganze; `undefined`, wenn das Update nicht lesbar ist.
 */
export function sliceUpdate(u: Uint8Array, maxBytes = 1 << 20): Uint8Array[] | undefined {
  let p: ReturnType<typeof parse>;
  try { p = parse(u); } catch { return undefined; }
  const total = p.sections.reduce((a, s) => a + s.begin.length, 0);
  if (u.length <= maxBytes || total === 0) return [u];
  // Clients mit den meisten Structs zuerst (meist der Ausgangsstand, auf den alle anderen zeigen)
  const secs = [...p.sections].sort((a, b) => b.begin.length - a.begin.length);
  const inUpdate = new Map<number, Section>(secs.map((s) => [s.client, s]));
  // bisher aufgenommener Stand je Client (Uhr nach dem letzten aufgenommenen Struct)
  const done = new Map<number, number>(secs.map((s) => [s.client, s.startClock]));
  const next = new Map<number, number>(secs.map((s) => [s.client, 0]));
  const met = (deps: number[]) => {
    for (let i = 0; i < deps.length; i += 2) {
      const c = deps[i]!, k = deps[i + 1]!;
      if (!inUpdate.has(c)) continue; // liegt schon im Doc (bzw. Yjs löst es selbst)
      if ((done.get(c) ?? 0) <= k && k >= inUpdate.get(c)!.startClock) return false;
    }
    return true;
  };
  const chunks: { client: number; from: number; to: number }[][] = [];
  let cur: { client: number; from: number; to: number }[] = [];
  // Lauf je Client im aktuellen Abschnitt (statt `cur.find` je Struct: bei vielen Clients quadratisch)
  let runOf = new Map<number, { client: number; from: number; to: number }>();
  let curBytes = 0;
  const close = () => { if (cur.length) chunks.push(cur); cur = []; runOf = new Map(); curBytes = 0; };
  const extend = (client: number, from: number, to: number) => {
    const run = runOf.get(client);
    if (run) { run.to = to; return; }
    const r = { client, from, to };
    cur.push(r);
    runOf.set(client, r);
  };
  let left = total;
  while (left > 0) {
    let progress = false;
    for (const s of secs) {
      let i = next.get(s.client)!;
      const n = s.begin.length;
      while (i < n && met(s.deps[i]!)) {
        const size = (i + 1 < n ? s.begin[i + 1]! : s.end) - s.begin[i]!;
        if (curBytes + size > maxBytes && curBytes > 0) close();
        extend(s.client, i, i + 1);
        curBytes += size;
        done.set(s.client, s.clock[i]! + s.len[i]!);
        i++; left--; progress = true;
      }
      next.set(s.client, i);
    }
    if (!progress) {
      // Abhängigkeiten außerhalb (sollte bei einem vollständigen Stand nicht vorkommen): Rest in einem Stück
      for (const s of secs) { const i = next.get(s.client)!; if (i < s.begin.length) { extend(s.client, i, s.begin.length); left -= s.begin.length - i; } }
    }
  }
  close();
  return chunks.map((runs, ci) => {
    const head: number[] = [];
    writeUint(head, runs.length);
    const parts: Uint8Array[] = [];
    let size = 0;
    for (const run of runs) {
      const s = inUpdate.get(run.client)!;
      const h: number[] = [];
      writeUint(h, run.to - run.from);
      writeUint(h, run.client);
      writeUint(h, s.clock[run.from]!);
      const body = u.subarray(s.begin[run.from]!, run.to < s.begin.length ? s.begin[run.to]! : s.end);
      parts.push(Uint8Array.from(h), body);
      size += h.length + body.length;
    }
    const ds = ci === chunks.length - 1 ? p.ds : Uint8Array.of(0);
    const out = new Uint8Array(head.length + size + ds.length);
    out.set(head, 0);
    let o = head.length;
    for (const x of parts) { out.set(x, o); o += x.length; }
    out.set(ds, o);
    return out;
  });
}
