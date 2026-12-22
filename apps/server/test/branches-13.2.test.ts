/**
 * Branches (Welle 13.2): Prüfende wählen (nur mit Bearbeitungsrecht), E-Mail bei Review-Anfrage und Urteil,
 * Bilder vorher/nachher für den Vergleich.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

describe("Branches: Prüfende, Mail, Bildvergleich", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let main: string;
  let frame: string;
  let branch: string;
  const q = (name: string, input: Record<string, unknown>, c = ctx.owner) => c.post(`/api/q/${name}`, input);
  beforeAll(async () => {
    t = await testApp({ smtpUrl: "json:" });
    ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Hauptdatei" })).json() as { id: string; pages: { id: string }[] };
    main = file.id;
    const r = await q("propose_changes", { fileId: main, title: "Inhalt", apply: true, ops: [
      { op: "create", ref: "a", type: "frame", parent: file.pages[0]!.id, props: { name: "Start", width: 200, height: 100, fill: "#FF0000" } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    frame = r.json().refs.a;
    const b = await q("create_branch", { fileId: main, title: "Breiter" });
    expect(b.statusCode, b.body).toBe(200);
    branch = b.json().branch.id;
    const e = await q("propose_changes", { fileId: branch, title: "Breiter", apply: true, ops: [{ op: "update", id: frame, props: { width: 400 } }] });
    expect(e.statusCode, e.body).toBe(200);
  }, 60_000);
  afterAll(() => t.close());

  it("bietet nur Mitglieder mit Bearbeitungsrecht als Prüfende an und mailt ihnen", async () => {
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
    const gast = await member(t.app, ctx.owner, ctx.orgId, "gast@example.org", "guest");
    await ctx.owner.put(`/api/projects/${ctx.projectId}/grants`, { grants: [{ subjectType: "user", subjectId: gast.id, role: "viewer" }] });
    const cand = (await q("list_branch_reviewers", { branchId: branch })).json().reviewers as { id: string; name: string }[];
    expect(cand.map((c) => c.id)).toContain(anna.id);
    expect(cand.map((c) => c.id)).not.toContain(gast.id);
    expect(cand.map((c) => c.id)).not.toContain(ctx.ownerId);

    expect((await q("request_branch_review", { branchId: branch, reviewers: [gast.id] })).statusCode).toBe(400);
    const r = await q("request_branch_review", { branchId: branch, note: "Bitte bis Freitag", reviewers: [anna.id] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ requested: [anna.id], mailed: true });
    expect(r.json().branch).toMatchObject({ status: "review", reviewers: [{ id: anna.id, verdict: null }] });
    await t.services.mailer.idle();
    const mail = t.services.mailer.sent.find((m) => m.to === "anna@example.org");
    expect(mail?.subject).toBe("Review angefragt: Breiter");
    expect(mail?.text).toContain("Bitte bis Freitag");
    expect(mail?.text).toContain(`/file/${branch}?panel=branches`);
    // Glocke in Moqli (auch ohne E-Mail)
    const bell = (await anna.client.get("/api/me/notifications")).json();
    const items = (Array.isArray(bell) ? bell : bell.items) as { kind: string; title: string; link: string }[];
    expect(items.find((n) => n.link === `/file/${branch}?panel=branches`)).toMatchObject({ kind: "review", title: "Olga Owner bittet um ein Review: Breiter" });
    // erneut anfragen: schon angefragte Personen nicht doppelt
    expect((await q("request_branch_review", { branchId: branch, reviewers: [anna.id] })).json().requested).toEqual([]);

    // Urteil: die Person, die den Branch angelegt hat, bekommt eine Mail; Annas Eintrag zeigt das Urteil
    const v = await q("review_branch", { branchId: branch, verdict: "approve", comment: "Sieht gut aus" }, anna.client);
    expect(v.json().branch.reviewers).toEqual([expect.objectContaining({ id: anna.id, verdict: "approve" })]);
    await t.services.mailer.idle();
    const back = t.services.mailer.sent.find((m) => m.to === "owner@example.org");
    expect(back?.subject).toBe("Freigegeben: Breiter");
    expect(back?.text).toContain("Sieht gut aus");
  });

  it("rendert die Ebene vorher (Abzweigung, Hauptdatei) und nachher (Branch)", async () => {
    const size = async (side: string) => {
      const res = await ctx.owner.get(`/api/files/${branch}/branch/render.png?side=${side}&node=${encodeURIComponent(frame)}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers["content-type"]).toBe("image/png");
      return res.rawPayload.readUInt32BE(16);
    };
    expect(await size("base")).toBe(200);
    expect(await size("main")).toBe(200);
    expect(await size("branch")).toBe(400);
    expect((await ctx.owner.get(`/api/files/${branch}/branch/render.png?side=bad&node=${frame}`)).statusCode).toBe(400);
    expect((await ctx.owner.get(`/api/files/${main}/branch/render.png?side=base&node=${frame}`)).statusCode).toBe(404);
    const fremd = await member(t.app, ctx.owner, ctx.orgId, "fremd@example.org", "guest");
    expect([403, 404]).toContain((await fremd.client.get(`/api/files/${branch}/branch/render.png?side=branch&node=${frame}`)).statusCode);
  });
});
