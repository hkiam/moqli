/**
 * MCP-Server. Tools werden aus der Abfrage-Registry erzeugt (lesend und – mit Scope write – schreibend).
 * Transport: Streamable HTTP, zustandslos (pro Anfrage ein Server). Anmeldung per OAuth 2.1 oder Zugriffstoken.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { adminQueries } from "./adminqueries.ts";
import { queries, runQuery, type QueryContext, type QueryResult } from "./queries.ts";

export function toToolResult(r: QueryResult): CallToolResult {
  if ("image" in r) {
    return { content: [{ type: "image", data: r.image.data, mimeType: r.image.mimeType }, ...(r.json ? [{ type: "text" as const, text: JSON.stringify(r.json) }] : [])] };
  }
  if ("text" in r) return { content: [{ type: "text", text: r.text }] };
  return { content: [{ type: "text", text: JSON.stringify(r.json, null, 1) }] };
}

/** Skills im Repository (`skills/<name>/SKILL.md`, `references/*.md`, optional `modi.json`), als MCP-Prompts und -Resources angeboten */
const SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../skills");
export const MCP_SKILLS = ["designset-agent"] as const;

export interface SkillModus { titel: string; referenzen: string[] }
export interface Skill {
  name: string;
  description: string;
  /** SKILL.md ohne Kopfzeilen */
  body: string;
  /** Prompt-Text im Standardmodus (Rückwärtsverträglichkeit: Skill plus Referenzen des Standardmodus) */
  text: string;
  /** Lesbare Dateien relativ zum Skill-Ordner (SKILL.md, weitere *.md, references/*, scripts/*) */
  files: Map<string, string>;
  modi: Record<string, SkillModus>;
  standard?: string;
}
const skillCache = new Map<string, Skill | null>();

/** Erste Überschrift einer Markdown-Datei (für Verzeichnis und Resource-Beschreibung) */
const ersteUeberschrift = (md: string) => /^#\s+(.+)$/m.exec(md)?.[1]?.trim();

/** Skill laden: Kopfzeilen abtrennen, alle Dateien einsammeln, Modi lesen */
export function loadSkill(name: string): Skill | undefined {
  if (skillCache.has(name)) return skillCache.get(name) ?? undefined;
  const dir = join(SKILLS_DIR, name), file = join(dir, "SKILL.md");
  let out: Skill | null = null;
  if (existsSync(file)) {
    const raw = readFileSync(file, "utf8");
    const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
    const description = m ? (/^description:\s*(.*)$/m.exec(m[1]!)?.[1] ?? "").trim() : "";
    const body = (m ? raw.slice(m[0].length) : raw).trim();
    const files = new Map<string, string>([["SKILL.md", body]]);
    const sammle = (sub: string, muster: RegExp) => {
      const d = join(dir, sub);
      if (!existsSync(d)) return;
      for (const f of readdirSync(d).sort()) if (muster.test(f)) files.set(sub ? `${sub}/${f}` : f, readFileSync(join(d, f), "utf8"));
    };
    sammle("", /^(?!SKILL\.md$).+\.md$/);
    sammle("references", /\.md$/);
    sammle("scripts", /\.(mjs|js)$/);
    let modi: Record<string, SkillModus> = {}, standard: string | undefined;
    const modiDatei = join(dir, "modi.json");
    if (existsSync(modiDatei)) {
      const j = JSON.parse(readFileSync(modiDatei, "utf8")) as { standard?: string; modi?: Record<string, SkillModus> };
      modi = j.modi ?? {};
      standard = j.standard;
    }
    out = { name, description, body, text: "", files, modi, ...(standard ? { standard } : {}) };
    out.text = skillPromptText(out);
  }
  skillCache.set(name, out);
  return out ?? undefined;
}

/** Ohne Modusdatei: wie bisher die im Text verlinkten Referenzen anhängen */
function verlinkteReferenzen(skill: Skill): string[] {
  return [...new Set([...skill.body.matchAll(/\]\((references\/[\w.-]+\.md)\)/g)].map((x) => x[1]!))].filter((r) => skill.files.has(r));
}

/** Resource-URI einer Skill-Datei */
export const skillResourceUri = (skill: string, pfad: string) => `skill://${skill}/${pfad}`;

/**
 * Prompt-Text: SKILL.md, Verzeichnis aller Dateien als MCP-Resources und die Referenzen des Modus.
 * Ohne Modus gilt der Standardmodus aus modi.json. Unbekannter Modus → Fehler mit den gültigen Namen.
 */
