import { afterEach, describe, expect, it } from "vitest";
import { buildChildIndex } from "@moqli/model";
import { agentMention, shortTitle } from "../src/agentrunner.ts";
import type { ChatMessage } from "../src/ai.ts";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

const apps: TestApp[] = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

describe("agentMention", () => {
  const agents = [{ name: "Prüfer" }, { name: "Prüfer Pro" }, { name: "Texte" }];
  it("findet @Name auch mitten im Text, längster Name zuerst", () => {
    expect(mentionName("@Prüfer schau mal", agents)).toEqual(["Prüfer", "schau mal"]);
    expect(mentionName("Kannst du @prüfer pro das prüfen?", agents)).toEqual(["Prüfer Pro", "Kannst du das prüfen?"]);
    expect(mentionName("(@Texte) kürzen", agents)?.[0]).toBe("Texte");
  });
  it("ignoriert halbe Wörter und E-Mail-Adressen", () => {
    expect(agentMention("@Texter bitte", agents)).toBeUndefined();
    expect(agentMention("mail an a@Texte.de", agents)).toBeUndefined();
    expect(agentMention("kein Agent", agents)).toBeUndefined();
  });
  const mentionName = (b: string, a: { name: string }[]) => { const m = agentMention(b, a); return m && [m.agent.name, m.rest]; };
});

describe("shortTitle", () => {
  it("kürzt die Zusammenfassung auf die Kernaussage", () => {
    expect(shortTitle("Neuer Login-Dialog (360 px breit) mit Titel, E-Mail- und Passwort-Feld sowie Anmelden-Button, alles in vertikalem Auto Layout.")).toBe("Neuer Login-Dialog mit Titel");
    expect(shortTitle("Ebenen umbenannt. Außerdem Abstände vereinheitlicht.")).toBe("Ebenen umbenannt");
    expect(shortTitle("Hinweis-Frame")).toBe("Hinweis-Frame");
    expect(shortTitle("Ein sehr langer Satz ohne Komma der einfach immer weiter und weiter geht bis zum Ende")).toBe("Ein sehr langer Satz ohne Komma der einfach immer weiter …");
    expect(shortTitle("")).toBe("");
  });
});

