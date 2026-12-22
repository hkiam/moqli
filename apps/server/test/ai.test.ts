import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildChildIndex, type Node } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { closeCut, componentCatalog, germanQuotes, tidyOps, cutByQuote, openAiChat, outlineOf, parseJson, partialReply, repairQuotes, type ChatMessage, type ChatOptions } from "../src/ai.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("KI-Anbieter (OpenAI-kompatibel)", () => {
  const fake = (status = 200, body: unknown = { choices: [{ message: { content: "{\"ok\":true}" } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
    return { f, calls };
  };

  it("OpenAI: Bearer-Schlüssel, JSON-Antwort, Verbrauch", async () => {
    const { f, calls } = fake();
    const chat = openAiChat({ baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "m1", timeoutMs: 5000 }, f);
    const r = await chat([{ role: "user", content: "hallo" }]);
    expect(r).toEqual({ content: "{\"ok\":true}", usage: { prompt: 12, completion: 3 } });
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h["authorization"]).toBe("Bearer sk-test");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ model: "m1", response_format: { type: "json_object" } });
  });

  it("Azure: api-key-Kopfzeile; lokale Modelle ohne Schlüssel; Fehler des Anbieters lesbar", async () => {
    const a = fake();
    await openAiChat({ baseUrl: "https://x.openai.azure.com/openai/v1", apiKey: "k", model: "dep", timeoutMs: 5000 }, a.f)([]);
    expect((a.calls[0]!.init.headers as Record<string, string>)["api-key"]).toBe("k");
    const o = fake();
    await openAiChat({ baseUrl: "http://localhost:11434/v1", apiKey: undefined, model: "llama", timeoutMs: 5000 }, o.f)([]);
    expect(Object.keys(o.calls[0]!.init.headers as object)).toEqual(["content-type"]);
    const e = fake(429, { error: { message: "Rate limit" } });
    await expect(openAiChat({ baseUrl: "http://localhost:1/v1", apiKey: undefined, model: "m", timeoutMs: 5000 }, e.f)([])).rejects.toThrow("KI-Anbieter: 429 Rate limit");
  });

  it("Streaming: Stücke aus Server-Sent Events, Verbrauch aus dem letzten Stück; ohne Stream am Stück", async () => {
    const sse = ['data: {"choices":[{"delta":{"content":"{\\"reply\\": \\"Hal"}}]}', 'data: {"choices":[{"delta":{"content":"lo\\"}"}}]}', 'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}', "data: [DONE]", ""].join("\n\n");
    let sent: Record<string, unknown> = {};
    const f = (async (_url: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response(sse, { headers: { "content-type": "text/event-stream" } }); }) as unknown as typeof fetch;
    const chunks: string[] = [];
    const r = await openAiChat({ baseUrl: "http://localhost:1/v1", apiKey: undefined, model: "m", timeoutMs: 5000 }, f)([], { onDelta: (c) => chunks.push(c) });
    expect(sent).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(chunks).toEqual(['{"reply": "Hal', 'lo"}']);
    expect(r).toEqual({ content: '{"reply": "Hallo"}', usage: { prompt: 5, completion: 2 } });
    // Anbieter ohne Streaming: JSON-Antwort, einmal als Ganzes
    const g = (async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const got: string[] = [];
    await openAiChat({ baseUrl: "http://localhost:1/v1", apiKey: undefined, model: "m", timeoutMs: 5000 }, g)([], { onDelta: (c) => got.push(c) });
    expect(got).toEqual(["{}"]);
  });

  it("liest den Antworttext aus unvollständigem JSON", () => {
    expect(partialReply("")).toBe("");
    expect(partialReply('{"rep')).toBe("");
    expect(partialReply('{"reply": "Ich baue')).toBe("Ich baue");
    expect(partialReply('{"reply": "Zeile 1\\nZeile \\"2\\" \\u00e4', )).toBe('Zeile 1\nZeile "2" ä');
    expect(partialReply('{"reply": "fertig", "ops": [{"op":"x"}]}')).toBe("fertig");
    expect(partialReply('{"reply": "halb\\')).toBe("halb");
    expect(partialReply('{"reply": "x\\u00')).toBe("x");
    expect(partialReply("<think>hmm {\"reply\": \"nein\"}</think>{\"reply\": \"ja\"}")).toBe("ja");
    expect(partialReply("<think>noch am Denken")).toBe("");
    expect(partialReply("Gern, wie breit?")).toBe("Gern, wie breit?");
    expect(partialReply('```json\n{"ops": []')).toBe("");
  });

  it("liest JSON auch aus Antworten lokaler Modelle (Denkblock, Codezaun, Text drumherum)", () => {
    expect(parseJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseJson('<think>Erst überlegen {nicht das}</think>\n{"a":2}')).toEqual({ a: 2 });
    expect(parseJson('Hier ist das Ergebnis:\n```json\n{"a":3}\n```')).toEqual({ a: 3 });
    expect(parseJson('Klar! {"a":{"b":4}} Viel Erfolg.')).toEqual({ a: { b: 4 } });
    expect(() => parseJson("keine Ahnung")).toThrow("kein gültiges JSON");
  });

  it("repariert gerade Anführungszeichen im Text („so\") und liest den Antworttext trotzdem weiter", () => {
    const raw = '{"reply": "Ich baue „Passwort vergessen" neu.", "ops": [{"op": "create", "props": {"text": "Ein "Test""}}]}';
    expect(parseJson(raw)).toEqual({ reply: "Ich baue „Passwort vergessen\" neu.", ops: [{ op: "create", props: { text: 'Ein "Test"' } }] });
    expect(repairQuotes('{"a": "x\ny"}')).toBe('{"a": "x\\ny"}');
    expect(partialReply('{"reply": "Ich baue „Passwort vergessen" neu')).toBe("Ich baue „Passwort vergessen\" neu");
    expect(partialReply('{"reply": "Ich baue „Passwort vergessen"')).toBe("Ich baue „Passwort vergessen");
    expect(cutByQuote("Ich baue den Bildschirm „Passwort vergessen")).toBe(true);
    expect(cutByQuote("Ich baue den Bildschirm „Passwort vergessen“.")).toBe(false);
    expect(cutByQuote("Fertig.")).toBe(false);
    expect(closeCut('Ich baue dir den Bildschirm „Passwort vergessen" \t')).toBe("Ich baue dir den Bildschirm „Passwort vergessen“.");
    expect(closeCut("Ich frage „Wirklich?")).toBe("Ich frage „Wirklich?“");
    expect(germanQuotes('Ich lege „Passwort vergessen" und „Login“ an.')).toBe("Ich lege „Passwort vergessen“ und „Login“ an.");
    expect(tidyOps({ ops: [{ op: "create", type: "frame", parent: "p", props: { width: 0, height: "40px", name: "A", autoLayout: { direction: "column", primaryAlign: "flex-start", counterAlign: "stretch", spacing: "8" } } }, { op: "delete", id: "x" }] }))
      .toEqual({ ops: [{ op: "create", type: "frame", parent: "p", props: { height: 40, name: "A", autoLayout: { direction: "vertical", primaryAlign: "start", spacing: 8 } } }, { op: "delete", id: "x" }] });
    expect(tidyOps({ ops: [{ op: "create", type: "text", parent: "p", props: { fontWeight: "Semi Bold", autoResize: "auto", textAlign: "start" } }, { op: "update", id: "t", props: { fontWeight: "600", autoResize: "weird" } }] }))
      .toEqual({ ops: [{ op: "create", type: "text", parent: "p", props: { fontWeight: 600, autoResize: "width-and-height", textAlign: "left" } }, { op: "update", id: "t", props: { fontWeight: 600 } }] });
  });

  it("Streaming: bricht ab, wenn das Modell in Leerraum festhängt", async () => {
    let cancelled = false;
    const f = (async () => {
      const enc = new TextEncoder();
      let n = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          const d = n++ === 0 ? '{"reply": "Ich baue „Login"' : n % 7 ? " \t\n" : '"';
          c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: d } }] })}\n\n`));
        },
        cancel() { cancelled = true; },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const r = await openAiChat({ baseUrl: "http://localhost:1/v1", apiKey: undefined, model: "m", timeoutMs: 5000 }, f)([], { onDelta: () => {} });
    expect(r.content).toBe('{"reply": "Ich baue „Login');
    expect(cancelled).toBe(true);
  });

  it("Streaming: erkennt auch maskierten Leerraum in einem String", async () => {
    const f = (async () => {
      const enc = new TextEncoder();
      let n = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(c) { c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: n++ === 0 ? '{"ops": [{"text": "Hallo' : "\\t\\n " } }] })}\n\n`)); },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await openAiChat({ baseUrl: "http://localhost:1/v1", apiKey: undefined, model: "m", timeoutMs: 5000 }, f)([], { onDelta: () => {} });
    expect(r.content).toBe('{"ops": [{"text": "Hallo');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("Streaming: Zeitlimit gilt für Pausen, nicht für die ganze Antwort; verständliche Meldung bei Stillstand", async () => {
    // Anbieter, der alle 30 ms ein Stück schickt und bei Abbruch den Strom beendet
    const slow = (pieces: number, stallAfter = Infinity) => (async (_u: string, init: RequestInit) => {
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          let n = 0;
          const t = setInterval(() => {
            if (n >= stallAfter) return;
            if (n === pieces) { c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); clearInterval(t); return; }
            c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "x" } }] })}\n\n`)); n++;
          }, 30);
          init.signal?.addEventListener("abort", () => { clearInterval(t); c.error(init.signal!.reason); });
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const cfg = { baseUrl: "http://localhost:1/v1", apiKey: undefined, model: "m", timeoutMs: 150 };
    // 12 Stücke à 30 ms = 360 ms > 150 ms, aber nie 150 ms Pause
    expect((await openAiChat(cfg, slow(12))([], { onDelta: () => {} })).content).toBe("x".repeat(12));
    const err = await openAiChat(cfg, slow(12, 3))([], { onDelta: () => {} }).catch((e: Error & { statusCode?: number }) => e);
    expect((err as { statusCode?: number }).statusCode).toBe(504);
    expect((err as Error).message).toContain("keine Antwort innerhalb von 0 s");
  });
});

const figs = realFigFiles();

describe.skipIf(figs.length === 0)("KI im Editor", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let frame: Node;
  let texts: Node[];
  let child: Node;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(figs[0]!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    fileId = r.json()[0].id as string;
    const doc = (await t.services.docs.load(fileId)).document;
    const children = buildChildIndex(doc);
    // Frame mit direkten Textkindern (beliebige Tiefe, keine Komponente)
    frame = Object.values(doc.nodes).find((n) => n.type === "frame" && (children.get(n.id) ?? []).some((k) => k.type === "text" && k.text?.characters.trim()))!;
    texts = (children.get(frame.id) ?? []).filter((k) => k.type === "text" && k.text?.characters.trim());
    child = (children.get(frame.id) ?? []).find((k) => k.type !== "text") ?? texts[0]!;
  }, 60_000);
  afterAll(async () => { await t.close(); });

  const reply = (...contents: unknown[]) => {
    const seen: ChatMessage[][] = [];
    t.services.ai.chat = async (m) => { seen.push(m); const c = contents[Math.min(seen.length - 1, contents.length - 1)]; return { content: typeof c === "string" ? c : JSON.stringify(c), usage: { prompt: 100, completion: 20 } }; };
    return seen;
  };

  it("ohne Modell: Status aus und 503", async () => {
    t.services.ai.chat = undefined;
    expect((await ctx.owner.get("/api/ai")).json()).toEqual({ enabled: false, model: null, disabled: false });
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frame.id] });
    expect(r.statusCode).toBe(503);
  });

  it("Barrierefreiheit: Regelvorschläge, KI-Verfeinerung und Abnahmebericht", async () => {
    const rules = await ctx.owner.post(`/api/files/${fileId}/a11y/suggest`, { nodeId: frame.id });
    expect(rules.statusCode, rules.body).toBe(200);
    expect(rules.json().model).toBeNull();
    const seen = reply({ suggestions: { [child.id]: { role: "img", label: "Logo der Firma", reason: "Bild" }, [texts[0]!.id]: { role: "heading", level: 9, reason: "x" }, "999:999": { label: "Fremd" } } });
    const ai = await ctx.owner.post(`/api/files/${fileId}/a11y/suggest`, { nodeId: frame.id, ai: true });
    expect(ai.statusCode, ai.body).toBe(200);
    const by = Object.fromEntries((ai.json().suggestions as { address: string; annotation: unknown; source: string }[]).map((x) => [x.address, x]));
    expect(by[child.id]).toMatchObject({ annotation: { role: "img", label: "Logo der Firma" }, source: "ai" });
    expect(by[texts[0]!.id]?.annotation).toEqual({ role: "heading" });
    expect(by["999:999"]).toBeUndefined();
    expect(seen[0]![1]!.content).toContain(frame.name);
    expect((await ctx.owner.post(`/api/files/${fileId}/a11y/suggest`, { nodeId: "999:999" })).statusCode).toBe(404);

    const html = await ctx.owner.get(`/api/files/${fileId}/a11y-report`);
    expect(html.statusCode).toBe(200);
    expect(html.headers["content-type"]).toMatch(/text\/html/);
    expect(html.body).toContain("EN 301 549");
    const json = (await ctx.owner.get(`/api/files/${fileId}/a11y-report?format=json`)).json();
    expect(json.summary.frames).toBeGreaterThan(0);
    expect(json.summary.criteria.find((c: { sc: string }) => c.sc === "2.4.7").status).toBe("manual");
  });

  it("Ebenen benennen: nur bekannte IDs, Texte bleiben", async () => {
    const seen = reply({ names: { [frame.id]: "Screen / Start", [texts[0]!.id]: "Soll ignoriert werden", "999:999": "Fremd" }, summary: "Benannt." });
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frame.id] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ ops: [{ op: "update", id: frame.id, props: { name: "Screen / Start" } }], summary: "Benannt.", usage: { prompt: 100, completion: 20 } });
    // Kontext enthält die Auswahl mit Texten
    expect(seen[0]![1]!.content).toContain(frame.id);
    expect(seen[0]![1]!.content).toContain(JSON.stringify(texts[0]!.text!.characters).slice(1, 20));
  });

  it("Übersetzen: Texte als Befehle; ohne Sprache 400", async () => {
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "translate", targets: [frame.id] })).statusCode).toBe(400);
    const seen = reply({ texts: { [texts[0]!.id]: "Hello world" } });
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "translate", targets: [frame.id], language: "Englisch" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().ops).toEqual([{ op: "update", id: texts[0]!.id, props: { text: "Hello world" } }]);
    expect(seen[0]![0]!.content).toContain("nach Englisch");
  });

  it("freie Anweisung: Befehle werden geprüft, bei Fehlern einmal nachgefragt", async () => {
    const seen = reply(
      { ops: [{ op: "update", id: "gibt-es-nicht", props: { opacity: 0.5 } }], summary: "x" },
      { ops: [{ op: "update", id: child.id, props: { opacity: 0.5 } }], summary: "Halb durchsichtig." },
    );
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "prompt", targets: [frame.id], prompt: "Mach das erste Element halb durchsichtig" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ ops: [{ op: "update", id: child.id, props: { opacity: 0.5 } }], summary: "Halb durchsichtig.", usage: { prompt: 200, completion: 40 } });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.at(-1)!.content).toContain("lässt sich nicht anwenden");
    // zweimal falsch → 422
    reply({ ops: [{ op: "delete", id: "nope" }] });
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "prompt", targets: [frame.id], prompt: "x" })).statusCode).toBe(422);
    // kein JSON → 502
    reply("Das kann ich nicht.");
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "prompt", targets: [frame.id], prompt: "x" })).statusCode).toBe(502);
  });

  it("nur mit Bearbeitungsrecht; Instanz-Inhalte sind keine Ziele", async () => {
    reply({ names: {} });
    const gast = await member(t.app, ctx.owner, ctx.orgId, "lesen@example.org", "guest");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: gast.id, role: "developer" }] });
    expect((await gast.client.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frame.id] })).statusCode).toBe(403);
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [`${frame.id};1:2`] })).statusCode).toBe(400);
  });

  it("Chat: ohne Auswahl, mit Verlauf und Seitenkontext; Text ohne JSON ist eine Antwort; Befehle geprüft", async () => {
    const doc = (await t.services.docs.load(fileId)).document;
    const page = buildChildIndex(doc).get(doc.rootId)!.find((n) => n.type === "page")!;
    // Frage ohne Änderungen, ohne Auswahl
    let seen = reply({ reply: "Die Seite hat einen Startbildschirm.", ops: [] });
    let r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [], pageId: page.id, prompt: "Was ist auf der Seite?", history: [{ role: "user", content: "Hallo" }, { role: "assistant", content: "Hallo! Wobei helfe ich?" }] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ ops: [], reply: "Die Seite hat einen Startbildschirm." });
    expect(seen[0]!.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(seen[0]![3]!.content).toContain(`aktuelle Seite "${page.name}"`);
    expect(seen[0]![3]!.content).toContain("Auswahl: nichts ausgewählt.");
    expect(seen[0]![0]!.content).toContain(`parent = "${page.id}"`);
    // reiner Text statt JSON
    reply("Gern, sag mir, wie breit der Dialog sein soll.");
    r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [], prompt: "Bau einen Login" });
    expect(r.json()).toMatchObject({ ops: [], reply: "Gern, sag mir, wie breit der Dialog sein soll." });
    // Befehle auf der Seite, erster Versuch falsch → Nachfrage
    seen = reply(
      { reply: "x", ops: [{ op: "update", id: "gibt-es-nicht", props: { opacity: 0.5 } }] },
      { reply: "Login angelegt.", ops: [{ op: "create", ref: "f", type: "frame", parent: page.id, props: { name: "Login", width: 400, height: 500 } }, { op: "create", type: "text", parent: "$f", props: { text: "Anmelden" } }], summary: "Login-Frame" },
    );
    r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [frame.id], pageId: page.id, prompt: "Bau einen Login-Dialog" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ reply: "Login angelegt.", summary: "Login-Frame", ops: [{ op: "create", type: "frame" }, { op: "create", type: "text" }] });
    expect(seen).toHaveLength(2);
    expect(seen[0]!.at(-1)!.content).toContain(frame.id);
    // andere Aufgaben brauchen weiterhin eine Auswahl, der Chat eine Nachricht
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [] })).statusCode).toBe(400);
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [] })).statusCode).toBe(400);
  });

  it("Chat als Strom: Antworttext live, Bilder als Teile der Nachricht, Abschluss mit Ergebnis", async () => {
    const seen: { m: ChatMessage[]; o: ChatOptions | undefined }[] = [];
    t.services.ai.chat = async (m, o) => {
      seen.push({ m, o });
      const full = JSON.stringify({ reply: "Ich sehe einen Login – fertig.", ops: [] });
      for (let i = 0; i < full.length; i += 7) o?.onDelta?.(full.slice(i, i + 7));
      return { content: full, usage: { prompt: 10, completion: 5 } };
    };
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const r = await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], prompt: "Bau das nach", images: [png] });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("application/x-ndjson");
    const events = r.body.trim().split("\n").map((l) => JSON.parse(l) as { type: string; text?: string; result?: { reply: string } });
    expect(events.filter((e) => e.type === "delta").map((e) => e.text).join("")).toBe("Ich sehe einen Login – fertig.");
    expect(events.at(-1)).toMatchObject({ type: "done", result: { reply: "Ich sehe einen Login – fertig.", ops: [] } });
    const user = seen[0]!.m.at(-1)!.content;
    expect(Array.isArray(user)).toBe(true);
    expect((user as { type: string }[]).map((x) => x.type)).toEqual(["text", "image_url"]);
    expect(JSON.stringify(user)).toContain(png);
    // Fehler kommen als Ereignis; Bilder nur im Chat; keine Bilder außer data:-URLs
    reply("kein json { kaputt");
    t.services.ai.chat = async () => { throw Object.assign(new Error("KI-Anbieter: 400 model does not support images"), { statusCode: 502 }); };
    const bad = await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], prompt: "x", images: [png] });
    expect(JSON.parse(bad.body.trim())).toEqual({ type: "error", status: 502, message: "KI-Anbieter: 400 model does not support images" });
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "rename", targets: [frame.id], images: [png] })).statusCode).toBe(400);
    expect((await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], prompt: "x", images: ["https://example.org/a.png"] })).statusCode).toBe(400);
  });

  it("Chat: Hänger ohne Fortschritt wird abgebrochen und neu angefordert", async () => {
    const calls: (boolean | undefined)[] = [];
    t.services.ai.chat = async (_m, o) => {
      calls.push(o?.plain);
      if (calls.length === 1) {
        o?.onDelta?.('{"reply": "Ich baue das.", "ops": [{"op": "delete", "id": "x"}, {"text": "');
        // danach nur noch Füllzeichen, bis abgebrochen wird
        for (let i = 0; i < 100 && !o?.signal?.aborted; i++) o?.onDelta?.("~".repeat(500));
        if (o?.signal?.aborted) throw new DOMException("aborted", "AbortError");
        throw new Error("nicht abgebrochen");
      }
      return { content: JSON.stringify({ reply: "Danke, korrigiert.", ops: [] }) };
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], prompt: "Bau was" });
    const events = r.body.trim().split("\n").map((l) => JSON.parse(l) as { type: string; text?: string });
    expect(events.at(-1)).toMatchObject({ type: "done", result: { reply: "Ich baue das." } });
    expect(events.some((e) => e.type === "status" && e.text === "Befehle werden korrigiert …")).toBe(true);
    expect(calls).toEqual([undefined, true]);
    expect(String(warn.mock.calls[0]?.[0])).toContain("kein Fortschritt");
    warn.mockRestore();
  });

  it("Chat mit Agent: Anweisungen im Systemtext, ohne Recht zum Ändern keine Befehle", async () => {
    const doc = (await t.services.docs.load(fileId)).document;
    const page = buildChildIndex(doc).get(doc.rootId)!.find((n) => n.type === "page")!;
    const agent = (await ctx.owner.post("/api/agents", { fileId, scope: "private", name: "Prüfer", instructions: "Sprich wie ein Pirat.", canEdit: false })).json();
    const seen: ChatMessage[][] = [];
    t.services.ai.chat = async (m) => {
      seen.push(m);
      return { content: JSON.stringify({ reply: "Arr, sieht gut aus.", ops: [{ op: "create", type: "frame", parent: page.id, props: { name: "X" } }] }) };
    };
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [], pageId: page.id, prompt: "Wie wirkt die Seite?", agentId: agent.id });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ reply: "Arr, sieht gut aus.", ops: [] });
    expect(String(seen[0]![0]!.content)).toContain("Sprich wie ein Pirat.");
    expect(String(seen[0]![0]!.content)).toContain("lass ops immer leer");
    // unbekannter Agent
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "chat", targets: [], prompt: "x", agentId: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(404);
    await ctx.owner.del(`/api/agents/${agent.id}`);
  });

  it("Chat: abgeschnittener Text mit Befehlen wird abgeschlossen", async () => {
    const doc = (await t.services.docs.load(fileId)).document;
    const page = buildChildIndex(doc).get(doc.rootId)!.find((n) => n.type === "page")!;
    t.services.ai.chat = async (_m, o) => {
      const content = '{"reply": "Ich baue dir den Bildschirm „Passwort vergessen"   , "ops": [{"op": "create", "type": "frame", "parent": "' + page.id + '", "props": {"name": "PW"}}], "summary": "Neuer Bildschirm „Passwort vergessen"}';
      o?.onDelta?.(content);
      return { content };
    };
    const r = await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], pageId: page.id, prompt: "Bau das" });
    const events = r.body.trim().split("\n").map((l) => JSON.parse(l) as { type: string; text?: string });
    expect(events.at(-1)).toMatchObject({ type: "done", result: { reply: "Ich baue dir den Bildschirm „Passwort vergessen“.", summary: "Neuer Bildschirm „Passwort vergessen“." } });
    expect(events.filter((e) => e.type === "delta").map((e) => e.text).join("")).not.toMatch(/\s$/);
  });

  it("Chat: Hänger mit Füllzeichen im Antworttext wird erkannt", async () => {
    let n = 0;
    t.services.ai.chat = async (_m, o) => {
      if (n++ === 0) {
        o?.onDelta?.('{"reply": "Ich baue „Login');
        for (let i = 0; i < 3000 && !o?.signal?.aborted; i++) o?.onDelta?.('\\t\\t\\" ');
        if (o?.signal?.aborted) throw new DOMException("aborted", "AbortError");
        throw new Error("nicht abgebrochen");
      }
      return { content: JSON.stringify({ reply: "Fertig.", ops: [] }) };
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], prompt: "Bau was" });
    warn.mockRestore();
    const events = r.body.trim().split("\n").map((l) => JSON.parse(l) as { type: string });
    // die live gezeigte erste Antwort bleibt, abgeschlossen statt abgehackt
    expect(events.at(-1), r.body.slice(-300)).toMatchObject({ type: "done", result: { reply: "Ich baue „Login“." } });
    expect(n).toBe(2);
  });

  it("Chat: am Anführungszeichen abgeschnittene Antwort wird ohne JSON-Zwang neu angefordert", async () => {
    const plain: (boolean | undefined)[] = [];
    const doc = (await t.services.docs.load(fileId)).document;
    const page = buildChildIndex(doc).get(doc.rootId)!.find((n) => n.type === "page")!;
    t.services.ai.chat = async (_m, o) => {
      plain.push(o?.plain);
      const content = plain.length === 1 ? '{"reply": "Ich baue „Login"}' : 'Gern: {"reply": "Ich baue „Login“.", "ops": [{"op": "create", "type": "frame", "parent": "' + page.id + '", "props": {"name": "Login "neu""}}]}';
      o?.onDelta?.(content);
      return { content };
    };
    const r = await ctx.owner.post(`/api/files/${fileId}/ai/stream`, { task: "chat", targets: [], pageId: page.id, prompt: "Bau einen Login" });
    const events = r.body.trim().split("\n").map((l) => JSON.parse(l) as { type: string; text?: string });
    expect(events.at(-1)).toMatchObject({ type: "done", result: { reply: "Ich baue „Login“.", ops: [{ op: "create", props: { name: 'Login "neu"' } }] } });
    expect(plain).toEqual([undefined, true]);
  });

  it("UI aus Prompt mit den Komponenten der Datei", async () => {
    const doc = (await t.services.docs.load(fileId)).document;
    const children = buildChildIndex(doc);
    const set = Object.values(doc.nodes).find((n) => n.type === "component-set" && !n.name.startsWith("_") && !n.name.startsWith(".") && (children.get(n.id) ?? []).some((c) => c.type === "component"));
    if (!set) return;
    expect(componentCatalog(doc, children).some((c) => c.id === set.id)).toBe(true);
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "generate", targets: [frame.id] })).statusCode).toBe(400);
    const seen = reply({ ops: [
      { op: "create", ref: "box", type: "frame", parent: frame.id, props: { name: "Formular", autoLayout: { direction: "vertical", spacing: 12 } } },
      { op: "instance", ref: "b", component: set.name, parent: "$box" },
    ], summary: "Formular gebaut." });
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "generate", targets: [frame.id], prompt: "Login-Formular" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().ops[1]).toMatchObject({ op: "instance", component: set.name });
    expect(seen[0]![1]!.content).toContain("Komponenten-Katalog");
    expect(seen[0]![1]!.content).toContain(JSON.stringify(set.name));
    expect(seen[0]![0]!.content).toContain("op:\"instance\"");
  });

  it("Varianten erzeugen: Kopien werden im Set angeordnet", async () => {
    const doc = (await t.services.docs.load(fileId)).document;
    const children = buildChildIndex(doc);
    const set = Object.values(doc.nodes).find((n) => n.type === "component-set" && !n.autoLayout && (children.get(n.id) ?? []).some((c) => c.type === "component" && (children.get(c.id) ?? []).length));
    if (!set) return;
    const src = (children.get(set.id) ?? []).find((c) => c.type === "component" && (children.get(c.id) ?? []).length)!;
    const kid = (children.get(src.id) ?? [])[0]!;
    expect((await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "variants", targets: [frame.id], prompt: "x" })).statusCode).toBe(400);
    const seen = reply({ ops: [
      { op: "clone", ref: "h", id: src.id, parent: set.id, props: { name: "State=Hover" } },
      { op: "update", id: `$h/${kid.id}`, props: { opacity: 0.6 } },
    ] });
    const r = await ctx.owner.post(`/api/files/${fileId}/ai`, { task: "variants", targets: [set.id], prompt: "Hover-Zustand" });
    expect(r.statusCode, r.body).toBe(200);
    const ops = r.json().ops;
    const right = Math.max(...(children.get(set.id) ?? []).map((c) => c.transform[4] + c.size.x));
    expect(ops[0]).toMatchObject({ op: "clone", id: src.id, props: { name: "State=Hover", x: right + 20, y: src.transform[5] } });
    expect(ops.at(-1)).toMatchObject({ op: "update", id: set.id, props: { width: right + 20 + src.size.x + 20 } });
    expect(seen[0]![1]!.content).toContain("vorhandene Varianten");
  });

  it("Kontext: kompakter Baum mit Grenze", async () => {
    const doc = (await t.services.docs.load(fileId)).document;
    const o = outlineOf(doc, buildChildIndex(doc), [frame.id], 1);
    expect(o.nodes.size).toBe(1);
    expect(o.truncated).toBe(true);
    expect(o.tree[0]).toMatchObject({ id: frame.id, type: "frame", w: frame.size.x });
  });
});
