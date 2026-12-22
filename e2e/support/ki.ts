/**
 * Test-KI für die E2E-Tests der KI-Funktionen: ein kleiner OpenAI-kompatibler Dienst (POST …/chat/completions),
 * der ohne echtes Modell deterministisch antwortet. Er erkennt die Aufgabe am Systemtext des Moqli-Servers
 * (siehe apps/server/src/ai.ts, messagesFor/CHAT_SYSTEM) und baut eine passende JSON-Antwort:
 *
 *   rename     → {"names": {id: "<Typ> <n>"}}          (Frames „Bereich n“, sonst „Element n“)
 *   rewrite    → {"texts": {id: erste zwei Wörter}}     (kürzer)
 *   translate  → {"texts": {id: Englisch aus WOERTERBUCH bzw. „EN: …“}}
 *   prompt     → {"ops": [update fill #e00000 je Ebene der Auswahl]}
 *   generate   → {"ops": [Instanz der ersten Katalog-Komponente in den Ziel-Frame]}
 *   chat       → {"reply": "Test-KI: …", "ops": [Frame „KI-Entwurf“ auf der Seite]}  (Agenten ohne Änderungsrecht: ops leer)
 *
 * Der Dienst läuft im Playwright-Worker (ein Dienst je Worker, Port frei gewählt); die Organisation wird über
 * PUT /api/orgs/:id/ai auf seine Adresse eingestellt (die E2E-Administration darf interne Adressen eintragen).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const WOERTERBUCH: Record<string, string> = {
  "Anmelden": "Sign in",
  "Passwort": "Password",
  "Passwort vergessen?": "Forgot password?",
  "Willkommen zurück": "Welcome back",
  "Abbrechen": "Cancel",
  "Speichern": "Save",
};

/** Text, bei dem die Test-KI acht Sekunden „nachdenkt“ (Lauf abbrechen) */
export const LANGSAM = "Bitte warten";

interface Nachricht { role: string; content: string | { type: string; text?: string }[] }
const text = (m: Nachricht | undefined) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join("\n"));

/** JSON nach einem Vorspann („Auswahl (JSON):\n…“) bis zum Zeilenende lesen */
function jsonNach(quelle: string, vorspann: RegExp): any {
  const m = vorspann.exec(quelle);
  if (!m) return undefined;
  const rest = quelle.slice(m.index + m[0].length);
  const zeile = rest.split("\n")[0] ?? "";
  try { return JSON.parse(zeile); } catch { return undefined; }
}

interface Gliederung { id: string; type: string; name: string; children?: Gliederung[] }

/** Anfragen, die der Dienst gesehen hat (Aufgabe je Anfrage) – für Prüfungen */
export const anfragen: string[] = [];

