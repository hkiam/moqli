/**
 * Hilfen für die Barrierefreiheit im Editor: regelbasierte Vorschläge für Rollen, Namen, Alternativtexte und
 * Überschriften (die KI kann sie verfeinern) und der Abnahmebericht (WCAG 2.2 / EN 301 549 / BITV 2.0) über alle
 * Frames einer Datei.
 */
import type { MoqliDocument, Node, ResolvedNode } from "@moqli/model";
import { checkAccessibility, type A11yAnnotation, type A11yIssue, type A11yReport, type A11yRole } from "./a11y.ts";

export interface A11ySuggestion {
  address: string;
  name: string;
  /** Vorgeschlagene Annotation (wird mit einer vorhandenen zusammengeführt) */
  annotation: A11yAnnotation;
  reason: string;
  source: "rule" | "ai";
}

/** Rolle aus Komponenten- und Ebenennamen */
const ROLE_BY_NAME: [RegExp, A11yRole][] = [
  [/\b(search ?box|suchfeld|search ?field|search ?input)\b/i, "searchbox"],
  [/\b(check ?box|kontrollk[äa]stchen)\b/i, "checkbox"],
  [/\b(radio)\b/i, "radio"],
  [/\b(switch|toggle|schalter)\b/i, "switch"],
  [/\b(select|dropdown|combo ?box|auswahl)\b/i, "combobox"],
  [/\b(slider|range|schieberegler)\b/i, "slider"],
  [/\b(input|text ?field|textfield|textbox|eingabe|textarea)\b/i, "textbox"],
  [/\b(menu ?item|men[üu]eintrag)\b/i, "menuitem"],
  [/\b(tab)\b/i, "tab"],
  [/\b(link|hyperlink)\b/i, "link"],
  [/\b(button|btn|schaltfl[äa]che|chip|stepper|icon ?button)\b/i, "button"],
];

/** Gängige Icon-Namen → zugänglicher Name (Deutsch) */
const ICON_LABEL: [RegExp, string][] = [
  [/\b(close|dismiss|schlie(ß|ss)en|x ?mark|cross)\b|^x$/i, "Schließen"],
  [/\b(search|suche|magnif)/i, "Suchen"],
  [/\b(menu|burger|hamburger|navigation)\b/i, "Menü öffnen"],
  [/\b(more|dots|ellipsis|kebab|meatball|overflow)\b/i, "Weitere Aktionen"],
  [/\b(arrow ?left|chevron ?left|back|zur[üu]ck|previous|prev)\b/i, "Zurück"],
  [/\b(arrow ?right|chevron ?right|next|weiter|forward)\b/i, "Weiter"],
  [/\b(chevron ?down|expand|caret ?down|aufklappen)\b/i, "Aufklappen"],
  [/\b(chevron ?up|collapse|caret ?up|zuklappen)\b/i, "Zuklappen"],
  [/\b(add|plus|new|hinzuf[üu]gen)\b/i, "Hinzufügen"],
  [/\b(minus|remove|subtract)\b/i, "Entfernen"],
  [/\b(edit|pencil|pen|bearbeiten)\b/i, "Bearbeiten"],
  [/\b(delete|trash|bin|l[öo]schen)\b/i, "Löschen"],
  [/\b(settings|gear|cog|einstellungen)\b/i, "Einstellungen"],
  [/\b(user|person|account|profile|avatar|profil)\b/i, "Profil"],
  [/\b(home|house|start)\b/i, "Startseite"],
  [/\b(info|information)\b/i, "Informationen"],
  [/\b(help|question|hilfe)\b/i, "Hilfe"],
  [/\b(filter|funnel)\b/i, "Filtern"],
  [/\b(sort)\b/i, "Sortieren"],
  [/\b(download|herunterladen)\b/i, "Herunterladen"],
  [/\b(upload|hochladen)\b/i, "Hochladen"],
  [/\b(share|teilen)\b/i, "Teilen"],
  [/\b(bell|notification|alert|benachrichtigung)/i, "Benachrichtigungen"],
  [/\b(heart|favou?rite|star|like)\b/i, "Als Favorit markieren"],
  [/\b(calendar|date|kalender)\b/i, "Kalender öffnen"],
  [/\b(mail|e-?mail|envelope)\b/i, "E-Mail"],
  [/\b(phone|call|telefon)\b/i, "Anrufen"],
  [/\b(copy|duplicate|kopieren)\b/i, "Kopieren"],
  [/\b(print|drucken)\b/i, "Drucken"],
  [/\b(log ?out|sign ?out|abmelden)\b/i, "Abmelden"],
  [/\b(log ?in|sign ?in|anmelden)\b/i, "Anmelden"],
  [/\b(play|abspielen)\b/i, "Abspielen"],
  [/\b(pause)\b/i, "Pausieren"],
  [/\b(eye|show|visible|view|anzeigen)\b/i, "Anzeigen"],
  [/\b(lock|sperren)\b/i, "Sperren"],
  [/\b(refresh|reload|sync|aktualisieren)\b/i, "Aktualisieren"],
  [/\b(check|confirm|done|ok|best[äa]tigen)\b/i, "Bestätigen"],
  [/\b(cart|basket|warenkorb)\b/i, "Warenkorb"],
  [/\b(attach|paperclip|anhang)\b/i, "Anhang hinzufügen"],
  [/\b(send|senden)\b/i, "Senden"],
];

