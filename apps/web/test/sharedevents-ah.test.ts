/**
 * Eingefrorene Tabs und die geteilte Glocken-Verbindung (docs/19, Phase 6, Strang AH): Ein eingefrorener führender Tab gibt
 * Schloss und Verbindung ab, ein eingefrorener wartender Tab verlässt die Warteschlange; beim Fortsetzen bewirbt er sich
 * neu und lädt seinen Stand neu. Fakes wie in sharedevents-ab.test.ts.
 */
import { describe, expect, it } from "vitest";
import { startSharedEvents, type ChannelLike, type LifecycleLike, type LockManagerLike, type SharedEventsEnv, type SharedRole, type SourceLike } from "../src/sharedevents.ts";

/** Lebenszyklus eines Tabs zum Auslösen von freeze/resume */
function lifecycle() {
  const freeze = new Set<() => void>(), resume = new Set<() => void>();
  const l: LifecycleLike & { freeze(): void; resume(): void } = {
    onFreeze: (cb) => { freeze.add(cb); return () => { freeze.delete(cb); }; },
    onResume: (cb) => { resume.add(cb); return () => { resume.delete(cb); }; },
    freeze: () => { for (const f of freeze) f(); },
    resume: () => { for (const f of resume) f(); },
  };
  return l;
}

/** Schlösser wie `navigator.locks` (exklusiv, Warteschlange in Reihenfolge, ifAvailable, signal) */
function fakeLocks(): LockManagerLike {
  const held = new Set<string>();
  const queue = new Map<string, { run: () => void; signal?: AbortSignal | undefined }[]>();
  const grant = (name: string, cb: (l: unknown) => unknown, resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
    held.add(name);
    Promise.resolve().then(() => cb({ name })).then(resolve, reject).finally(() => {
      held.delete(name);
      const q = queue.get(name) ?? [];
      const next = q.shift();
      next?.run();
    });
  };
  return {
    request(name, opts, cb) {
      return new Promise((resolve, reject) => {
        if (opts.ifAvailable && held.has(name)) { Promise.resolve().then(() => cb(null)).then(resolve, reject); return; }
        if (!held.has(name)) { grant(name, cb, resolve, reject); return; }
        const q = queue.get(name) ?? [];
        const entry = { run: () => grant(name, cb, resolve, reject), signal: opts.signal };
        q.push(entry);
        queue.set(name, q);
        opts.signal?.addEventListener("abort", () => {
          const i = q.indexOf(entry);
          if (i >= 0) { q.splice(i, 1); reject(new DOMException("abgebrochen", "AbortError")); }
        });
      });
    },
  };
}

/** Kanal wie `BroadcastChannel`: an alle anderen Teilnehmer gleichen Namens, nie an sich selbst */
function fakeBus() {
  const members = new Set<{ name: string; ch: ChannelLike }>();
  return (name: string): ChannelLike => {
    const ch: ChannelLike = {
      onmessage: null,
      postMessage(m) { for (const o of members) if (o.name === name && o.ch !== ch) { const data = structuredClone(m); queueMicrotask(() => o.ch.onmessage?.({ data })); } },
      close() { for (const o of members) if (o.ch === ch) members.delete(o); },
    };
    members.add({ name, ch });
    return ch;
  };
}

