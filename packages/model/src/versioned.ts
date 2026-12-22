/**
 * Versionierte Tabellen für den Live-Spiegel (docs/19, Phase 1.4).
 *
 * Beim Bearbeiten entsteht je Änderung ein neuer Dokumentstand. Früher war jeder Stand eine flache Kopie der ganzen
 * Knotentabelle (O(N) je Tastendruck, bei 100 000 Knoten ≈ 30 ms). Hier gibt es **eine** veränderliche Tabelle für den
 * jeweils neuesten Stand; ältere Stände werden beim Fortschreiben eingefroren und lesen über eine Kette von
 * Rückwärtsänderungen („was stand vor diesem Schritt hier?“) und am Ende aus der aktuellen Tabelle. Fortschreiben kostet
 * so nur O(geänderte Einträge); der neueste Stand liest ohne Umweg.
 *
 * Alte Stände werden fast nur kurz gelesen (vorher/nachher-Vergleich, Herkunft); wird einer länger gehalten oder viel
 * gelesen, legt er seinen Stand einmal vollständig ab (Kopie der Verweise, nicht der Werte) und gibt die Kette frei.
 * Die Kette zeigt nur vorwärts: Der neueste Stand hält keine alten fest, nicht mehr erreichbare Schritte räumt der GC ab.
 */

const ABSENT: unique symbol = Symbol("fehlt");
type Slot<V> = V | typeof ABSENT;

interface Step<K, V> {
  /** Werte vor diesem Schritt (ABSENT = gab es nicht) */
  readonly undo: Map<K, Slot<V>>;
  next: Step<K, V> | undefined;
}

/** Lesezugriff auf eine Tabelle */
export interface TableReader<K, V> {
  get(k: K): V | undefined;
  has(k: K): boolean;
  entries(): Iterable<[K, V]>;
}

/** Veränderliche Tabelle des neuesten Stands */
export interface TableBacking<K, V> extends TableReader<K, V> {
  set(k: K, v: V): unknown;
  delete(k: K): unknown;
}

/** Längere Ketten werden beim Lesen einmal vollständig abgelegt */
const MAX_HOPS = 16;

/** Tabelle mit Ständen: `commit` schreibt den neuesten Stand fort und liefert den eingefrorenen Vorgänger */
export class VersionedStore<K, V> {
  private tail: Step<K, V> | undefined;
  /** ungefähre Größe (für das Ablegen alter Stände) */
  size: number;
  /** ausgegebene Stände (schwach), damit `forget` sie erreicht */
  private snaps: WeakRef<Snapshot<K, V>>[] = [];
  private pruneAt = 256;

  constructor(readonly live: TableBacking<K, V>, size: number) { this.size = size; }

  /**
   * Alte Stände vergessen (Strang U): Alle bisher ausgegebenen Stände lesen ab jetzt den neuesten Stand und geben ihre
   * Kette bzw. abgelegte Kopie frei. Für den Viewer nach dem Freigeben einer großen Seite: Alte Render-Closures halten
   * frühere Dokumentstände fest, die sonst alle Knoten der freigegebenen Seite behielten. Danach taugen alte Stände
   * nicht mehr für vorher/nachher-Vergleiche (siehe `cutLineage`).
   */
  forget(): void {
    for (const r of this.snaps) r.deref()?.followLive();
    this.snaps = [];
    this.pruneAt = 256;
    this.tail = undefined;
  }

  /** Änderungen übernehmen (undefined entfernt den Eintrag); liefert den Stand vor den Änderungen */
  commit(changes: Iterable<readonly [K, V | undefined]>): Snapshot<K, V> {
    const undo = new Map<K, Slot<V>>();
    for (const [k, v] of changes) {
      const had = this.live.has(k);
      if (!undo.has(k)) undo.set(k, had ? this.live.get(k)! : ABSENT);
      if (v === undefined) { if (had) { this.live.delete(k); this.size--; } }
      else { if (!had) this.size++; this.live.set(k, v); }
    }
    const step: Step<K, V> = { undo, next: undefined };
    if (this.tail) this.tail.next = step;
    this.tail = step;
    const snap = new Snapshot(this, step);
    this.snaps.push(new WeakRef(snap));
    if (this.snaps.length >= this.pruneAt) {
      this.snaps = this.snaps.filter((r) => r.deref());
      this.pruneAt = Math.max(256, this.snaps.length * 2);
    }
    return snap;
  }
}

/** Eingefrorener Stand einer `VersionedStore` */
export class Snapshot<K, V> implements TableReader<K, V> {
  private own: Map<K, V> | undefined;
  /** bisher gelaufene Kettenschritte; übersteigt das die Tabellengröße, lohnt das Ablegen */
  private cost = 0;

