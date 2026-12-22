import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { compileError, parseCodeReply, type CodingAgentRequest } from "../src/codeagent.ts";
import type { ChatMessage } from "../src/ai.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const SOURCE = `export default function Knopf() {\n  return <button>Los</button>;\n}\n`;
const NEW = `export default function Knopf() {\n  return <button style={{ background: "red" }}>Los</button>;\n}\n`;

describe("Chat der Code-Ebene: Antworten lesen", () => {
  it("trennt Antworttext, TSX und CSS", () => {
    const r = parseCodeReply(`<think>überlegen</think>Ich habe den Knopf rot gemacht.\n\n\`\`\`tsx\n${NEW}\`\`\`\n\n\`\`\`css\n.a { color: red; }\n\`\`\`\nFertig.`);
    expect(r.reply).toBe("Ich habe den Knopf rot gemacht.\n\nFertig.");
    expect(r.source).toBe(NEW);
    expect(r.css).toBe(".a { color: red; }\n");
    expect(parseCodeReply("Nur eine Frage: welche Farbe?")).toEqual({ reply: "Nur eine Frage: welche Farbe?" });
    expect(parseCodeReply("```\nexport default () => null\n```").source).toBe("export default () => null\n");
  });
  it("prüft, ob Code übersetzbar ist", () => {
    expect(compileError(SOURCE)).toBeUndefined();
    expect(compileError("export default function () { return <div>; }")).toBeTruthy();
    expect(compileError("const a = 1;")).toMatch(/Export/);
  });
});

describe("Chat der Code-Ebene über REST (Mock-KI, Mock-Coding-Agent)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  const agentCalls: { url: string; headers: Record<string, string>; body: CodingAgentRequest }[] = [];
  const chatCalls: ChatMessage[][] = [];

  beforeAll(async () => {
    t = await testApp({ codingAgent: { url: "https://agent.example.test/api", token: "test-token", name: "Beispiel-Coding-Agent", timeoutMs: 5000 } });
    ctx = await setup(t.app);
    const body = multipartBody("Code.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
    t.services.codeAgent.fetchImpl = (async (url: string, init: RequestInit) => {
      agentCalls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ reply: "Knopf ist jetzt rot.", source: NEW, commit: "abcdef1234567890" }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
  const chat = (input: Record<string, unknown>) => ctx.owner.post(`/api/files/${file}/code-chat`, input);

  it("ohne KI-Modell: Status nennt den Coding-Agenten, Chat ohne Repository abgeschaltet", async () => {
    t.services.ai.chat = undefined;
    const st = (await ctx.owner.get(`/api/files/${file}/code-chat`)).json();
    expect(st).toEqual({ enabled: true, local: { enabled: false, model: null }, agent: { enabled: true, name: "Beispiel-Coding-Agent" } });
    await q("set_code_layer", { nodeId: "MASTER-1", source: SOURCE });
    const r = await chat({ nodeId: "MASTER-1", prompt: "Mach ihn rot" });
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toMatch(/KI-Modell/);
    // keine Code-Ebene
    expect((await chat({ nodeId: "I-1", prompt: "x" })).statusCode).toBe(400);
  });

  it("lokal: Vorschlag aus dem Modell (wird nicht gespeichert)", async () => {
    t.services.ai.chat = async (messages) => {
      chatCalls.push(messages);
      return { content: `Rot ist gesetzt.\n\`\`\`tsx\n${NEW}\`\`\``, usage: { prompt: 10, completion: 5 } };
    };
    const r = await chat({ nodeId: "MASTER-1", prompt: "Mach ihn rot", history: [{ role: "user", content: "Hallo" }, { role: "assistant", content: "Hallo!" }] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ reply: "Rot ist gesetzt.", proposal: { source: NEW }, via: "local" });
    expect(r.json().notice).toBeUndefined();
    const sent = chatCalls.at(-1)!;
    expect(String(sent[1]!.content)).toContain(SOURCE.trim());
    expect(sent.at(-1)).toEqual({ role: "user", content: "Mach ihn rot" });
    expect(sent.some((m) => m.content === "Hallo!")).toBe(true);
    // nichts gespeichert
    expect((await q("get_code_layer", { nodeId: "MASTER-1" })).json().code.source).toBe(SOURCE);
  });

  it("lokal: nicht übersetzbarer Code wird einmal nachgebessert, sonst verworfen", async () => {
    let n = 0;
    t.services.ai.chat = async () => ({ content: ++n === 1 ? "```tsx\nexport default function () { return <div>; }\n```" : "Immer noch kaputt\n```tsx\nconst x = <;\n```" });
    const r = (await chat({ nodeId: "MASTER-1", prompt: "kaputt" })).json();
    expect(n).toBe(2);
    expect(r.proposal).toBeUndefined();
    expect(r.reply).toMatch(/nicht übersetzen/);
  });

  it("mit Repository: Auftrag an den Coding-Agenten (Bearer, Repo, aktueller Code)", async () => {
    await q("set_code_layer", { nodeId: "MASTER-1", repo: { url: "https://gitlab.example.test/team/app.git", branch: "feature/knopf", path: "src/Knopf.tsx" } });
    expect((await q("get_code_layer", { nodeId: "MASTER-1" })).json().code.repo).toEqual({ url: "https://gitlab.example.test/team/app.git", branch: "feature/knopf", path: "src/Knopf.tsx" });
    const r = (await chat({ nodeId: "MASTER-1", prompt: "Mach ihn rot" })).json();
    expect(r).toMatchObject({ via: "agent", by: "Beispiel-Coding-Agent", proposal: { source: NEW, commit: "abcdef1234567890" } });
    expect(r.reply).toContain("Commit abcdef123456");
    const call = agentCalls.at(-1)!;
    expect(call.url).toBe("https://agent.example.test/api/tasks");
    expect(call.headers["authorization"]).toBe("Bearer test-token");
    expect(call.body).toMatchObject({ instruction: "Mach ihn rot", repository: { url: "https://gitlab.example.test/team/app.git", branch: "feature/knopf", path: "src/Knopf.tsx" }, files: { source: SOURCE }, context: { tool: "moqli", nodeId: "MASTER-1" } });
    // Fehler des Agenten lesbar
    t.services.codeAgent.fetchImpl = (async () => new Response(JSON.stringify({ error: "Branch fehlt" }), { status: 404 })) as unknown as typeof fetch;
    const e = await chat({ nodeId: "MASTER-1", prompt: "x" });
    expect(e.statusCode).toBe(502);
    expect(e.json().error).toBe("Beispiel-Coding-Agent: 404 Branch fehlt");
    // aus dem Design neu erzeugen: Repository bleibt
    await q("set_code_layer", { nodeId: "MASTER-1", fromDesign: true });
    expect((await q("get_code_layer", { nodeId: "MASTER-1" })).json().code.repo.branch).toBe("feature/knopf");
  });

  it("KI in der Organisation abgeschaltet: Status aus, Aufträge 403 (auch mit Coding-Agent)", async () => {
    await t.services.db.query("insert into org_ai (org_id, disabled) values ($1, true) on conflict (org_id) do update set disabled = true", [ctx.orgId]);
    expect((await ctx.owner.get(`/api/files/${file}/code-chat`)).json()).toMatchObject({ enabled: false, disabled: true });
    const r = await chat({ nodeId: "MASTER-1", prompt: "x" });
    expect(r.statusCode).toBe(403);
    await t.services.db.query("update org_ai set disabled = false where org_id = $1", [ctx.orgId]);
  });
});
