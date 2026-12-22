/** Eine Glocken-Verbindung für alle Tabs (docs/19, Phase 6, Strang AB): Führung über Web Locks, Verteilen über Kanal */
import { describe, expect, it } from "vitest";
import { createRelayFeed, startSharedEvents, type ChannelLike, type LockManagerLike, type SharedEventsEnv, type SharedRole, type SourceLike } from "../src/sharedevents.ts";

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

describe("startSharedEvents", () => {
  it("mehrere Tabs: nur eine Verbindung, alle bekommen die Ereignisse", async () => {
    const server = fakeServer();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: server.source };
    const a = tab(env), b = tab(env), c = tab(env);
    await flush();
    expect(server.connections).toBe(1);
    expect([a.role, b.role, c.role]).toEqual(["leader", "follower", "follower"]);
    server.send("notification", { unread: 1, notification: { id: "n1" } });
    await flush();
    for (const t of [a, b, c]) expect(t.events.filter((e) => e.startsWith("notification"))).toHaveLength(1);
    // erstes „hello“ des sofort führenden Tabs: nichts neu zu laden
    expect(a.resyncs).toBe(0);
  });

  it("führender Tab schließt: ein anderer übernimmt, lädt neu und verteilt weiter", async () => {
    const server = fakeServer();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: server.source };
    const a = tab(env), b = tab(env), c = tab(env);
    await flush();
    const before = [b.resyncs, c.resyncs];
    a.stop();
    await flush();
    expect(server.connections).toBe(1);
    expect(b.role).toBe("leader");
    expect(c.role).toBe("follower");
    // Übernahme: der neue führende Tab und die übrigen laden ihre Liste neu (Ereignisse aus der Lücke)
    expect([b.resyncs, c.resyncs]).toEqual([before[0]! + 1, before[1]! + 1]);
    server.send("read", { unread: 0, all: true });
    await flush();
    expect(b.events.at(-1)).toBe('read:{"unread":0,"all":true}');
    expect(c.events.at(-1)).toBe('read:{"unread":0,"all":true}');
    expect(a.events.some((e) => e.startsWith("read"))).toBe(false);
    b.stop(); c.stop();
    await flush();
    expect(server.connections).toBe(0);
  });

  it("Wiederverbinden des führenden Tabs (zweites hello): alle laden neu", async () => {
    const server = fakeServer();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: server.source };
    const a = tab(env), b = tab(env);
    await flush();
    server.send("hello", { unread: 3 });
    await flush();
    expect(a.resyncs).toBe(1);
    expect(b.resyncs).toBe(2); // erstes hello kam schon über den Kanal, das zweite ebenso
  });

  it("ohne Web Locks bzw. BroadcastChannel: eigene Verbindung je Tab wie bisher", async () => {
    const server = fakeServer();
    const a = tab({ source: server.source });
    const b = tab({ locks: fakeLocks(), source: server.source });
    await flush();
    expect(server.connections).toBe(2);
    expect([a.role, b.role]).toEqual(["alone", "alone"]);
    server.send("notification", { unread: 1, notification: null });
    await flush();
    expect(a.events.at(-1)).toContain("notification");
    expect(b.events.at(-1)).toContain("notification");
    a.stop(); b.stop();
    expect(server.connections).toBe(0);
  });

  it("wartender Tab hört auf: Warteschlange verlassen, übernimmt später nicht", async () => {
    const server = fakeServer();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: server.source };
    const a = tab(env), b = tab(env);
    await flush();
    b.stop();
    await flush();
    a.stop();
    await flush();
    expect(server.connections).toBe(0);
    expect(server.opened).toBe(1);
  });

  it("anderer Schlüssel (andere Person): eigenes Schloss und eigener Kanal", async () => {
    const server = fakeServer();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: server.source };
    const a = tab(env);
    const other = { events: [] as string[] };
    const stop = startSharedEvents({ url: "/api/me/events", key: "bell:u2", events: ["notification"], env, onEvent: (t) => other.events.push(t), onResync: () => {} });
    await flush();
    expect(server.connections).toBe(2);
    stop(); a.stop();
  });
});