  constructor(private readonly store: VersionedStore<K, V>, private step: Step<K, V> | undefined) {}

  /** Ab jetzt den neuesten Stand lesen (`VersionedStore.forget`) */
  followLive(): void { this.own = undefined; this.step = undefined; this.following = true; }
  /** liest dauerhaft den neuesten Stand (ohne eigene Kopie, damit nichts Altes wieder festgehalten wird) */
  private following = false;

  private slot(k: K): Slot<V> {
    if (this.following) { const live = this.store.live; return live.has(k) ? live.get(k)! : ABSENT; }
    if (this.own) return this.own.has(k) ? this.own.get(k)! : ABSENT;
    let hops = 0;
    for (let st = this.step; st; st = st.next) {
      const v = st.undo.get(k);
      if (v !== undefined || st.undo.has(k)) { this.cost += hops; return v as Slot<V>; }
      if (++hops > MAX_HOPS) return this.fromOwn(k);
    }
    if ((this.cost += hops) > this.store.size) return this.fromOwn(k);
    const live = this.store.live;
    return live.has(k) ? live.get(k)! : ABSENT;
  }

  private fromOwn(k: K): Slot<V> {
    const m = this.materialize();
    return m.has(k) ? m.get(k)! : ABSENT;
  }

  /**
   * Stand vollständig ablegen (einmalig O(N) Verweise) und die Kette freigeben. Ein Stand, der dem neuesten folgt
   * (`forget`), legt dabei einmal eine eigene Kopie an und folgt danach nicht mehr (nur zum Schreiben nötig; Lesen geht
   * über `entries`/`keys`/`size` direkt auf den neuesten Stand).
   */
  materialize(): Map<K, V> {
    if (this.following) { this.following = false; this.own = new Map(this.store.live.entries()); return this.own; }
    if (this.own) return this.own;
    const steps: Step<K, V>[] = [];
    for (let st = this.step; st; st = st.next) steps.push(st);
    const m = new Map<K, V>(this.store.live.entries());
    for (let i = steps.length - 1; i >= 0; i--) {
      for (const [k, v] of steps[i]!.undo) { if (v === ABSENT) m.delete(k); else m.set(k, v); }
    }
    this.own = m;
    this.step = undefined;
    return m;
  }

  get(k: K): V | undefined { const v = this.slot(k); return v === ABSENT ? undefined : v; }
  has(k: K): boolean { return this.slot(k) !== ABSENT; }
  entries(): Iterable<[K, V]> { return this.following ? this.store.live.entries() : this.materialize().entries(); }
  keys(): Iterable<K> { if (!this.following) return this.materialize().keys(); const out: K[] = []; for (const [k] of this.store.live.entries()) out.push(k); return out; }
  get size(): number { return this.following ? this.store.size : this.materialize().size; }
  /** Stand zum Lesen als Map (folgt er dem neuesten und ist der eine Map, ohne Kopie) */
  readMap(): Map<K, V> { const live = this.store.live; return this.following && live instanceof Map ? live : this.materialize(); }
}

/** Tabelle als Objekt (Knotentabelle `doc.nodes`) */
export function recordBacking<V>(obj: Record<string, V>): TableBacking<string, V> {
  return {
    get: (k) => obj[k],
    has: (k) => Object.hasOwn(obj, k),
    set: (k, v) => { obj[k] = v; },
    delete: (k) => delete obj[k],
    entries: () => Object.entries(obj),
  };
}

/**
 * Eingefrorener Stand als Objekt (Proxy), damit `doc.nodes[id]`, `Object.values`, `in` und Spread wie gewohnt gehen.
 * Schreiben legt den Stand ab und ändert nur diese Kopie (wie früher bei einer flachen Kopie).
 */
export function snapshotRecord<V>(snap: Snapshot<string, V>): Record<string, V> {
  const proto = Object.prototype as unknown as Record<PropertyKey, unknown>;
  return new Proxy({} as Record<string, V>, {
    get: (_, k) => {
      if (typeof k !== "string") return proto[k];
      const v = snap.get(k);
      return v !== undefined ? v : proto[k];
    },
    has: (_, k) => (typeof k === "string" && snap.has(k)) || k in proto,
    ownKeys: () => [...snap.keys()],
    getOwnPropertyDescriptor: (_, k) => {
      if (typeof k !== "string") return undefined;
      const v = snap.get(k);
      return v === undefined ? undefined : { value: v, writable: true, enumerable: true, configurable: true };
    },
    set: (_, k, v) => { if (typeof k !== "string") return false; snap.materialize().set(k, v as V); return true; },
    deleteProperty: (_, k) => { if (typeof k === "string") snap.materialize().delete(k); return true; },
    defineProperty: () => false,
  });
}