const DEFAULT_NAME = /^(frame|group|gruppe|rectangle|rechteck|ellipse|vector|vektor|image|bild|img|picture|photo|foto|layer|ebene|instance|component|union|subtract|line|linie|polygon|star|stern|mask|maske)(\s*\d+)?$/i;
const DECORATIVE_NAME = /\b(background|bg|hintergrund|deko|decor|decoration|pattern|muster|divider|trenner|shape|blob|ornament|placeholder|platzhalter)\b/i;

/** Lesbarer Name aus einem Ebenen-/Icon-Namen („icon/arrow-left“ → „Arrow Left“) */
const cleanName = (s: string) => s.split("/").pop()!.replace(/[_-]+/g, " ").replace(/\b(icon|ic|ico|24|20|16|32|regular|filled|outline|outlined|fill|line)\b/gi, "").replace(/\s+/g, " ").trim();

function kindName(doc: MoqliDocument, n: Node): string {
  const comp = n.component ? doc.nodes[n.component.componentId] : undefined;
  const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
  return [set?.type === "component-set" ? set.name : comp?.name, n.name].filter(Boolean).join(" ");
}

const hasText = (r: ResolvedNode): boolean => (r.node.type === "text" && !!r.node.text?.characters.trim()) || r.children.some((c) => c.node.visible && hasText(c));

/** Name aus Icons und Ebenennamen eines Bedienelements ohne Text */
function iconLabel(doc: MoqliDocument, r: ResolvedNode): string | undefined {
  const names: string[] = [];
  const walk = (x: ResolvedNode) => { if (!x.node.visible) return; names.push(kindName(doc, x.node)); x.children.forEach(walk); };
  walk(r);
  for (const name of names) for (const [re, label] of ICON_LABEL) if (re.test(name.replace(/[_/-]+/g, " "))) return label;
  return undefined;
}

/**
 * Regelbasierte Vorschläge für einen Frame: Rollen für erkannte Bedienelemente, Namen für Icon-Schaltflächen,
 * Alternativtexte bzw. „dekorativ“ für Bilder, Überschriften nach Schriftgröße. Vorhandene Annotationen werden
 * nicht überschrieben (es werden nur fehlende Felder vorgeschlagen).
 */