export function skillPromptText(skill: Skill, modus?: string, auftrag?: string): string {
  const hatModi = Object.keys(skill.modi).length > 0;
  const name = modus?.trim() || skill.standard;
  if (modus?.trim() && !skill.modi[modus.trim()]) throw new Error(`Unbekannter Modus „${modus}“. Möglich: ${Object.keys(skill.modi).join(", ") || "(keine)"}`);
  const refs = hatModi ? (name ? skill.modi[name]?.referenzen ?? [] : []) : verlinkteReferenzen(skill);
  let text = skill.body;
  if (hatModi) {
    const verzeichnis = [...skill.files.keys()].filter((p) => p !== "SKILL.md").map((p) => `- \`${skillResourceUri(skill.name, p)}\`${ersteUeberschrift(skill.files.get(p)!) && p.endsWith(".md") ? ` – ${ersteUeberschrift(skill.files.get(p)!)}` : ""}`);
    const modiListe = Object.entries(skill.modi).map(([k, v]) => `- \`${k}\` – ${v.titel}`);
    text += `\n\n---\n## Referenzen und Modi (MCP)\n\nAlle Dateien dieses Skills sind als MCP-Resources lesbar:\n${verzeichnis.join("\n")}\n\nDer Prompt hängt je Modus die passenden Referenzen an (Argument \`modus\`, ohne Angabe \`${skill.standard ?? "–"}\`):\n${modiListe.join("\n")}\n\nAngehängt für Modus **${name ?? "–"}**: ${refs.map((r) => `\`${r}\``).join(", ") || "keine"}. Weitere Referenzen bei Bedarf als Resource lesen, nicht aus dem Gedächtnis ergänzen.`;
  }
  for (const r of refs) {
    const inhalt = skill.files.get(r);
    if (inhalt !== undefined) text += `\n\n---\n<!-- ${r} -->\n${inhalt.trim()}`;
  }
  if (auftrag) text += `\n\n## Auftrag\n${auftrag}`;
  return text;
}