/** Server: offene SSE-Verbindungen, an alle senden */
function fakeServer() {
  const open = new Set<{ emit(t: string, d: string): void; closed: boolean }>();
  let opened = 0;
  return {
    source: (_url: string): SourceLike => {
      opened++;
      const ls = new Map<string, ((e: { data: string }) => void)[]>();
      const s = { closed: false, emit(t: string, d: string) { if (!s.closed) for (const l of ls.get(t) ?? []) l({ data: d }); } };
      open.add(s);
      // wie der Server: „hello“ direkt nach dem Verbinden
      queueMicrotask(() => s.emit("hello", JSON.stringify({ unread: 0 })));
      return { addEventListener: (t, l) => ls.set(t, [...(ls.get(t) ?? []), l]), close: () => { s.closed = true; open.delete(s); } };
    },
    send(t: string, d: unknown) { for (const s of open) s.emit(t, JSON.stringify(d)); },
    get connections() { return open.size; },
    get opened() { return opened; },
  };
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function tab(env: SharedEventsEnv) {
  const t = { events: [] as string[], resyncs: 0, role: undefined as SharedRole | undefined, stop: () => {} };
  t.stop = startSharedEvents({
    url: "/api/me/events", key: "bell:u1", events: ["hello", "notification", "read"], env,
    onEvent: (type, data) => t.events.push(`${type}:${data}`),
    onResync: () => { t.resyncs++; },
    onRole: (r) => { t.role = r; },
  });
  return t;
}

describe("eingefrorene Tabs (Strang AH)", () => {
  it("führender Tab friert ein: ein anderer übernimmt; beim Fortsetzen folgt er und lädt neu", async () => {
    const server = fakeServer();
    const locks = fakeLocks(), bus = fakeBus();
    const la = lifecycle(), lb = lifecycle();
    const a = tab({ locks, channel: bus, source: server.source, lifecycle: la });
    const b = tab({ locks, channel: bus, source: server.source, lifecycle: lb });
    await flush();
    expect([a.role, b.role]).toEqual(["leader", "follower"]);
    la.freeze();
    await flush();
    expect(b.role).toBe("leader");
    expect(server.connections).toBe(1);
    server.send("notification", { unread: 1, notification: null });
    await flush();
    expect(b.events.filter((e) => e.startsWith("notification"))).toHaveLength(1);
    const before = a.resyncs;
    la.resume();
    await flush();
    expect(a.role).toBe("follower");
    expect(a.resyncs).toBeGreaterThan(before);
    expect(server.connections).toBe(1);
    server.send("read", { unread: 0, all: true });
    await flush();
    expect(a.events.at(-1)).toBe('read:{"unread":0,"all":true}');
    a.stop(); b.stop();
    await flush();
    expect(server.connections).toBe(0);
  });

  it("wartender Tab friert ein: verlässt die Warteschlange; ein wacher Tab übernimmt", async () => {
    const server = fakeServer();
    const locks = fakeLocks(), bus = fakeBus();
    const la = lifecycle(), lb = lifecycle(), lc = lifecycle();
    const a = tab({ locks, channel: bus, source: server.source, lifecycle: la });
    const b = tab({ locks, channel: bus, source: server.source, lifecycle: lb });
    const c = tab({ locks, channel: bus, source: server.source, lifecycle: lc });
    await flush();
    lb.freeze();
    a.stop();
    await flush();
    expect(c.role).toBe("leader");
    expect(server.connections).toBe(1);
    lb.resume();
    await flush();
    expect(b.role).toBe("follower");
    c.stop();
    await flush();
    expect(b.role).toBe("leader");
    expect(server.connections).toBe(1);
    b.stop();
    await flush();
    expect(server.connections).toBe(0);
  });

  it("einziger Tab friert ein und setzt fort: führt wieder, verbindet neu und lädt neu", async () => {
    const server = fakeServer();
    const la = lifecycle();
    const a = tab({ locks: fakeLocks(), channel: fakeBus(), source: server.source, lifecycle: la });
    await flush();
    la.freeze();
    await flush();
    expect(server.connections).toBe(0);
    la.resume();
    await flush();
    expect(a.role).toBe("leader");
    expect(server.connections).toBe(1);
    expect(server.opened).toBe(2);
    expect(a.resyncs).toBe(1);
    a.stop();
    await flush();
    expect(server.connections).toBe(0);
  });

  it("Einfrieren nach dem Beenden bzw. doppelt: keine Wirkung", async () => {
    const server = fakeServer();
    const la = lifecycle();
    const a = tab({ locks: fakeLocks(), channel: fakeBus(), source: server.source, lifecycle: la });
    await flush();
    la.resume(); // nicht eingefroren: nichts
    await flush();
    expect(server.opened).toBe(1);
    a.stop();
    la.freeze(); la.resume();
    await flush();
    expect(server.connections).toBe(0);
    expect(server.opened).toBe(1);
  });
});