/**
 * Map mit Ständen (Kindindex des Editors): `next(changes)` liefert eine neue Map (neue Identität für React-Abhängigkeiten
 * und Caches), ohne alles zu kopieren; diese Map behält ihren bisherigen Inhalt. Schreiben über `set`/`delete` löst eine
 * Map von der Kette (eigene Kopie); `next` geht dann nicht mehr (`canAdvance` ist false).
 */
export class VersionedMap<K, V> extends Map<K, V> {
  #view: TableReader<K, V> & { readonly size: number };
  #store: VersionedStore<K, V> | undefined;
  #detached: Map<K, V> | undefined;
  /** Kette, zu der dieser Stand gehört (gleich für alle Stände aus `of` und `next`) */
  #chain: object;

  private constructor(view: TableReader<K, V> & { readonly size: number }, store: VersionedStore<K, V> | undefined, chain?: object) {
    super();
    this.#view = view;
    this.#store = store;
    this.#chain = chain ?? store ?? {};
  }

  /** Gehören beide Stände zur selben Kette? */
  sameChain(other: unknown): boolean { return other instanceof VersionedMap && other.#chain === this.#chain; }

  /** Übernimmt `map` als neuesten Stand (die Map darf danach nicht mehr direkt geändert werden) */
  static of<K, V>(map: Map<K, V>): VersionedMap<K, V> {
    const store = new VersionedStore<K, V>(map, map.size);
    return new VersionedMap<K, V>(map, store);
  }

  /**
   * Ganze Kette freigeben (Strang U): Dieser Stand ist der neueste seiner Kette und wurde durch einen neu aufgebauten
   * Index abgelöst; alle Stände der Kette sind danach leer. Nur für Stände, die niemand mehr lesen soll.
   */
  releaseChain(): void {
    const store = this.#store;
    if (!store || this.#detached) return;
    store.forget();
    (store.live as Map<K, V>).clear();
    store.size = 0;
    this.#store = undefined;
  }

  /** Ältere Stände dieser Kette lesen ab jetzt den neuesten (siehe `VersionedStore.forget`) */
  forgetHistory(): void { if (this.#store && !this.#detached) this.#store.forget(); }

  /** Neuester Stand seiner Kette, d. h. `next` ist möglich */
  get canAdvance(): boolean { return !!this.#store && !this.#detached; }

  /** Nächster Stand mit den Änderungen (undefined entfernt); diese Map bleibt auf dem bisherigen Stand */
  next(changes: Iterable<readonly [K, V | undefined]>): VersionedMap<K, V> {
    const store = this.#store;
    if (!store || this.#detached) throw new Error("Stand ist nicht der neueste");
    const live = this.#view as Map<K, V>;
    this.#view = store.commit(changes);
    this.#store = undefined;
    return new VersionedMap<K, V>(live, store, this.#chain);
  }

  #own(): Map<K, V> {
    if (!this.#detached) {
      this.#detached = new Map(this.#view.entries());
      this.#view = this.#detached;
      this.#store = undefined;
    }
    return this.#detached;
  }

  override get(k: K): V | undefined { return this.#view.get(k); }
  override has(k: K): boolean { return this.#view.has(k); }
  override set(k: K, v: V): this { this.#own().set(k, v); return this; }
  override delete(k: K): boolean { return this.#own().delete(k); }
  override clear(): void { this.#own().clear(); }
  override entries(): MapIterator<[K, V]> { return (this.#view instanceof Snapshot ? this.#view.readMap() : this.#view as Map<K, V>).entries(); }
  override keys(): MapIterator<K> { return (this.#view instanceof Snapshot ? this.#view.readMap() : this.#view as Map<K, V>).keys(); }
  override values(): MapIterator<V> { return (this.#view instanceof Snapshot ? this.#view.readMap() : this.#view as Map<K, V>).values(); }
  override forEach(fn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) fn.call(thisArg, v, k, this);
  }
  override [Symbol.iterator](): MapIterator<[K, V]> { return this.entries(); }
  /** @internal Größe des Stands (als Accessor auf dem Prototyp, siehe unten) */
  sizeOf(): number { return this.#view.size; }
}
// `size` ist bei Map ein Accessor; in TypeScript nicht als Getter überschreibbar
Object.defineProperty(VersionedMap.prototype, "size", { get(this: VersionedMap<unknown, unknown>) { return this.sizeOf(); }, configurable: true });