export function createMcpServer(ctx: QueryContext): McpServer {
  const server = new McpServer(
    { name: "moqli", version: "0.1.0" },
    { instructions: [
      "Moqli ist ein Design-Werkzeug (Figma-kompatibel). Knoten-IDs haben das Format \"sessionID:localID\".",
      "Idee → Spec → Screens → Code: Zuerst list_specs und get_spec lesen – die Spec (Markdown-Dokument auf der Fläche) hält Ziel, Anforderungen und verknüpfte Tickets fest. Fehlt sie, mit update_spec eine anlegen (Vorschlag); nach dem Bauen die Screens in der Spec als [Name](moqli://node/<id>) verlinken.",
      "Erkunden: list_files → get_file_outline → get_screenshot/get_node → generate_code; Tokens über get_variables.",
      "Genau lesen statt ableiten: get_node liefert je Ebene visible, bounds (relativ und auf der Seite, auch in Instanzen und Auto Layout), layout als Rohwerte (gap, padding, sizing fixed/hug/fill), styles, bindings (Eigenschaft → Variable), modes (ausdrücklich gesetzter Variablen-Mode je Collection), textRuns, Instanz-Varianten, Overrides und overridden. Texte eines Teilbaums: get_texts; Abstände: measure (eine oder zwei Ebenen, nur lesend); zwei Varianten oder Screens vergleichen: compare_nodes; Achsen, Varianten-IDs und Vollständigkeit eines Sets: list_components mit detail: true; Stile: list_styles; Ebenen in Instanzen finden: search_nodes mit includeInstances; Bild einer Ebene in einer Instanz oder einer ausgeblendeten Ebene: get_screenshot mit Adresse bzw. showHidden; Kommentare: list_comments, Annotationen ändern: update_annotation.",
      "Roundtrip mit der Entwicklung: list_dev_items (status ready oder changed) zeigt, was umzusetzen ist; get_changes erklärt grob je Frame, was sich seit einer Version geändert hat.",
      "Stand sichern und vergleichen: get_dump liefert Roh-JSON (Knoten, Seite oder Datei; seitenweise per nextCursor, keep: true legt einen Schnappschuss mit snapshotId an, download: true eine downloadUrl); compare_versions vergleicht Version, Live-Stand, Schnappschuss (beforeSnapshot) oder einen gespeicherten Dump (beforeDump) Feld für Feld. get_link bzw. das Feld url in get_node/list_components liefern Moqli-Deep-Links.",
      "Patternkatalog: export_catalog_structure erzeugt figma-achsen.json (mit vorlage.achsenMd auch figma-achsen.md), figma-seiten.json und beschreibungen/* für den Katalog-Generator (vorlage = bisherige Dateien, Zuordnung bleibt); vorhandeneBeschreibungen meldet verwaiste Beschreibungen, aufraeumen listet sie zum Löschen; im Repo schreibt moqli katalog-export die Dateien direkt (--aufraeumen löscht verwaiste).",
      "Bibliotheken pflegen (propose_changes): updatePage/deletePage, updateProperty/deleteProperty, variables mit alias/scopes/codeSyntax/rename/delete (leere Collection mit delete am Befehl), style (Farb-, Text-, Effektstile), props.bindVariables (Abstände, Radien, Größen an Variablen), props.runs (Textabschnitte), props.description (Beschreibung einer Komponente bzw. eines Sets) und props.modes (Variablen-Mode je Ebene).",
      "Design ändern: propose_changes legt einen Änderungssatz an, den Menschen im Editor annehmen oder verwerfen; vorher Struktur mit get_file_outline/get_node lesen, danach mit get_screenshot (changeSetId) prüfen und bei Bedarf mit discard_change_set ersetzen.",
      "Ordnung auf der Fläche: Screens in Zeile 1 ab y 0 in Ablaufreihenfolge; Bausteine, Fachmuster und Content-swap-Quellen mit x/y darunter (mindestens 300 px Abstand) in eine Section (create type section, Kinder per parent \"$ref\"; Größe passend setzen oder weglassen, dann passt sie sich am Ende des Satzes an die Kinder an), Dokumentation links. Neue oberste Ebenen ohne x/y kommen auf einen freien Platz in Zeile 1 rechts neben allem (100 px Abstand). Überdeckt ein oberster Rahmen durch einen Satz neu einen Nachbarn (z. B. durch Auto Layout gewachsen), nennt propose_changes das unter warnings; lint_file meldet Überlappungen auf oberster Ebene (frame-overlap, mit Verschiebe-Vorschlag) und ausgeblendete Altlasten (hidden-layer: löschen statt ausblenden). Nach dem Bauen die Ebenenliste mit sort (parent = Seite, by position) ordnen.",
      "Ablage: list_projects zeigt Projekte; create_project legt ein eigenes an (z. B. je übertragener Anwendung), update_file benennt um oder verschiebt, delete_file löscht nur selbst angelegte Dateien endgültig (vorher fragen).",
      "Apps beginnen: list_templates → create_file mit template (iphone, ipad, android, desktop, web) liefert Geräterahmen, Thema Hell/Dunkel, UI-Kit und verlinkte Bildschirme; insert_pattern fügt weitere fertige Bildschirme (Anmelden, Liste, Detail, Einstellungen …) ein. Frames bekommen mit props.device (Profil aus list_templates, landscape, safePadding) Gerätegröße und Safe Area.",
      "Eigene Entwürfe bauen (mit Bearbeitungsrecht): create_file → propose_changes mit apply: true (Frames, Texte, eigene Komponenten mit property/variants, Instanzen aus list_components; Texte, Sichtbarkeit und Farben darin über props.layers, Symbole per Instance-Swap-Eigenschaft oder layers.swap) → get_screenshot zur Kontrolle. Mit apply nennt die Antwort refs und die IDs der neuen Ebenen (nodes, ab 40 gekürzt).",
      "Viele gleichartige Bildschirme: einen Rahmen als Vorlage bauen, dann je Bildschirm clone mit ref (z. B. \"s7\") – Kinder der Kopie heißen im selben Satz $s7/<alte ID> und lassen sich ändern, löschen oder als parent nutzen; Instanzen per props.layers anpassen. Wiederkehrende Zeilen, Karten, Reiter als eigene Komponente mit Text-Eigenschaften anlegen statt zu kopieren. Ein Textstil bestimmt Schrift und Größe selbst – nicht zusätzlich fontSize angeben.",
      "Symbole (Schließen, Mehr, Teilen, Pfeile …): search_symbols, dann create type vector mit props.symbol (auch SF-Symbol-Namen wie xmark oder ellipsis.circle) – keine Unicode-Zeichen wie ✕ oder ⋯ als Ersatz.",
      "Verwaltung der Organisation (Rolle Admin/Owner, Token mit Scope admin): get_org_overview zuerst; Personen mit list_members/add_member/update_member/remove_member, Teams mit list_teams/create_team/update_team, Richtlinien mit update_policy, Projektrechte mit get_project_access/set_project_access, Protokoll mit query_audit. Änderungen stehen im Protokoll; vor Löschen oder Sperren die Person fragen.",
      "Rückmeldungen der Nutzer (nur Administration): list_feedback → get_feedback (Kontext, Protokoll, Bildschirmfoto) → update_feedback in_progress/done mit resolution.",
      "Screens aus dem Designset bauen: vor jedem neuen Baustein list_components durchsuchen (deutsch und englisch, z. B. Zeile/Row, Kopf/Header), Seitenmuster der Bibliothek verwenden statt nachbauen; fehlt ein Muster, die Person fragen statt eine lokale Komponente anzulegen. Das Regelwerk (get_design_rules, localComponents) kann Nachbauten sperren oder eine Begründung (justification) verlangen. Ausführliche Anleitung: Prompt „designset-agent“ (Screens bauen, Entwürfe lesen, Umsetzung prüfen); Argument modus wählt die Referenzen, alle Dateien stehen als Resources skill://designset-agent/… bereit. Gelesen heißt gelesen und gesehen: Bild prüfen, nach jedem Schreiben über einen unabhängigen Leseweg gegenlesen (get_screenshot, get_node, get_prototype).",
      "Klickpfade (Prototyp): get_prototype_graph zeigt den Verdrahtungsstand (wer führt wohin, Sackgassen, Unerreichbares, widersprüchliche Ziele, Kopie-Verdacht, Navigation am Master gegen Overrides); get_prototype liest alle Interaktionen mit vollem Namenspfad und Herkunft (own/inherited/override), auch an Ebenen in Instanzen (Adresse \"<Instanz>;<Pfad>\"). Schreiben: propose_changes mit interactions (mehrere Aktionen in actions, $ref-Ziele) – an Ebenen in Instanzen per update id \"<Instanz>;<Pfad>\" oder layers als Prototyp-Override (null = wieder vom Master erben); Navigation, die in allen Instanzen gleich ist, besser einmal am Master setzen. set_interactions schreibt sofort live (propose: true als Änderungssatz). Gegenprobe: get_prototype bzw. get_node (Feld interactions).",
      "Sichtbar arbeiten: set_status (status wie „baut Screen Anmelden“, nodeId des Rahmens) zeigt Menschen im Editor deinen Agenten-Cursor und eine Statuszeile; propose_changes setzt ihn automatisch, done: true oder Zeitablauf entfernt ihn.",
      "Neu angelegte Frames erst mit save_version speichern, bevor link_code, set_dev_status oder Freigaben sie verwenden. Nach der Umsetzung: link_code (Datei/Komponente im Repository) und set_dev_status done, bei Fragen add_comment am Frame. Bestehende verknüpfte Komponenten wiederverwenden statt neu zu erzeugen.",
    ].join("\n") },
  );
  // Verwaltungswerkzeuge nur für Tokens mit Scope admin anbieten (kürzere Liste für Agenten). Schreibende bleiben
  // sichtbar: ein Nur-Lese-Token bekommt beim Aufruf eine verständliche Meldung statt „unbekanntes Werkzeug“.
  const scopes = ctx.principal.scopes;
  const adminTools = new Set(adminQueries.map((q) => q.name));
  const hidden = (q: (typeof queries)[number]) => !!scopes && adminTools.has(q.name) && !scopes.includes("admin");
  for (const q of queries) {
    if (hidden(q)) continue;
    server.registerTool(q.name, { title: q.title, description: q.description, inputSchema: q.input, annotations: { readOnlyHint: !q.action || q.action === "read" || q.action === "inspect", destructiveHint: !!q.destructive } }, (async (input: never) => {
      try {
        return toToolResult(await runQuery(ctx, q, input));
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: (e as Error).message }] };
      }
    }) as never);
  }
  for (const name of MCP_SKILLS) {
    const skill = loadSkill(name);
    if (!skill) continue;
    const modi = Object.keys(skill.modi);
    const modusSchema = modi.length
      ? z.string().optional().describe(`Arbeitsweise, bestimmt die angehängten Referenzen: ${modi.map((k) => `${k} (${skill.modi[k]!.titel})`).join("; ")}. Ohne Angabe: ${skill.standard ?? modi[0]}`)
      : undefined;
    server.registerPrompt(name, {
      title: "Designset-Agent: Screens bauen, Entwürfe lesen, Umsetzung prüfen",
      description: skill.description,
      argsSchema: { auftrag: z.string().optional().describe("Was gebaut, geprüft oder übergeben werden soll (Datei, Screens, Pattern, Gruppe)"), ...(modusSchema ? { modus: modusSchema } : {}) },
    }, ({ auftrag, modus }: { auftrag?: string; modus?: string }) => ({
      messages: [{ role: "user", content: { type: "text", text: skillPromptText(skill, modus, auftrag) } }],
    }));
    for (const [pfad, inhalt] of skill.files) {
      const uri = skillResourceUri(name, pfad);
      const md = pfad.endsWith(".md");
      server.registerResource(`${name}/${pfad}`, uri, {
        title: `${name}: ${(md && ersteUeberschrift(inhalt)) || pfad}`,
        description: pfad === "SKILL.md" ? skill.description : `Datei ${pfad} des Skills ${name}`,
        mimeType: md ? "text/markdown" : "text/javascript",
      }, async () => ({ contents: [{ uri, mimeType: md ? "text/markdown" : "text/javascript", text: inhalt }] }));
    }
  }
  return server;
}