describe("createRelayFeed (Glocke über den Live-Strom des Editors)", () => {
  it("führender Editor-Tab nutzt den Live-Strom statt einer eigenen Verbindung und verteilt weiter", async () => {
    const server = fakeServer();
    const feed = createRelayFeed();
    const relay = feed.attach();
    relay.open();
    const detach = () => relay.detach();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: (url) => feed.pick(() => server.source(url)) };
    const editor = tab(env), home = tab(env);
    await flush();
    expect(server.opened).toBe(0);
    expect(editor.role).toBe("leader");
    feed.emit("notification", JSON.stringify({ unread: 1, notification: null }));
    await flush();
    expect(home.events.at(-1)).toContain("notification");
    // Live-Strom verbindet neu: jedes weitergereichte hello heißt neu laden
    feed.emit("hello", JSON.stringify({ unread: 1 }));
    await flush();
    expect(editor.resyncs).toBe(1);
    expect(home.resyncs).toBe(1);
    // Editor-Tab schließt: Start-Tab übernimmt mit eigener Verbindung
    detach();
    editor.stop();
    await flush();
    expect(home.role).toBe("leader");
    expect(server.connections).toBe(1);
    home.stop();
  });
});

describe("Review-Korrekturen Browser (28.11.2026), Befund 4: Glocke verstummt nicht", () => {
  const tick = async (ms = 10) => { await new Promise((r) => setTimeout(r, ms)); await flush(); };

  it("Live-Strom zählt erst ab seinem ersten „hello“; bis dahin wartet der führende Tab ohne eigene Verbindung", async () => {
    const server = fakeServer();
    const feed = createRelayFeed();
    const relay = feed.attach();
    expect(feed.available).toBe(false);
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: (url) => feed.pick(() => server.source(url)) };
    const editor = tab(env), home = tab(env);
    await flush();
    expect(editor.role).toBe("leader");
    expect(server.opened).toBe(0);
    relay.open();
    feed.emit("hello", JSON.stringify({ unread: 0 }));
    feed.emit("notification", JSON.stringify({ unread: 1, notification: null }));
    await flush();
    expect(home.events.at(-1)).toContain("notification");
    expect(server.opened).toBe(0);
    editor.stop(); home.stop(); relay.detach();
  });

  it("Live-Strom meldet sich nicht rechtzeitig: der führende Tab öffnet seine eigene Verbindung", async () => {
    const server = fakeServer();
    const feed = createRelayFeed();
    const relay = feed.attach();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: (url) => feed.pick(() => server.source(url), 20) };
    const editor = tab(env), home = tab(env);
    await tick(40);
    expect(server.connections).toBe(1);
    server.send("notification", { unread: 1, notification: null });
    await flush();
    expect(home.events.at(-1)).toContain("notification");
    editor.stop(); home.stop(); relay.detach();
  });

  it("Live-Strom endet endgültig (Datei geschlossen bzw. abgewiesen): Führung geht weiter, alle Tabs bekommen die Glocke", async () => {
    const server = fakeServer();
    const feed = createRelayFeed();
    const relay = feed.attach();
    relay.open();
    const env: SharedEventsEnv = { locks: fakeLocks(), channel: fakeBus(), source: (url) => feed.pick(() => server.source(url)) };
    const editor = tab(env), home = tab(env);
    await flush();
    expect(editor.role).toBe("leader");
    expect(server.opened).toBe(0);
    // Server weist den Live-Strom ab (readyState CLOSED) – der Editor-Tab bleibt offen
    relay.detach();
    await tick();
    expect([editor.role, home.role].sort()).toEqual(["follower", "leader"]);
    expect(server.connections).toBe(1);
    server.send("notification", { unread: 2, notification: null });
    await flush();
    for (const t of [editor, home]) expect(t.events.at(-1)).toContain("notification");
    editor.stop(); home.stop();
  });

  it("allein (ohne Web Locks): nach dem Ende des Live-Stroms eine eigene Verbindung", async () => {
    const server = fakeServer();
    const feed = createRelayFeed();
    const relay = feed.attach();
    relay.open();
    const env: SharedEventsEnv = { source: (url) => feed.pick(() => server.source(url)) };
    const editor = tab(env);
    await flush();
    expect(server.opened).toBe(0);
    relay.detach();
    await tick();
    expect(server.connections).toBe(1);
    expect(editor.role).toBe("alone");
    editor.stop();
  });
});