export function antwortFuer(nachrichten: Nachricht[]): string {
  const system = text(nachrichten.find((m) => m.role === "system"));
  const user = text([...nachrichten].reverse().find((m) => m.role === "user"));
  if (system.includes("Du benennst Ebenen")) {
    anfragen.push("rename");
    const baum: Gliederung[] = jsonNach(user, /Auswahl \(JSON[^)]*\):\n/) ?? [];
    const names: Record<string, string> = {};
    let n = 0;
    const walk = (o: Gliederung) => {
      if (o.type !== "text") names[o.id] = `${o.type === "frame" ? "Bereich" : "Element"} ${++n}`;
      o.children?.forEach(walk);
    };
    baum.forEach(walk);
    return JSON.stringify({ names, summary: `${n} Ebenen sprechend benannt` });
  }
  if (system.includes("Du überarbeitest die Texte")) {
    anfragen.push("rewrite");
    const texte: { id: string; text: string }[] = jsonNach(user, /Texte der Auswahl \(JSON[^)]*\):\n/) ?? [];
    const texts = Object.fromEntries(texte.map((t) => [t.id, t.text.split(/\s+/).slice(0, 2).join(" ")]));
    return JSON.stringify({ texts, summary: `${texte.length} Texte gekürzt` });
  }
  if (system.includes("Du übersetzt die Texte")) {
    anfragen.push("translate");
    const texte: { id: string; text: string }[] = jsonNach(user, /Texte der Auswahl \(JSON[^)]*\):\n/) ?? [];
    const texts = Object.fromEntries(texte.map((t) => [t.id, WOERTERBUCH[t.text] ?? `EN: ${t.text}`]));
    return JSON.stringify({ texts, summary: `${texte.length} Texte übersetzt` });
  }
  if (system.includes("aus den Komponenten des Design-Systems")) {
    anfragen.push("generate");
    const katalog: { id: string; name: string }[] = jsonNach(user, /Komponenten-Katalog \(JSON\):\n/) ?? [];
    const baum: Gliederung[] = jsonNach(user, /Auswahl \(JSON[^)]*\):\n/) ?? [];
    const ziel = baum[0]?.id;
    const ops = katalog.slice(0, 2).map((k, i) => ({ op: "instance", component: k.id, parent: ziel, props: { x: 16, y: 16 + i * 60 } }));
    return JSON.stringify({ ops, summary: `${ops.length} Komponenten eingesetzt` });
  }
  if (system.includes("Du bist ein Design-Assistent")) {
    anfragen.push("prompt");
    const baum: Gliederung[] = jsonNach(user, /Auswahl \(JSON[^)]*\):\n/) ?? [];
    const ops = baum.map((o) => ({ op: "update", id: o.id, props: { fill: "#e00000" } }));
    return JSON.stringify({ ops, summary: "Auswahl rot eingefärbt" });
  }
  if (system.includes("Du bist der KI-Assistent in Moqli")) {
    anfragen.push("chat");
    const seite = /parent = "([^"]+)"/.exec(system)?.[1];
    const pos = /ab x = (-?\d+(?:\.\d+)?), y = (-?\d+(?:\.\d+)?)/.exec(system);
    const nurAntworten = system.includes("lass ops immer leer");
    const agent = /Du arbeitest als Agent „([^“”]+)“/.exec(system)?.[1];
    const ops = nurAntworten || !seite ? [] : [{ op: "create", ref: "neu", type: "frame", parent: seite, props: { name: "KI-Entwurf", x: Number(pos?.[1] ?? 0), y: Number(pos?.[2] ?? 0), width: 360, height: 640, fill: "#ffffff" } }];
    const reply = `Test-KI${agent ? ` (${agent})` : ""}: ${ops.length ? "Ich habe einen Entwurf angelegt." : "Die Kontraste sind ausreichend."}`;
    return JSON.stringify({ reply, ops, summary: ops.length ? "Frame „KI-Entwurf“ angelegt" : "" });
  }
  anfragen.push("unbekannt");
  return JSON.stringify({ ops: [], summary: "Unbekannte Aufgabe", reply: "Test-KI: unbekannte Aufgabe" });
}

let laufend: Promise<{ server: Server; url: string }> | undefined;

/** Test-KI starten (einmal je Worker); liefert die Basisadresse für die Anbieter-Einstellung */
export function testKiStarten(): Promise<string> {
  laufend ??= new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
        let nachrichten: Nachricht[] = [];
        try { nachrichten = JSON.parse(body).messages ?? []; } catch { /* leer */ }
        const content = antwortFuer(nachrichten);
        // „Bitte warten“ im Auftrag: langsames Modell (für Abbrechen-Tests)
        const langsam = JSON.stringify(nachrichten).includes(LANGSAM);
        // ohne Streaming antworten – der Server reicht die ganze Antwort dann am Stück weiter
        setTimeout(() => {
          if (res.destroyed) return;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ id: "test", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
        }, langsam ? 8000 : 0);
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }));
  });
  return laufend.then((l) => l.url);
}
