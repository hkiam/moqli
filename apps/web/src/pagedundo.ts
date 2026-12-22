/**
 * Rückgängig je Seite (docs/19a 3.4): ein Y.UndoManager je geladenem Doc (Kopf, Seiten) – Änderungen erfasst der
 * UndoManager des Docs, in das die Brücke sie weiterleitet. Diese Fassade hält die gemeinsame Reihenfolge der Schritte
 * (ein Schritt kann mehrere Docs betreffen, z. B. Seitenname und Inhalt) und bietet dieselbe Schnittstelle wie ein
 * einzelner UndoManager (undo/redo/stopCapturing, Ereignisse, undoStack.length, captureTimeout). Seitenübergreifende
 * Vorgänge (Ebene auf andere Seite, Seite duplizieren/löschen) laufen auf dem Server; sie stehen als eigener Schritt
 * in der Reihenfolge und werden über ihre Vorgangsnummer zurückgenommen. Felder von Ebenen nicht geladener Seiten (Hülle)
 * setzt ebenfalls der Server (Strang U); ein solcher Vorgang gehört zum Schritt der Transaktion, in der er entstand
 * (`reserveOp`), z. B. „Übertragen“: Instanz und Hauptkomponente sind ein Schritt.
 */
import { Y } from "@moqli/model";

export interface UndoStepEvent { stackItem: { meta: Map<unknown, unknown> } }
type Handler = (e: UndoStepEvent) => void;

/** Schnittstelle, die der Editor von „session.undo“ braucht (Y.UndoManager erfüllt sie auch) */
export interface UndoLike {
  undo(): unknown;
  redo(): unknown;
  stopCapturing(): void;
  on(ev: "stack-item-added" | "stack-item-popped", h: Handler): void;
  off(ev: "stack-item-added" | "stack-item-popped", h: Handler): void;
  readonly undoStack: { length: number };
  readonly redoStack: { length: number };
  captureTimeout: number;
  destroy(): void;
}

/** Seitenübergreifender Vorgang: Rücknahme liefert die Nummer des Gegenvorgangs (für Wiederholen) */
export interface OpStep { opId: string; label: string; run(opId: string): Promise<{ opId: string }> }

/** Server-Vorgang in einem Schritt; `op` fehlt, solange die Antwort aussteht (bzw. nach einem Fehlschlag) */
interface OpRef { op: OpStep | undefined; done: boolean; ready: Promise<void> }

/**
 * Ein Schritt: eigene Änderungen an Docs (je UndoManager) und/oder Server-Vorgänge – z. B. „Übertragen“ beim
 * seitenweisen Bearbeiten: Instanz im Seiten-Doc, Hauptkomponente einer nicht geladenen Seite auf dem Server (Strang U).
 */
interface Step { managers: Set<Y.UndoManager>; ops: OpRef[]; meta: Map<unknown, unknown>; at: number; running?: Promise<void> | undefined }

/** Platz für einen Server-Vorgang, dessen Antwort noch aussteht (`reserveOp`) */
export interface OpSlot {
  /** gehört zu einem Schritt mit eigenen Änderungen an Docs (z. B. Instanz beim „Übertragen“) */
  readonly joined: boolean;
  resolve(op: OpStep): void;
  /** Vorgang ging nicht: aus dem Schritt nehmen (ein leerer Schritt verfällt) */
  fail(): void;
}

export class PagedUndo implements UndoLike {
  private managers = new Map<string, Y.UndoManager>();
  private undoSteps: Step[] = [];
  private redoSteps: Step[] = [];
  private handlers = { "stack-item-added": new Set<Handler>(), "stack-item-popped": new Set<Handler>() };
  /** Schritt, zu dem Einträge aus derselben Transaktion (andere Docs) noch dazukommen */
  private burst: Step | undefined;
  /** zuletzt über `reserveOp` angelegter Schritt nur aus Server-Vorgängen (Zusammenfassen schneller Folgen) */
  private opBurst: Step | undefined;
  private replaying = false;
  /**
   * Schritt, zu dem die nächsten eigenen Änderungen an einem Doc gehören (Strang W: Server-Vorgang aus derselben
   * Transaktion wie eine zurückgehaltene Änderung an einer angesehenen Seite – deren Schritt entsteht erst beim Anhängen)
   */
  private joinOn = new Map<string, Step>();
  private timeout: number;
  /**
   * Muss Rückgängig/Wiederholen erst warten (Strang W: Änderung an einer angesehenen Seite, deren Seiten-Doc noch lädt –
   * ihr Schritt entsteht erst beim Anhängen)? Dann läuft der Aufruf danach; scheitert das Warten, fällt er aus (`onError`).
   */
  gate: (() => Promise<void> | undefined) | undefined;