export function suggestA11y(doc: MoqliDocument, tree: ResolvedNode, annotations: Record<string, A11yAnnotation> = {}): A11ySuggestion[] {
  const report = checkAccessibility(doc, tree, { annotations });
  const byAddress = new Map<string, ResolvedNode>();
  const index = (r: ResolvedNode) => { byAddress.set(r.address, r); r.children.forEach(index); };
  index(tree);
  const out = new Map<string, A11ySuggestion>();
  const add = (r: ResolvedNode, annotation: A11yAnnotation, reason: string) => {
    const prev = out.get(r.address);
    if (prev) { Object.assign(prev.annotation, annotation); prev.reason += ` ${reason}`; return; }
    out.set(r.address, { address: r.address, name: r.node.name || r.address, annotation: { ...annotation }, reason, source: "rule" });
  };

  // Bedienelemente: Rolle und Name
  const interactive = new Set(report.focus.map((f) => f.address));
  for (const f of report.focus) {
    const r = byAddress.get(f.address);
    if (!r) continue;
    const a = annotations[f.address];
    if (!a?.role) {
      const kn = kindName(doc, r.node);
      const role = ROLE_BY_NAME.find(([re]) => re.test(kn))?.[1];
      if (role) add(r, { role }, `Rolle „${role}“ aus dem Namen „${kn}“.`);
    }
    if (!a?.label && !hasText(r)) {
      const label = iconLabel(doc, r);
      if (label) add(r, { label }, `Name aus dem Icon abgeleitet.`);
    }
  }

  // Bilder ohne Alternativtext
  for (const i of report.issues) {
    if (i.rule !== "missing-alt") continue;
    const r = byAddress.get(i.address);
    if (!r) continue;
    const n = r.node;
    const name = cleanName(n.name);
    if (DECORATIVE_NAME.test(n.name) || (n.size.x < 32 && n.size.y < 32)) add(r, { decorative: true }, "Wirkt dekorativ (Name oder Größe) – für Screenreader ausblenden.");
    else if (name && !DEFAULT_NAME.test(n.name.trim()) && !DEFAULT_NAME.test(name)) add(r, { role: "img", label: name }, "Alternativtext aus dem Ebenennamen – bitte inhaltlich prüfen.");
  }

  // Überschriften: große, kurze Texte außerhalb von Bedienelementen
  const annotatedLevels = Object.entries(annotations).filter(([addr, a]) => a.role === "heading" && byAddress.has(addr)).map(([, a]) => a.level ?? 2);
  const candidates: { r: ResolvedNode; size: number }[] = [];
  const walk = (r: ResolvedNode, inside: boolean) => {
    if (!r.node.visible || annotations[r.address]?.decorative) return;
    const inInteractive = inside || interactive.has(r.address);
    const t = r.node.text;
    if (!inInteractive && t && r.node.type === "text" && !annotations[r.address]?.role) {
      const chars = t.characters.trim();
      const weight = t.style.fontWeight ?? (/bold|black|heavy|semi/i.test(t.style.fontStyle) ? 700 : 400);
      if (chars.length >= 2 && chars.length <= 90 && !chars.includes("\n") && (t.style.fontSize >= 22 || (t.style.fontSize >= 18 && weight >= 600))) candidates.push({ r, size: t.style.fontSize });
    }
    r.children.forEach((c) => walk(c, inInteractive));
  };
  walk(tree, false);
  if (candidates.length && candidates.length <= 40) {
    const sizes = [...new Set(candidates.map((c) => Math.round(c.size)))].sort((x, y) => y - x).slice(0, 3);
    const start = annotatedLevels.includes(1) || candidates.filter((c) => Math.round(c.size) === sizes[0]).length > 1 ? 2 : 1;
    for (const c of candidates) {
      const k = sizes.indexOf(Math.round(c.size));
      if (k < 0) continue;
      add(c.r, { role: "heading", level: Math.min(6, start + k) }, `Großer Text (${Math.round(c.size)} px) – als Überschrift h${Math.min(6, start + k)}.`);
    }
  }
  return [...out.values()];
}

// ---------- Abnahmebericht ----------

export interface Criterion { sc: string; name: string; level: "A" | "AA"; /** EN 301 549 V3.2.1 bildet WCAG 2.1 ab */ en?: string; auto: boolean; hint: string }