describe("automatisch ausgelöste Agenten", () => {
  async function start() {
    const t = await testApp(); apps.push(t);
    const ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Agenten" })).json().id as string;
    const doc = (await t.services.docs.load(file)).document;
    const page = buildChildIndex(doc).get(doc.rootId)!.find((n) => n.type === "page")!;
    const seen: ChatMessage[][] = [];
    const answer = (reply: string, ops: unknown[] = []) => {
      t.services.ai.chat = async (m) => { seen.push(m); return { content: JSON.stringify({ reply, summary: "Hinweis-Frame", ops }), usage: { prompt: 10, completion: 5 } }; };
    };
    const comments = async () => (await ctx.owner.get(`/api/files/${file}/comments`)).json() as { id: string; threadId: string | null; body: string; author: { name: string } | null; agent: { name: string } | null }[];
    return { t, ctx, file, page, seen, answer, comments };
  }

  it("antwortet auf @Name im Kommentar, legt Änderungen als Vorschlag ab und reagiert nicht auf sich selbst", async () => {
    const { t, ctx, file, page, seen, answer, comments } = await start();
    const agent = (await ctx.owner.post("/api/agents", { fileId: file, scope: "project", name: "Bauer", instructions: "Baue sauber.", triggers: ["comment.mention"] })).json();
    expect(agent).toMatchObject({ triggers: ["comment.mention"], autoPrompt: "" });
    answer("Ich lege einen Hinweis an.", [{ op: "create", type: "frame", parent: page.id, props: { name: "Hinweis", width: 200, height: 100 } }]);

    const c = (await ctx.owner.post(`/api/files/${file}/comments`, { body: "@Bauer bitte einen Hinweis-Rahmen", pageId: page.id, x: 10, y: 20 })).json();
    await t.services.agentRunner.idle();
    expect(seen).toHaveLength(1);
    expect(String(seen[0]!.at(-1)!.content)).toContain("Nachricht: bitte einen Hinweis-Rahmen");
    expect(String(seen[0]![0]!.content)).toContain("Baue sauber.");

    const list = await comments();
    const reply = list.find((x) => x.threadId === c.id)!;
    expect(reply).toMatchObject({ agent: { name: "Bauer" }, author: { name: "Olga Owner" } });
    expect(reply.body).toContain("Ich lege einen Hinweis an.");
    expect(reply.body).toContain("liegt unter „Vorschläge“ zur Prüfung bereit");
    const sets = (await ctx.owner.get(`/api/files/${file}/changesets`)).json() as { title: string; status: string }[];
    expect(sets).toMatchObject([{ title: "Bauer: Hinweis-Frame", status: "open" }]);

    // Folgefrage im Faden: Verlauf geht mit, die Antwort des Agenten löst nichts erneut aus
    answer("Erledigt, siehe oben.");
    await ctx.owner.post(`/api/files/${file}/comments`, { body: "Danke @Bauer, und jetzt?", threadId: c.id });
    await t.services.agentRunner.idle();
    expect(seen).toHaveLength(2);
    expect(seen[1]!.some((m) => m.role === "assistant" && String(m.content).includes("Ich lege einen Hinweis an."))).toBe(true);
    expect((await comments()).filter((x) => x.agent)).toHaveLength(2);

    const runs = (await ctx.owner.get(`/api/agents/${agent.id}/runs`)).json();
    expect(runs).toMatchObject([{ trigger: "comment.mention", status: "ok", fileName: "Agenten" }, { status: "ok" }]);
    // ohne Auslöser kein Lauf
    await ctx.owner.patch(`/api/agents/${agent.id}`, { triggers: [] });
    await ctx.owner.post(`/api/files/${file}/comments`, { body: "@Bauer hallo?", pageId: page.id, x: 0, y: 0 });
    await t.services.agentRunner.idle();
    expect(seen).toHaveLength(2);
  });

  it("Rechte: Kommentierende erreichen nur Agenten ohne Änderungsrecht, Fehler kommen als Antwort", async () => {
    const { t, ctx, file, page, seen, answer, comments } = await start();
    const guest = await member(t.app, ctx.owner, ctx.orgId, "gast@extern.example", "guest");
    await ctx.owner.put(`/api/files/${file}/grants`, { grants: [{ subjectType: "user", subjectId: guest.id, role: "commenter" }] });
    await ctx.owner.post("/api/agents", { fileId: file, scope: "project", name: "Prüfer", instructions: "Prüfe.", canEdit: false, triggers: ["comment.mention"] });
    await ctx.owner.post("/api/agents", { fileId: file, scope: "project", name: "Bauer", instructions: "Baue.", triggers: ["comment.mention"] });
    answer("Sieht gut aus.");

    await guest.client.post(`/api/files/${file}/comments`, { body: "@Prüfer passt das?", pageId: page.id, x: 0, y: 0 });
    await guest.client.post(`/api/files/${file}/comments`, { body: "@Bauer mach was", pageId: page.id, x: 50, y: 0 });
    await t.services.agentRunner.idle();
    expect(seen).toHaveLength(1);
    const agentReplies = (await comments()).filter((x) => x.agent).map((x) => [x.agent!.name, x.body]);
    expect(agentReplies).toContainEqual(["Prüfer", "Sieht gut aus."]);
    expect(agentReplies.find((r) => r[0] === "Bauer")?.[1]).toMatch(/^Das hat nicht geklappt:/);

    // KI aus: Antwort mit Fehlermeldung statt Schweigen
    t.services.ai.chat = undefined;
    await ctx.owner.post(`/api/files/${file}/comments`, { body: "@Prüfer und jetzt?", pageId: page.id, x: 0, y: 90 });
    await t.services.agentRunner.idle();
    expect((await comments()).filter((x) => x.agent).map((x) => x.body).at(-1)).toContain("KI ist nicht eingerichtet");
  });

  it("Freigabe angefordert: Agent mit Aufgabe läuft mit den Rechten der Person, die ihn angelegt hat", async () => {
    const { t, ctx, file, seen, answer, comments } = await start();
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
    await ctx.owner.post("/api/agents", { fileId: file, scope: "project", name: "Review-Helfer", instructions: "Hilf beim Review.", canEdit: false, triggers: ["review.requested"], autoPrompt: "Fasse zusammen, worauf Prüfende achten sollten." });
    // ohne Aufgabe kein automatischer Lauf
    await ctx.owner.post("/api/agents", { fileId: file, scope: "project", name: "Stumm", instructions: "", triggers: ["review.requested"] });
    // privat: nur bei eigenen Anfragen
    await anna.client.post("/api/agents", { fileId: file, scope: "private", name: "Annas Helfer", instructions: "", triggers: ["review.requested"], autoPrompt: "Notiere dir das." });
    answer("Achtet auf die Kontraste.");

    const r = await ctx.owner.post(`/api/files/${file}/reviews`, { title: "Startseite", description: "Bitte bis Freitag", reviewers: [anna.id] });
    expect(r.statusCode, r.body).toBe(201);
    await t.services.agentRunner.idle();
    expect(seen).toHaveLength(1);
    const prompt = String(seen[0]!.at(-1)!.content);
    expect(prompt).toContain("Fasse zusammen, worauf Prüfende achten sollten.");
    expect(prompt).toContain("Anlass: Freigabe angefordert: „Startseite“ – Bitte bis Freitag für die ganze Datei");
    const c = (await comments()).find((x) => x.agent)!;
    expect(c).toMatchObject({ agent: { name: "Review-Helfer" }, body: "Achtet auf die Kontraste.", threadId: null });
  });
});