  constructor(private readonly origin: unknown, captureTimeout = 400, private readonly onError?: (e: Error) => void) {
    this.timeout = captureTimeout;
  }

  get undoStack() { return { length: this.undoSteps.length }; }
  get redoStack() { return { length: this.redoSteps.length }; }
  get captureTimeout() { return this.timeout; }
  set captureTimeout(v: number) { this.timeout = v; for (const m of this.managers.values()) m.captureTimeout = v; }

  /** Doc aufnehmen (Kopf oder Seite): erfasst eigene Änderungen an den Tabellen */
  add(key: string, doc: Y.Doc, tables: string[]) {
    if (this.managers.has(key)) return;
    const m = new Y.UndoManager(tables.map((t) => doc.getMap(t)), { trackedOrigins: new Set([this.origin]), captureTimeout: this.timeout });
    m.on("stack-item-added", (e: { type: "undo" | "redo" }) => {
      if (this.replaying || e.type !== "undo") return;
      if (this.burst) { this.burst.managers.add(m); return; }
      const j = this.joinOn.get(key);
      if (j) {
        this.joinOn.delete(key);
        if (this.undoSteps.includes(j)) { j.managers.add(m); m.stopCapturing(); return; }
      }
      const step: Step = { managers: new Set([m]), ops: [], meta: new Map(), at: Date.now() };
      this.push(step);
      this.burst = step;
      queueMicrotask(() => { if (this.burst === step) this.burst = undefined; });
    });
    this.managers.set(key, m);
  }

  /** Doc entfernen (Seite gelöscht): seine Schritte verfallen */
  remove(key: string) {
    const m = this.managers.get(key);
    if (!m) return;
    this.managers.delete(key);
    const keep = (s: Step) => (s.managers.delete(m), s.managers.size > 0 || s.ops.length > 0);
    this.undoSteps = this.undoSteps.filter(keep);
    this.redoSteps = this.redoSteps.filter(keep);
    m.destroy();
  }

  /**
   * Hat das Doc Schritte zum Rückgängigmachen bzw. Wiederholen (auch noch nicht abgeschlossene)? Solange ja, darf die
   * Sitzung es nicht freigeben (Strang F: Seiten ohne eigene Bearbeitung werden beim Verlassen freigegeben).
   */
  uses(key: string): boolean {
    const m = this.managers.get(key);
    if (!m) return false;
    if (m.undoStack.length || m.redoStack.length) return true;
    const has = (s: Step) => s.managers.has(m);
    return this.undoSteps.some(has) || this.redoSteps.some(has);
  }

  /** seitenübergreifender Vorgang als eigener Schritt */
  pushOp(op: OpStep) {
    this.stopCapturing();
    this.push({ managers: new Set(), ops: [{ op, done: true, ready: Promise.resolve() }], meta: new Map(), at: Date.now() });
    this.burst = undefined;
  }

  /**
   * Server-Vorgang, dessen Antwort noch aussteht, in die Reihenfolge stellen (synchron, z. B. während eine Änderung an
   * der Hülle abgewiesen wird): Gehört er zur laufenden Transaktion mit eigenen Änderungen an Docs, wird er Teil dieses
   * Schritts (ein Rückgängig-Schritt für „Übertragen“). Sonst ein eigener Schritt – innerhalb von `mergeWithin` ms nach
   * dem vorigen solchen Schritt (der noch oben liegt) derselbe (z. B. Regler ziehen). `joinDoc`: Die eigenen Änderungen
   * derselben Transaktion an diesem Doc kommen erst später (zurückgehalten bis zum Anhängen) – sie werden Teil dieses
   * Schritts statt eines eigenen darüber.
   */
  reserveOp(mergeWithin = 0, joinDoc?: string): OpSlot {
    let step = this.burst;
    const joined = !!step?.managers.size || (!step && !!joinDoc);
    if (joinDoc && !step) mergeWithin = -1; // eigener Schritt, der auf die Änderungen des Docs wartet
    const top = this.undoSteps[this.undoSteps.length - 1];
    if (!step && top && top === this.opBurst && !this.redoSteps.length && Date.now() - top.at <= mergeWithin) step = top;
    if (!step) {
      for (const m of this.managers.values()) m.stopCapturing();
      step = { managers: new Set(), ops: [], meta: new Map(), at: Date.now() };
      this.push(step);
      if (joinDoc) this.joinOn.set(joinDoc, step); else this.opBurst = step;
    }
    step.at = Date.now();
    let settle!: () => void;
    const ref: OpRef = { op: undefined, done: false, ready: new Promise<void>((r) => { settle = r; }) };
    step.ops.push(ref);
    const s = step;
    return {
      joined,
      resolve: (op) => { ref.op = op; ref.done = true; settle(); },
      fail: () => { ref.done = true; this.dropRef(s, ref); settle(); },
    };
  }