/** Für das Design relevante Erfolgskriterien: automatisch geprüft oder manuell zu bestätigen */
export const CRITERIA: Criterion[] = [
  { sc: "1.1.1", name: "Nicht-Text-Inhalt", level: "A", en: "9.1.1.1", auto: true, hint: "Bilder haben einen Alternativtext oder sind als dekorativ markiert." },
  { sc: "1.3.1", name: "Info und Beziehungen", level: "A", en: "9.1.3.1", auto: true, hint: "Überschriften sind annotiert und überspringen keine Ebene." },
  { sc: "1.3.3", name: "Sensorische Eigenschaften", level: "A", en: "9.1.3.3", auto: false, hint: "Anweisungen beziehen sich nicht nur auf Form, Farbe, Größe oder Position." },
  { sc: "1.4.1", name: "Benutzung von Farbe", level: "A", en: "9.1.4.1", auto: false, hint: "Zustände und Fehler sind nicht nur an der Farbe erkennbar (z. B. Links, Pflichtfelder)." },
  { sc: "1.4.3", name: "Kontrast (Minimum)", level: "AA", en: "9.1.4.3", auto: true, hint: "Text 4,5 : 1, großer Text 3 : 1." },
  { sc: "1.4.10", name: "Umbruch", level: "AA", en: "9.1.4.10", auto: false, hint: "Ansicht für 320 px Breite vorhanden, ohne waagerechtes Scrollen (Breakpoints)." },
  { sc: "1.4.11", name: "Nicht-Text-Kontrast", level: "AA", en: "9.1.4.11", auto: true, hint: "Ränder von Eingabefeldern und Icons in Schaltflächen ohne Text mit mindestens 3 : 1 (geprüft); Fokusrahmen manuell (siehe 2.4.7)." },
  { sc: "1.4.12", name: "Textabstand", level: "AA", en: "9.1.4.12", auto: false, hint: "Layouts halten erhöhten Zeilen-, Wort- und Zeichenabstand aus (Texte wachsen mit)." },
  { sc: "1.4.13", name: "Eingeblendeter Inhalt bei Hover oder Fokus", level: "AA", en: "9.1.4.13", auto: false, hint: "Tooltips und Popover sind schließbar, hoverbar und bleiben sichtbar." },
  { sc: "2.1.1", name: "Tastatur", level: "A", en: "9.2.1.1", auto: false, hint: "Alle Funktionen sind ohne Maus erreichbar; Tastaturverhalten ist annotiert." },
  { sc: "2.4.3", name: "Fokus-Reihenfolge", level: "A", en: "9.2.4.3", auto: true, hint: "Die Fokusreihenfolge ist festgelegt und entspricht der Bedeutung." },
  { sc: "2.4.4", name: "Linkzweck (im Kontext)", level: "A", en: "9.2.4.4", auto: false, hint: "Linktexte sagen, wohin sie führen (kein „hier“ ohne Kontext)." },
  { sc: "2.4.6", name: "Überschriften und Beschriftungen", level: "AA", en: "9.2.4.6", auto: false, hint: "Überschriften und Feldbeschriftungen beschreiben Thema oder Zweck." },
  { sc: "2.4.7", name: "Fokus sichtbar", level: "AA", en: "9.2.4.7", auto: false, hint: "Jede Komponente hat einen sichtbaren Fokus-Zustand (Variante)." },
  { sc: "2.4.11", name: "Fokus nicht verdeckt (Minimum)", level: "AA", auto: false, hint: "Fokussierte Elemente werden nicht von festen Kopfzeilen, Bannern oder Dialogen verdeckt." },
  { sc: "2.5.3", name: "Beschriftung im Namen", level: "A", en: "9.2.5.3", auto: false, hint: "Der zugängliche Name enthält den sichtbaren Text." },
  { sc: "2.5.8", name: "Zielgröße (Minimum)", level: "AA", auto: true, hint: "Klickflächen mindestens 24 × 24 px." },
  { sc: "3.2.3", name: "Konsistente Navigation", level: "AA", en: "9.3.2.3", auto: false, hint: "Wiederkehrende Navigation steht überall in gleicher Reihenfolge." },
  { sc: "3.2.4", name: "Konsistente Erkennung", level: "AA", en: "9.3.2.4", auto: false, hint: "Gleiche Funktionen sind gleich benannt und gestaltet (Komponenten)." },
  { sc: "3.3.1", name: "Fehlererkennung", level: "A", en: "9.3.3.1", auto: false, hint: "Fehlerzustände von Formularen sind gestaltet und beschreiben den Fehler in Text." },
  { sc: "3.3.2", name: "Beschriftungen oder Anweisungen", level: "A", en: "9.3.3.2", auto: false, hint: "Eingabefelder haben sichtbare Beschriftungen (nicht nur Platzhalter)." },
  { sc: "3.3.7", name: "Redundante Eingabe", level: "A", auto: false, hint: "Bereits eingegebene Daten werden nicht erneut abgefragt." },
  { sc: "3.3.8", name: "Barrierefreie Authentifizierung (Minimum)", level: "AA", auto: false, hint: "Anmeldung ohne Gedächtnistest; Einfügen und Passwort-Manager möglich." },
  { sc: "4.1.2", name: "Name, Rolle, Wert", level: "A", en: "9.4.1.2", auto: true, hint: "Bedienelemente haben einen zugänglichen Namen und eine Rolle." },
];

export interface ReportFrame { page: string; name: string; address: string; report: A11yReport; annotated: number }
export type CriterionStatus = "fail" | "check" | "pass" | "manual";
export interface ReportSummary {
  frames: number; errors: number; warnings: number; focusStops: number; annotatedStops: number;
  criteria: { sc: string; name: string; level: string; en?: string; status: CriterionStatus; errors: number; warnings: number }[];
}