  /** Läuft gerade eine Transaktion mit eigenen Änderungen an Docs (ein Server-Vorgang würde Teil dieses Schritts)? */
  inBurst() { return !!this.burst?.managers.size; }

  /** Server-Vorgang aus seinem Schritt nehmen; ein leerer Schritt verfällt */
  private dropRef(step: Step, ref: OpRef) {
    const i = step.ops.indexOf(ref);
    if (i >= 0) step.ops.splice(i, 1);
    if (step.managers.size || step.ops.length) return;
    for (const list of [this.undoSteps, this.redoSteps]) { const j = list.indexOf(step); if (j >= 0) list.splice(j, 1); }
    if (this.opBurst === step) this.opBurst = undefined;
  }

  private push(step: Step) {
    this.undoSteps.push(step);
    // neuer Schritt: Wiederholen verfällt (auch in den einzelnen UndoManagern)
    if (this.redoSteps.length) { this.redoSteps = []; for (const m of this.managers.values()) m.clear(false, true); }
    for (const h of this.handlers["stack-item-added"]) h({ stackItem: { meta: step.meta } });
  }

  stopCapturing() {
    this.burst = undefined;
    this.opBurst = undefined;
    for (const m of this.managers.values()) m.stopCapturing();
  }

  undo(waited = false) {
    const wait = waited ? undefined : this.gate?.();
    // Warten gescheitert (Seite nicht ladbar): nicht einfach einen älteren Schritt nehmen, sondern melden
    if (wait) { void wait.then(() => this.undo(true), (e: Error) => this.onError?.(e)); return null; }
    return this.replay(this.undoSteps, this.redoSteps, "undo");
  }
  redo(waited = false) {
    const wait = waited ? undefined : this.gate?.();
    if (wait) { void wait.then(() => this.redo(true), (e: Error) => this.onError?.(e)); return null; }
    return this.replay(this.redoSteps, this.undoSteps, "redo");
  }

  private replay(from: Step[], to: Step[], dir: "undo" | "redo") {
    const step = from.pop();
    if (!step) return null;
    this.stopCapturing();
    if (step.managers.size) {
      this.replaying = true;
      try { for (const m of step.managers) m[dir](); } finally { this.replaying = false; }
    }
    to.push(step);
    if (step.ops.length) this.runOps(step, dir);
    for (const h of this.handlers["stack-item-popped"]) h({ stackItem: { meta: step.meta } });
    return step;
  }

  /**
   * Server-Vorgänge eines Schritts auf dem Server umkehren (Rückgängig: in umgekehrter Reihenfolge), nacheinander und nach
   * dem vorigen Durchlauf desselben Schritts; noch ausstehende Antworten werden abgewartet. Ergebnis kommt als Update
   * der Docs bzw. über die Hülle. Geht es nicht mehr (Datei gespeichert, Server neu gestartet), verfällt der Vorgang.
   */
  private runOps(step: Step, dir: "undo" | "redo") {
    const refs = dir === "undo" ? [...step.ops].reverse() : [...step.ops];
    const go = async () => {
      for (const ref of refs) {
        if (!ref.done) await ref.ready;
        const op = ref.op;
        if (!op) continue;
        try {
          const r = await op.run(op.opId);
          ref.op = { ...op, opId: r.opId };
        } catch (e) {
          this.dropRef(step, ref);
          this.onError?.(e as Error);
        }
      }
    };
    const prev = step.running;
    const run: Promise<void> = (prev ? prev.then(go) : go()).finally(() => { if (step.running === run) step.running = undefined; });
    step.running = run;
  }

  on(ev: "stack-item-added" | "stack-item-popped", h: Handler) { this.handlers[ev].add(h); }
  off(ev: "stack-item-added" | "stack-item-popped", h: Handler) { this.handlers[ev].delete(h); }

  destroy() {
    for (const m of this.managers.values()) m.destroy();
    this.managers.clear();
    this.undoSteps = []; this.redoSteps = [];
  }
}