const SC_OF = (i: A11yIssue) => (i.rule === "target-size" ? "2.5.8" : i.wcag ?? "");

export function summarizeReport(frames: ReportFrame[]): ReportSummary {
  const issues = frames.flatMap((f) => f.report.issues.filter((i) => i.severity !== "info"));
  const criteria = CRITERIA.map((c) => {
    const mine = issues.filter((i) => SC_OF(i) === c.sc);
    const errors = mine.filter((i) => i.severity === "error").length;
    const warnings = mine.length - errors;
    const status: CriterionStatus = !c.auto ? "manual" : errors ? "fail" : warnings ? "check" : "pass";
    return { sc: c.sc, name: c.name, level: c.level, ...(c.en ? { en: c.en } : {}), status, errors, warnings };
  });
  return {
    frames: frames.length, errors: issues.filter((i) => i.severity === "error").length, warnings: issues.filter((i) => i.severity === "warning").length,
    focusStops: frames.reduce((s, f) => s + f.report.focus.length, 0), annotatedStops: frames.reduce((s, f) => s + f.report.focus.filter((x) => x.annotated).length, 0),
    criteria,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const STATUS_LABEL: Record<CriterionStatus, string> = { fail: "Befunde", check: "prüfen", pass: "ohne Befund", manual: "manuell prüfen" };
const RULE_LABEL: Record<A11yIssue["rule"], string> = {
  contrast: "Kontrast", "non-text-contrast": "Nicht-Text-Kontrast", "target-size": "Zielgröße", "missing-name": "Fehlender Name", "missing-alt": "Alternativtext", "heading-order": "Überschriften", "focus-order": "Fokusreihenfolge",
};

/**
 * Abnahmebericht als eigenständige HTML-Seite (druckbar): Zusammenfassung je Erfolgskriterium mit Bezug auf
 * EN 301 549 (Grundlage von BITV 2.0 und dem Barrierefreiheitsstärkungsgesetz/EAA), Befunde je Frame,
 * Fokusreihenfolge und eine Liste der manuell zu bestätigenden Kriterien.
 */
export function buildA11yReport(frames: ReportFrame[], opts: { title: string; date?: string; footer?: string; link?(f: ReportFrame, address: string): string | undefined }): { html: string; summary: ReportSummary } {
  const summary = summarizeReport(frames);
  const date = opts.date ?? new Date().toLocaleDateString("de-DE");
  const link = (f: ReportFrame, address: string, text: string) => { const u = opts.link?.(f, address); return u ? `<a href="${esc(u)}">${esc(text)}</a>` : esc(text); };
  const critRows = summary.criteria.map((c) => {
    const crit = CRITERIA.find((x) => x.sc === c.sc)!;
    return `<tr class="${c.status}"><td>${c.sc}</td><td>${esc(c.name)}</td><td>${c.level}</td><td>${c.en ?? "<span class=muted>WCAG 2.2</span>"}</td>`
      + `<td><span class="st ${c.status}">${STATUS_LABEL[c.status]}</span>${c.errors || c.warnings ? ` <small>${c.errors} Fehler, ${c.warnings} Warnungen</small>` : ""}</td><td>${esc(crit.hint)}</td>`
      + `<td class="sign">${c.status === "manual" ? "☐ erfüllt ☐ nicht erfüllt" : ""}</td></tr>`;
  }).join("");
  const frameHtml = frames.map((f) => {
    const list = f.report.issues.filter((i) => i.severity !== "info");
    const issues = list.length
      ? `<table><thead><tr><th>Art</th><th>Ebene</th><th>Befund</th><th>WCAG</th></tr></thead><tbody>${list.map((i) => `<tr class="${i.severity}"><td>${RULE_LABEL[i.rule]}</td><td>${link(f, i.address, i.name)}</td><td>${esc(i.message)}</td><td>${SC_OF(i)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="ok">Keine automatischen Befunde.</p>`;
    const focus = f.report.focus.length
      ? `<p class="focus"><b>Fokusreihenfolge</b> (${f.report.focus.filter((x) => x.annotated).length} von ${f.report.focus.length} festgelegt): ${f.report.focus.map((x) => `${x.order}. ${esc(x.name)}${x.annotated ? "" : "*"}`).join(" · ")}</p>`
      : "";
    return `<section class="frame"><h3>${esc(f.page)} › ${link(f, f.address, f.name)} <small>${list.filter((i) => i.severity === "error").length} Fehler · ${list.filter((i) => i.severity === "warning").length} Warnungen · ${f.annotated} Annotationen</small></h3>${issues}${focus}</section>`;
  }).join("");
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Barrierefreiheit – ${esc(opts.title)}</title><style>
:root{color-scheme:light dark;--fg:#1b1b1f;--muted:#666;--line:#ddd;--bg:#fff;--red:#c4314b;--amber:#b86200;--green:#0e7a0d;--blue:#0f6cbd}
@media (prefers-color-scheme:dark){:root{--fg:#eee;--muted:#aaa;--line:#444;--bg:#1b1b1f;--red:#ff8a9a;--amber:#ffb454;--green:#6ccb5f;--blue:#6cb8f6}}
body{font:14px/1.45 system-ui,sans-serif;color:var(--fg);background:var(--bg);margin:0 auto;max-width:1100px;padding:24px 16px}
h1{margin:0 0 4px}h2{margin-top:32px;border-bottom:1px solid var(--line);padding-bottom:4px}h3{margin:24px 0 8px}h3 small{font-weight:400;color:var(--muted);margin-left:8px}
.muted,small{color:var(--muted)}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border-bottom:1px solid var(--line);padding:4px 8px;text-align:left;vertical-align:top}
th{font-weight:600}.kpi{display:flex;gap:24px;flex-wrap:wrap;margin:16px 0}.kpi div{border:1px solid var(--line);border-radius:8px;padding:8px 16px}.kpi b{display:block;font-size:22px}
.st{font-weight:600}.st.fail{color:var(--red)}.st.check{color:var(--amber)}.st.pass{color:var(--green)}.st.manual{color:var(--blue)}tr.error td:first-child{border-left:3px solid var(--red)}tr.warning td:first-child{border-left:3px solid var(--amber)}
.ok{color:var(--green)}.focus{font-size:13px}.sign{white-space:nowrap}a{color:var(--blue)}.note{border-left:3px solid var(--blue);padding:4px 12px;margin:16px 0}
@media print{body{max-width:none}a{color:inherit;text-decoration:none}.frame{break-inside:avoid}}
</style></head><body>
<h1>Barrierefreiheit – Prüfbericht Design</h1>
<p class="muted">${esc(opts.title)} · ${esc(date)}${opts.footer ? ` · ${esc(opts.footer)}` : ""}</p>
<div class="kpi"><div><b>${summary.frames}</b>Frames</div><div><b style="color:var(--red)">${summary.errors}</b>Fehler</div><div><b style="color:var(--amber)">${summary.warnings}</b>Warnungen</div><div><b>${summary.annotatedStops} / ${summary.focusStops}</b>Fokusstopps festgelegt</div><div><b>${summary.criteria.filter((c) => c.status === "manual").length}</b>Kriterien manuell</div></div>
<p class="note">Grundlage: WCAG 2.2 Stufe AA. EN 301 549 V3.2.1 (Kapitel 9, entspricht WCAG 2.1) ist die harmonisierte Norm für BITV 2.0 und das Barrierefreiheitsstärkungsgesetz (EAA). Der Bericht prüft das <b>Design</b>; er ersetzt keinen Test der umgesetzten Anwendung (z. B. BITV-Test). „Ohne Befund“ heißt: die automatischen Regeln haben nichts gefunden.</p>
<h2>Erfolgskriterien</h2>
<table><thead><tr><th>WCAG</th><th>Kriterium</th><th>Stufe</th><th>EN 301 549</th><th>Ergebnis</th><th>Worauf achten</th><th>Bestätigung</th></tr></thead><tbody>${critRows}</tbody></table>
<h2>Befunde je Frame</h2>
${frameHtml || "<p>Keine Frames gefunden.</p>"}
<p class="muted">* Fokusstopp ohne festgelegte Position (Lesereihenfolge angenommen).</p>
<h2>Abnahme</h2>
<table><tbody><tr><td style="width:30%">Geprüft von</td><td></td></tr><tr><td>Datum</td><td></td></tr><tr><td>Ergebnis</td><td>☐ abgenommen ☐ abgenommen mit Auflagen ☐ nicht abgenommen</td></tr><tr><td>Bemerkungen</td><td style="height:60px"></td></tr></tbody></table>
</body></html>`;
  return { html, summary };
}
