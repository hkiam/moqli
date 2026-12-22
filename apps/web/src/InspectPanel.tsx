/**
 * Inspect / Dev Mode: Eigenschaften, CSS, React-Code des ausgewählten Knotens.
 */
import { PrototypeSection, type ProtoFocus } from "./PrototypeEditor.tsx";
import { PrototypeOverview } from "./PrototypeOverview.tsx";
import { AnnotationsSection } from "./Annotations.tsx";
import { LATER_MS, largeTree, StepRunner } from "./laterchecks.ts";
import { A11yHints, FocusOrderSection, SuggestDialog } from "./A11yTools.tsx";
import { CheckGroups, CheckSummaryBadges } from "./CheckGroups.tsx";
import { PageCoverage } from "./Coverage.tsx";
import { canPlay, Playground } from "./Playground.tsx";
import { SelectionColors, selectionHasColors } from "./SelectionColors.tsx";
import { PageInspector } from "./PageInspector.tsx";
import type { FontService } from "./fonts.ts";
import { ComponentSection, type ComponentAction, type LibraryInfo } from "./ComponentSection.tsx";
import { CodeLayerSection } from "./CodeLayer.tsx";
import { CodeConnectSection, hasCodeConnect } from "./CodeConnectSection.tsx";
import { SpecSection } from "./SpecLayer.tsx";
import { PropertiesEditor, type OverrideInfo, type StyleEditing, type TextEditing } from "./PropertiesEditor.tsx";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type DependencyList, type ReactNode } from "react";
import { effectsText, Fold, FoldProvider, isOpen, PaintSummary, useFolds } from "./Fold.tsx";
import { A11Y_ROLES, accessibilitySteps, backdropOf, checkAccessibility, checkTextExpansion, extractStrings, isTranslatable, lintTree, pseudoLocalize, type A11yIssue, type LintConfig, type LintIssue, type LintFix, type ExpansionIssue, colorToCss, componentInfo, convertCssUnits, formatLength, type ContrastResult, cssText, generateReact, motionCss, motionCssText, nodeToCss, variableCssName, swiftUISnippet, composeSnippet, generateFluent } from "@moqli/io-code";
import { annotationCategories, type AnnotationCategory, colorModeCollections, inheritedModes, selectableModes, formatGridTracks, layoutGridSummary, resolveVariableNumber, bindNumber, fieldPatch, type NumberField, type Color, type ExportSetting, type MoqliDocument, type Node, type Paint, type ResolvedNode } from "@moqli/model";
import { ExportSection } from "./ExportSection.tsx";
import { BoxModelView, UnitSwitch } from "./BoxModel.tsx";
import { boxModel } from "./boxmodel.ts";
import { layerOrigin } from "./viewpos.ts";
import { useUnitPrefs } from "./devunits.ts";
import { cssComment, noteLines, reactNotes } from "./codenotes.ts";
import { useHiddenCategories } from "./annfilter.ts";
import { download } from "./exportrender.ts";
import { safeName } from "./exporting.ts";
import type { RenderContext } from "@moqli/render";
import { Badge, Button, Checkbox, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select, SpinButton, Tab, TabList, Textarea } from "@fluentui/react-components";
import { ArrowDownloadRegular, CheckmarkRegular, ChevronDownRegular, ChevronUpRegular, CopyRegular } from "@fluentui/react-icons";
import { api, type A11yAnnotation, type A11yItem, type A11yRole, type Annotation, type CodeTarget, type DevItem } from "./api.ts";
import type { Hit } from "./scene.ts";
import type { MixedKey } from "./editing.ts";
import { notify } from "./ui.tsx";
import { bindVariables } from "./bindpick.ts";
import type { UndoStepFn } from "./BindPopover.tsx";
/** Zahlenfelder des Textes: ihr Wert kommt per Neusatz an den Knoten */
const TEXT_BIND_FIELDS = new Set<NumberField>(["fontSize", "lineHeight", "letterSpacing", "paragraphSpacing"]);
type BlurFx = Extract<import("@moqli/model").Effect, { type: "layer-blur" | "background-blur" }>;

interface Props {
  /** Ansicht: Verwendung der gewählten Komponente in der ganzen Datei (Instanzen mit Seite) */
  usage?: ReactNode;
  /** Spec-Ebenen (Welle 10.1): Editor öffnen, Markdown setzen, Verweise anspringen; Rechte für Anforderungen und Tickets */
  spec?: { onOpen(id: string): boolean; onSave(id: string, markdown: string): void; onJump(id: string): void; canDevelop: boolean; canWrite: boolean } | undefined;
  /** Zahl an einer Ebene in einer Instanz binden bzw. lösen (Override an der Instanz) */
  onBindInstanceNumber?: ((address: string, field: NumberField, variableId: string | undefined) => void | Promise<void>) | undefined;
  /** Rückgängig-Schritt um eine Bindung (Aufnahme vorher und nachher trennen) */
  undoStep?: UndoStepFn | undefined;
  doc: MoqliDocument; hit: Hit | undefined; /** Prüfregeln aus dem Regelwerk von Organisation und Projekt */ lintConfig?: LintConfig; top: Hit | undefined; canInspect: boolean;
  /** Exportrecht in dieser Datei (Exportsperre für Betrachtende respektieren) */ canExport: boolean; ctx: RenderContext; pageId: string; fileName: string; onSelect(address: string): void; fileId: string; a11y: Map<string, A11yItem>; onA11yChange(item: A11yItem | null, address: string): void;
  annotations: Annotation[]; canAnnotate: boolean; measuring: boolean; onStartMeasure(): void; onAnnotationsChanged(): void;
  /** Kategorien der Annotationen ändern (Welle 14.1; nur beim Bearbeiten der Datei) */
  onAnnotationCategories?: ((list: AnnotationCategory[]) => void) | undefined;
  /** Befunde dieser Ebene aus den Prüfungen auf der Fläche (Barrierefreiheit, Plattform, Textlänge, Linter) */
  findings?: { kind: "error" | "warning"; message: string }[] | undefined;
  /** Bereich (Entwerfen, Prototyp, Prüfen, Entwickeln) – folgt dem Arbeitsmodus der Kopfleiste */
  sub?: SubTab;
  /** Zähler für die Modusleiste: Interaktionen der Ebene, Befunde (Fehler bzw. Warnungen) */
  onCounts?(c: InspectCounts): void;
  /** Ohne Auswahl (Entwerfen): Variablen- bzw. Stil-Dialog öffnen */
  onOpenVariables?(): void; onOpenStyles?(focus?: string): void;
  /** Bearbeiten: Ausrichten und Verteilen (im Abschnitt „Position“) und Befehle wie Drehen um 90° oder Spiegeln */
  alignBar?: ReactNode; onCommand?(id: string): void;
  /** Abschnitt „Animation“ im Prototyp-Modus (Welle 16) */
  motionSection?: ReactNode;
  /** Prototyp ohne Auswahl (Welle 12.1): präsentieren ab einem Bildschirm; gewählte Verbindung auf der Fläche (Welle 12.2) */
  onPresent?: ((start?: string) => void) | undefined; protoFocus?: ProtoFocus | undefined;
  /** Im Bearbeitungsmodus: Felder des Knotens ändern */
  onEdit?(id: string, patch: Partial<Node>): void; editNode?: Node;
  /** Übersetzungsschlüssel an Texte setzen (Adresse, Schlüssel) */
  onAssignKeys?(keys: [string, string][]): void; textEditing?: TextEditing; overrides?: OverrideInfo; styleEditing?: StyleEditing;
  /** Im Bearbeitungsmodus: Komponenten-Aktionen (Tauschen, Ablösen, Instanz erstellen …); `selectionCount` = Anzahl gewählter Ebenen */
  onComponent?(a: ComponentAction): void; selectionCount?: number;
  /** Namen der Bibliotheken und verfügbare Updates (Herkunft an Instanzen) */
  libraryInfo?: LibraryInfo;
  /** Korrekturvorschläge des Linters umsetzen (nur beim Bearbeiten) */
  onLintFix?(items: { address: string; fix: LintFix }[]): void;
  /** Code-Ebene, mit der gerade interagiert wird (Adresse), und Umschalten */
  codeInteract?: string | undefined; onCodeInteract?(on: boolean): void;
  /** Code-Ebenen (Welle 10.4): Chat-Verlauf speichern (ohne Rückgängig) und Designs extrahieren */
  onCodeChat?(id: string, msgs: NonNullable<Node["codeChat"]>): void; onCodeExtract?(address: string): Promise<void>;
  /** Beim Bearbeiten: gewählte Ebenen (aufgelöst) und Ersetzen von Farben in ihnen („Farben der Auswahl“) */
  /** alle ausgewählten Ebenen (Export mehrerer Ebenen auf einmal, Welle 14.3) */
  selectionHits?: Hit[];
  selectionRoots?: ResolvedNode[]; onRecolor?(changes: { address: string; patch: Partial<Node> }[]): void;
  /** Mehrfachauswahl: unterschiedliche Werte und Setzen je Ebene */
  mixed?: Set<MixedKey>; onApplyAll?(patch: (m: Node) => Partial<Node>): void;
  /** Schriften der Organisation (Spielwiese setzt geänderte Texte damit neu) */
  fonts?: FontService | undefined }

const r2 = (n: number) => Math.round(n * 100) / 100;
export const PATTERN_TILE: Record<Extract<Paint, { type: "pattern" }>["tile"], string> = { rect: "Raster", "hex-h": "Sechseck waagerecht", "hex-v": "Sechseck senkrecht" };

function Swatch({ color }: { color: Color }) {
  return <span className="swatch" style={{ background: colorToCss(color) }} />;
}

function PaintRow({ doc, paint }: { doc: MoqliDocument; paint: Paint }) {
  const v = paint.type === "solid" && paint.variable ? doc.variables[paint.variable.variableId] : undefined;
  if (paint.type === "solid") {
    return (
      <div className={`prop paint${paint.visible ? "" : " off"}`}>
        <Swatch color={paint.color} />
        <code>{colorToCss(paint.color, paint.opacity)}</code>
        {v && <span className="token" title={[variableCssName(v), ...Object.entries(v.codeSyntax ?? {}).filter(([k]) => k !== "WEB").map(([k, x]) => `${k}: ${x}`)].join("\n")}>{v.name}</span>}
      </div>
    );
  }
  if (paint.type === "image") return <div className="prop paint"><span className="swatch img" /> Bild ({paint.scaleMode})</div>;
  if (paint.type === "pattern") return <div className="prop paint"><span className="swatch img" /> Muster aus „{doc.nodes[paint.sourceId]?.name ?? "?"}“ ({PATTERN_TILE[paint.tile]}, {Math.round(paint.scale * 100)} %)</div>;
  return (
    <div className="prop paint">
      <span className="swatch" style={{ background: `linear-gradient(90deg, ${paint.stops.map((s) => colorToCss(s.color)).join(", ")})` }} />
      <code>{paint.type}</code>
    </div>
  );
}

function Copy({ text, iconOnly }: { text: string; iconOnly?: boolean }) {
  const [done, setDone] = useState(false);
  const label = done ? "Kopiert" : "Kopieren";
  return <Button size="small" appearance="subtle" className="copy" icon={done ? <CheckmarkRegular /> : <CopyRegular />} {...(iconOnly ? { "aria-label": label, title: label } : {})} onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200); }}>{iconOnly ? undefined : label}</Button>;
}

/**
 * Wie `useMemo`, mit `later` aber in einer eigenen Aufgabe nach dem Zeichnen (Strang AI). Bis das Ergebnis da ist, bleibt
 * das vorige stehen, solange `key` gleich ist (Änderung im selben Frame), sonst `undefined`. Mit `steps` (Strang AL)
 * rechnet die späte Prüfung in Scheiben von höchstens `SLICE_MS` statt in einer Aufgabe; eine neue Änderung bricht ab.
 */
function useLaterMemo<T>(compute: () => T, deps: DependencyList, key: string, later: boolean, steps?: () => Generator<void, T>): T | undefined {
  const now = useMemo(() => (later ? undefined : { v: compute() }), [later, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  const [done, setDone] = useState<{ key: string; v: T }>();
  // eine Rechnung zur Zeit; eine begonnene läuft zu Ende (Review Strang AL: sonst bei dauernden Änderungen nie fertig)
  const runner = useRef<StepRunner>(undefined);
  runner.current ??= new StepRunner();
  useEffect(() => () => runner.current?.stop(), []);
  useEffect(() => {
    if (!later) return;
    if (steps) { runner.current!.run(steps, (v) => setDone({ key, v }), LATER_MS); return; }
    const t = setTimeout(() => setDone({ key, v: compute() }), LATER_MS);
    return () => clearTimeout(t);
  }, [later, key, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return now ? now.v : done?.key === key ? done.v : undefined;
}

export function InspectPanel({ usage, doc, hit, lintConfig, top, canInspect, canExport, ctx, pageId, fileName, onSelect, fileId, a11y, onA11yChange, annotations, canAnnotate, measuring, onStartMeasure, onAnnotationsChanged, onEdit, onAssignKeys, editNode, textEditing, overrides, onComponent, libraryInfo, selectionCount, styleEditing, onLintFix, codeInteract, onCodeInteract, sub: subProp, onCounts, onOpenVariables, onOpenStyles, alignBar, onCommand, onPresent, protoFocus, fonts, selectionRoots, selectionHits, onRecolor, mixed, onApplyAll, findings, onBindInstanceNumber, undoStep, spec, onCodeChat, onCodeExtract, onAnnotationCategories, motionSection }: Props) {
  // eingebaute Formate und Code-Ziele aus aktivierten Integrations-Plugins („t:<id>“, z. B. Fluent UI 2)
  const [tab, setTab] = useState<string>("css");
  const [targets, setTargets] = useState<CodeTarget[]>([]);
  const [targetOptions, setTargetOptions] = useState<Record<string, Record<string, string>>>({});
  useEffect(() => { if (canInspect) api.codeTargets(fileId).then(setTargets).catch(() => setTargets([])); }, [fileId, canInspect]);
  const target = tab.startsWith("t:") ? targets.find((t) => t.id === tab.slice(2)) : undefined;
  const optionsOf = (t: CodeTarget) => Object.fromEntries(t.options.map((o) => [o.key, targetOptions[t.id]?.[o.key] ?? o.default]));
  const [styling, setStyling] = useState<"tailwind" | "css">("tailwind");
  // Variablen zum Binden im Bearbeiten-Abschnitt (gespeichert wird der Wert im Standard-Mode); Farbmuster im Mode der Ebene
  const layerModeSel = onEdit && editNode ? inheritedModes(doc, editNode.id) : undefined;
  const layerModeKey = layerModeSel ? JSON.stringify(layerModeSel) : "";
  const colorVariables = useMemo(() => (onEdit ? bindVariables(doc, "color", layerModeSel ? { modes: layerModeSel } : {}).map((v) => ({ ...v, color: v.color! })) : undefined), [onEdit, doc.variables, doc.variableCollections, layerModeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Variablen-Modes an der Ebene: Collections mit mehreren Modes, die Farben steuern
  const modeCollections = useMemo(() => (onEdit ? colorModeCollections(doc).flatMap((id) => { const c = doc.variableCollections[id]; return c ? [{ id, name: c.name, defaultId: c.defaultModeId ?? c.modes[0]?.id, modes: selectableModes(doc, id).map((m) => ({ id: m.id, name: m.name })) }] : []; }).sort((a, b) => a.name.localeCompare(b.name)) : []), [onEdit, doc]);
  const numberVariables = useMemo(() => (onEdit ? bindVariables(doc, "number").map((v) => ({ ...v, value: v.value as number })) : undefined), [onEdit, doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const booleanVariables = useMemo(() => (onEdit ? bindVariables(doc, "boolean").map(({ value, ...v }) => ({ ...v, ...(typeof value === "boolean" ? { value } : {}) })) : undefined), [onEdit, doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dev Mode (Welle 14.1): Einheit (je Nutzer gemerkt), Kategorien der Annotationen und Filter
  const units = useUnitPrefs();
  const L = (v: number) => formatLength(v, units, { bare: true });
  const categories = useMemo(() => annotationCategories(doc), [doc.annotationCategories]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenCats = useHiddenCategories();
  const notes = useMemo(() => reactNotes(annotations, categories, hiddenCats), [annotations, categories, hiddenCats]);
  // Motion (Welle 16.4): animation am Element, @keyframes darunter
  const motion = useMemo(() => (hit ? motionCss(doc, hit.node) : undefined), [doc, hit]);
  const css = useMemo(() => (hit ? { ...nodeToCss(doc, hit.node, hit.parent ? { parent: hit.parent } : { isRoot: true }), ...motion?.props } : undefined), [doc, hit, motion]);
  // Code-Links (mit Prop-Zuordnung aus „Repo verbinden“) für echte Komponentennamen und Props
  const [codeLinks, setCodeLinks] = useState<Record<string, NonNullable<DevItem["code"]>>>({});
  useEffect(() => {
    if ((tab !== "react" && target?.id !== "fluent-ui" && !(hit && canPlay(doc, hit.node))) || !canInspect) return;
    let off = false;
    api.codeLinks(fileId).then((links) => { if (!off) setCodeLinks(links); }).catch(() => {});
    return () => { off = true; };
  }, [fileId, tab, canInspect, target?.id === "fluent-ui", hit && canPlay(doc, hit.node)]); // eslint-disable-line react-hooks/exhaustive-deps
  const code = useMemo(() => {
    if (!hit || tab !== "react" || !canInspect) return "";
    try { return generateReact(doc, hit.resolved, { styling, instances: "component", a11y: Object.fromEntries(a11y), notes, codeLinks: codeLinks as NonNullable<Parameters<typeof generateReact>[2]>["codeLinks"] }); }
    catch (e) { return `// ${(e as Error).message}`; }
  }, [doc, hit, tab, styling, canInspect, a11y, codeLinks, notes]);
  const native = useMemo(() => {
    if (!hit || !canInspect || (tab !== "swiftui" && tab !== "compose")) return "";
    try { return tab === "swiftui" ? swiftUISnippet(doc, hit.resolved.address) : composeSnippet(doc, hit.resolved.address); }
    catch (e) { return `// ${(e as Error).message}`; }
  }, [doc, hit, tab, canInspect]);
  // Fluent UI 2 rechnet im Browser (Live-Stand); externe Ziele liefert der Server
  const [remote, setRemote] = useState<{ key: string; text: string }>();
  const targetKey = target && hit ? `${target.id}:${hit.address}:${JSON.stringify(optionsOf(target))}` : "";
  const local = useMemo(() => {
    if (!hit || !canInspect || target?.id !== "fluent-ui" || !target.builtin) return undefined;
    try {
      const r = generateFluent(doc, hit.resolved, { i18n: optionsOf(target)["i18n"] === "off" ? "off" : "keys", codeLinks: codeLinks as NonNullable<Parameters<typeof generateReact>[2]>["codeLinks"] });
      return `${r.tsx}${r.warnings.length ? `\n// Hinweise:\n${r.warnings.map((w) => `// - ${w}`).join("\n")}\n` : ""}`;
    } catch (e) { return `// ${(e as Error).message}`; }
  }, [doc, hit, target, canInspect, targetOptions, codeLinks]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!target || local !== undefined || !hit || !targetKey) return;
    let off = false;
    api.query<string | { text?: string }>("generate_code", { fileId, nodeId: hit.address, target: target.id, options: optionsOf(target) })
      .then((r) => { if (!off) setRemote({ key: targetKey, text: typeof r === "string" ? r : r.text ?? JSON.stringify(r, null, 2) }); })
      .catch((e: Error) => { if (!off) setRemote({ key: targetKey, text: `// ${e.message}` }); });
    return () => { off = true; };
  }, [targetKey, local]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = tab === "css" ? (css ? convertCssUnits(cssComment(hit ? noteLines(annotations, hit.address, categories, hiddenCats, (v) => formatLength(v, units)) : []) + cssText(css) + (motion ? `\n\n${motionCssText(motion)}` : ""), units) : "") : tab === "react" ? convertCssUnits(code, units) : target ? local ?? (remote?.key === targetKey ? remote.text : "// wird erzeugt …") : native;
  // Kontrast immer im Zusammenhang des obersten Frames berechnen (Hintergründe von Geschwistern zählen mit)
  const frame = top ?? hit;
  // Instanzen aus Bibliotheken prüft die Bibliothek; auf Wunsch (im Browser gemerkt) doch einbeziehen
  const [withLibrary, setWithLibrary] = useState(() => { try { return localStorage.getItem("moqli.checks.library") === "1"; } catch { return false; } });
  const toggleLibrary = () => setWithLibrary((v) => { try { localStorage.setItem("moqli.checks.library", v ? "0" : "1"); } catch { /* ohne Speicher */ } return !v; });
  // Prüfungen über den ganzen Teilbaum (großer oberster Frame: ≈ 100 ms je Änderung) in einem nachrangigen Durchlauf
  // rechnen – die Änderung selbst erscheint und geht sofort raus, die Befunde folgen (docs/19, Einzeländerungen)
  const checkDoc = useDeferredValue(doc), checkFrame = useDeferredValue(frame), checkHit = useDeferredValue(hit);
  // sehr große Frames (Strang AI): die Prüfung (≈ 100–170 ms bei 8.000 Ebenen) in einer eigenen Aufgabe nach der Änderung,
  // sonst addierte sie sich zum nachrangigen Durchlauf zu einer langen Aufgabe; bis dahin stehen die vorigen Befunde
  const bigFrame = useMemo(() => !!checkFrame && largeTree(checkFrame.resolved), [checkFrame]);
  const a11yOpts = () => ({ annotations: Object.fromEntries(a11y), backdrop: backdropOf(checkDoc, checkFrame!.address.split(";")[0]!), includeLibrary: withLibrary });
  const report = useLaterMemo(
    () => (checkFrame ? checkAccessibility(checkDoc, checkFrame.resolved, a11yOpts()) : undefined),
    [checkDoc, checkFrame, a11y, withLibrary], checkFrame?.address ?? "", bigFrame,
    checkFrame ? () => accessibilitySteps(checkDoc, checkFrame.resolved, a11yOpts()) : undefined);
  const contrast = report?.contrast ?? [];
  const lint = useMemo(() => (checkHit && checkHit.node.type !== "text" && !checkHit.address.includes(";") ? lintTree(checkDoc, checkHit.resolved, lintConfig, { topLevel: ctx.children }) : []), [checkDoc, checkHit, lintConfig, ctx.children]);
  const expansion = useLaterMemo(() => (checkFrame ? checkTextExpansion(checkFrame.resolved) : []), [checkFrame], checkFrame?.address ?? "", bigFrame) ?? [];
  const folds = useFolds(onEdit && editNode ? "edit" : "view");
  const [ownSub] = useState<SubTab>(storedSub);
  const sub = subProp ?? ownSub;

  // Zähler für die Modusleiste (Prüfen, Prototyp): dieselben Regeln wie in den Abschnitten
  const counts = ((): InspectCounts => {
    if (!hit || !css) return { interactions: 0, problems: 0, errors: 0 };
    const nonText = hit.node.type !== "text";
    const a11yMain = report && nonText ? insideOf(hit, frame!, report.issues.filter((i) => i.rule !== "contrast" && i.severity !== "info")).length : 0;
    const contrastFail = hit.node.type === "text" ? (contrast.find((c) => c.address === hit.address)?.level === "fail" ? 1 : 0) : frame ? insideOf(hit, frame, contrast).filter((c) => c.level === "fail").length : 0;
    const lintMain = lint.filter((i) => i.severity !== "info").length;
    const l10nWarn = frame && nonText ? insideOf(hit, frame, expansion).filter((i) => i.severity === "warning").length : 0;
    // Fehler zählen vor (Kontrast unter AA, Barrierefreiheit, fehlende Komponenten); ohne Fehler die Warnungen
    const a11yErrors = report && nonText ? insideOf(hit, frame!, report.issues.filter((i) => i.rule !== "contrast" && i.severity === "error")).length : 0;
    const errors = a11yErrors + contrastFail + lint.filter((i) => i.severity === "error").length;
    return { interactions: (editNode ?? hit.node).prototype?.interactions?.length ?? 0, problems: errors || a11yMain + lintMain + l10nWarn || (findings ?? []).length, errors, a11yMain, contrastFail, lintMain, l10nWarn };
  })();
  useEffect(() => { onCounts?.(counts); }, [counts.interactions, counts.problems, counts.errors]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!hit || !css) {
    // Entwickeln: die Übersicht darunter sagt, was ohne Auswahl geht
    if (sub === "code") return null;
    // Entwerfen: Seite, lokale Variablen und Stile, Export der Seite (wie Figma UI3)
    if (sub === "design" && pageId) {
      return (
        <FoldProvider value={folds.state}>
          <div className="inspect">
            <PageInspector doc={doc} pageId={pageId} ctx={ctx} fileName={fileName} canExport={canExport} onEdit={onEdit} {...(onOpenVariables ? { onOpenVariables } : {})} {...(onOpenStyles ? { onOpenStyles } : {})} />
          </div>
        </FoldProvider>
      );
    }
    // Prototyp: Gerät und Hintergrund fürs Präsentieren, Abläufe der Seite (Welle 12.1)
    if (sub === "prototype" && pageId) {
      return (
        <FoldProvider value={folds.state}>
          <div className="inspect">
            <PrototypeOverview doc={doc} pageId={pageId} onEdit={onEdit} onSelect={onSelect} onPresent={onPresent} />
          </div>
        </FoldProvider>
      );
    }
    return (
      <div className="inspect empty">
        {/* Leertext je Arbeitsmodus: sagt, was man hier als Nächstes tun kann */}
        {sub === "prototype" ? (
          <p>Ebene oder Bildschirm auswählen, um Interaktionen festzulegen.</p>
        ) : sub === "checks" ? (
          <>
            <p>Bildschirm auswählen, um Kontrast, Barrierefreiheit und Textlänge zu prüfen.</p>
            <p className="hint">Befunde erscheinen auch auf der Zeichenfläche; der Knopf „Prüfen“ in der linken Leiste blendet sie ein und aus.</p>
            <PageCoverage doc={doc} pageId={pageId} {...(lintConfig?.libraries ? { libraries: lintConfig.libraries } : {})} />
          </>
        ) : (
          <>
            <p>Ebene auswählen, um Maße, Farben, Typografie und Code zu sehen.</p>
            <p className="hint">Klick wählt, ⌘/Strg-Klick wählt die tiefste Ebene, Doppelklick geht eine Ebene tiefer. Ein Klick auf den Namen eines Bildschirms wählt ihn. ⇧1 zeigt alles, ⇧2 die Auswahl.</p>
          </>
        )}
      </div>
    );
  }

  const n: Node = hit.node;
  const rel = top && top.address !== hit.address ? layerOrigin(hit.world, top.world) : undefined;
  // wie im Bearbeitungsmodus: Ursprung der Ebene, nicht der gedrehte Umriss (Nachlese)
  const origin = rel ?? layerOrigin(hit.world);
  const info = componentInfo(doc, n);
  const t = n.text;
  const al = n.autoLayout;

  const mode = onEdit && editNode ? "edit" : "view";
  const inInstance = hit.address.includes(";");
  const nonText = n.type !== "text";

  const { a11yMain = 0, contrastFail = 0, lintMain = 0, l10nWarn = 0, interactions } = counts;
  const own = findings ?? [];

  // Kurzfassungen für die Kopfzeilen
  const fx = n.effects.filter((e) => e.visible);
  const ownContrast = n.type === "text" ? contrast.find((c) => c.address === hit.address) : undefined;
  const item = a11y.get(hit.address);
  const a11ySummary = item ? (item.decorative ? "dekorativ" : [item.role, item.label].filter(Boolean).join(" · ") || "annotiert") : "keine Annotation";

  // eine Komponente für Design- und Code-Bereich (dieselbe Fold-ID, also auch derselbe Auf-/Zu-Zustand)
  const exportFold = (
    <ExportSection key={`export:${hit.address}:${JSON.stringify(hit.node.exportSettings ?? null)}`} hit={hit} doc={doc} ctx={ctx} pageId={pageId} fileName={fileName} {...(selectionHits ? { selection: selectionHits } : {})}
      {...(onEdit && !inInstance ? { onSave: (list: ExportSetting[]) => onEdit(hit.address, { exportSettings: list.length ? list : undefined }) } : {})} />
  );
  // Dev Mode (Welle 14.1): Einheitenwahl, Box-Modell und Annotationen – in Design und Entwickeln gleich
  const unitBar = <UnitSwitch prefs={units} />;
  const boxFold = (mode === "view" || sub === "code") && (
    <Fold id="box-model" title="Box-Modell" summary={`${L(n.size.x)} × ${L(n.size.y)}`}>
      {sub === "code" && unitBar}
      <BoxModelView box={boxModel(doc, n, hit.parent)} prefs={units} />
    </Fold>
  );
  const annotationsBody = (
    <AnnotationsSection key={`ann:${hit.address}`} fileId={fileId} address={hit.address} list={annotations} canEdit={canAnnotate} measuring={measuring}
      onStartMeasure={onStartMeasure} onChanged={onAnnotationsChanged} onSelect={onSelect} categories={categories} onCategories={onEdit ? onAnnotationCategories : undefined} />
  );
  const sections: Record<SubTab, ReactNode> = {
    design: <>
      {n.type === "spec" && n.spec && !inInstance && <Fold id="spec" title="Spec" summary={`${n.spec.markdown.length.toLocaleString("de-DE")} Zeichen`}>
        <SpecSection key={`spec:${hit.address}`} doc={doc} node={n} fileId={fileId} onJump={(id) => (spec ? spec.onJump(id) : onSelect(id))} canWrite={!!onEdit && !!spec?.canWrite} canDevelop={!!spec?.canDevelop}
          {...(onEdit && spec ? { onOpen: () => void spec.onOpen(n.id), onChange: (md: string) => spec.onSave(n.id, md) } : {})} />
      </Fold>}
      {onEdit && onComponent && <Fold id="component-edit" title={n.type === "instance" ? "Instanz" : "Komponente"} summary={info?.name}>
        <ComponentSection key={`comp:${hit.address}`} doc={doc} node={n} address={hit.address} multiple={selectionCount ?? 1} onAction={onComponent} {...(libraryInfo ? { libraryInfo } : {})} {...(lintConfig?.patterns ? { patterns: lintConfig.patterns } : {})} />
      </Fold>}
      {/* beim Bearbeiten direkt unter der Instanz: z. B. „Alle auf dieser Seite auswählen“ */}
      {onEdit && usage && <Fold id="component-usage" title="Verwendung">{usage}</Fold>}
      {onEdit && editNode && <>
        <PropertiesEditor key={`edit:${hit.address}`} node={editNode} colorVariables={colorVariables} numberVariables={numberVariables} alignBar={alignBar} {...(onCommand ? { onCommand } : {})}
          booleanVariables={booleanVariables} {...(undoStep ? { undoStep } : {})}
          onBindNumber={(field, id) => {
            const d = { ...doc, nodes: { ...doc.nodes, [editNode.id]: editNode } };
            const p = bindNumber(d, editNode.id, field, id);
            if (p) onEdit(hit.address, p);
            // Textfelder (Größe, Zeilenhöhe, Laufweite, Absatzabstand): Wert per Neusatz übernehmen (die Bindung bleibt)
            const v = id && TEXT_BIND_FIELDS.has(field) ? resolveVariableNumber(d, id) : undefined;
            const t = v !== undefined && textEditing ? fieldPatch(editNode, field, v)?.text : undefined;
            if (t && textEditing) {
              return textEditing.onChange(field === "paragraphSpacing"
                ? { block: { paragraphSpacing: t.paragraphSpacing || undefined }, keepBindings: true }
                : { style: { [field]: t.style[field as "fontSize"] }, keepBindings: true });
            }
          }}
          {...(onBindInstanceNumber && inInstance ? { onBindInstanceNumber: (field: NumberField, id: string | undefined) => onBindInstanceNumber(hit.address, field, id) } : {})}
          parent={editNode.parentId && !inInstance ? doc.nodes[editNode.parentId] : undefined}
          kids={() => Object.values(doc.nodes).filter((k) => k.parentId === editNode.id)} onChange={(patch) => onEdit(hit.address, patch)}
          onChangeOther={(id, patch) => onEdit(id, patch)}
          {...(overrides ? { overrides } : {})} {...(textEditing ? { text: textEditing } : {})} {...(styleEditing ? { styling: styleEditing } : {})} {...(mixed?.size && !inInstance ? { mixed } : {})} {...(onApplyAll && !inInstance ? { onApplyAll } : {})}
          {...(modeCollections.length && !inInstance ? { layerModes: { collections: modeCollections, inherited: inheritedModes(doc, editNode.parentId) } } : {})} />
      </>}

      {onEdit && onRecolor && selectionRoots && selectionHasColors(selectionRoots) && <Fold id="selection-colors" title="Farben der Auswahl">
        <SelectionColors key={selectionRoots.map((r) => r.address).join(",")} roots={selectionRoots} variables={colorVariables} onRecolor={onRecolor} />
      </Fold>}
      {/* Beim Bearbeiten stehen die Werte im Editor; die Lesefassung entfällt */}
      {mode === "view" && <>
      <Fold id="size" title="Maße" summary={`${L(n.size.x)} × ${L(n.size.y)}`}>
        {unitBar}
        <section>
          <div className="grid2">
            <label>B <code>{L(n.size.x)}</code></label><label>H <code>{L(n.size.y)}</code></label>
            <label>X <code>{L(origin.x)}</code></label><label>Y <code>{L(origin.y)}</code></label>
          </div>
          {rel && <div className="hint">X/Y relativ zu „{top!.node.name}“</div>}
          {n.cornerRadius !== undefined && <div className="prop">Radius <code>{Array.isArray(n.cornerRadius) ? n.cornerRadius.map(L).join(" / ") : L(n.cornerRadius)}</code></div>}
          {n.opacity < 1 && <div className="prop">Deckkraft <code>{Math.round(n.opacity * 100)} %</code></div>}
          {n.gridChild && hit.parent?.grid && (
            <div className="prop">Zelle im Grid <code>Zeile {n.gridChild.row + 1}{(n.gridChild.rowSpan ?? 1) > 1 ? `–${n.gridChild.row + n.gridChild.rowSpan!}` : ""}, Spalte {n.gridChild.column + 1}{(n.gridChild.columnSpan ?? 1) > 1 ? `–${n.gridChild.column + n.gridChild.columnSpan!}` : ""}</code></div>
          )}
        </section>
      </Fold>
      {boxFold}

      {info && !onComponent && <Fold id="component" title="Komponente" summary={info.name}>
        <section>
          <div className="prop"><code>{info.name}</code></div>
          {Object.entries(info.props).map(([k, v]) => <div key={k} className="prop">{k} <code>{v}</code></div>)}
        </section>
      </Fold>}
      {usage && !onEdit && <Fold id="component-usage" title="Verwendung">{usage}</Fold>}

      {al && <Fold id="auto-layout" title="Auto Layout" summary={`${al.direction === "horizontal" ? "→" : "↓"} ${al.primaryAlign === "space-between" ? "auto" : L(al.spacing)} · ${[al.padding.top, al.padding.right, al.padding.bottom, al.padding.left].map(L).join(" ")}`}>
        <section>
          <div className="prop">Richtung <code>{al.direction === "horizontal" ? "horizontal" : "vertikal"}</code></div>
          <div className="prop">Abstand <code>{al.primaryAlign === "space-between" ? "auto" : L(al.spacing)}</code></div>
          <div className="prop">Innenabstand <code>{[al.padding.top, al.padding.right, al.padding.bottom, al.padding.left].map(L).join(" ")}</code></div>
          <div className="prop">Ausrichtung <code>{al.primaryAlign} / {al.counterAlign}</code></div>
        </section>
      </Fold>}
      {!!n.layoutGrids?.length && <Fold id="layout-grids" title="Layout-Raster" summary={n.layoutGrids.length === 1 ? layoutGridSummary(n.layoutGrids[0]!) : `${n.layoutGrids.length} Raster`}>
        <section>
          {n.layoutGrids.map((g, i) => <div key={i} className="prop">{layoutGridSummary(g)}{g.visible ? "" : " (ausgeblendet)"}</div>)}
        </section>
      </Fold>}
      {n.grid && <Fold id="grid" title="Grid" summary={`${n.grid.columns.length} × ${n.grid.rows.length}`}>
        <section>
          <div className="prop">Spalten <code>{formatGridTracks(n.grid.columns)}</code></div>
          <div className="prop">Zeilen <code>{formatGridTracks(n.grid.rows)}</code></div>
          <div className="prop">Abstand <code>{L(n.grid.rowGap)} / {L(n.grid.columnGap)}</code></div>
          <div className="prop">Innenabstand <code>{[n.grid.padding.top, n.grid.padding.right, n.grid.padding.bottom, n.grid.padding.left].map(L).join(" ")}</code></div>
        </section>
      </Fold>}

      {t && <Fold id="type" title="Typografie" summary={`${t.style.fontFamily} ${t.style.fontStyle} ${L(t.style.fontSize)}`}>
        <section>
          <div className="prop"><code>{t.style.fontFamily} {t.style.fontStyle}</code></div>
          <div className="grid2">
            <label>Größe <code>{L(t.style.fontSize)}</code></label>
            <label>Gewicht <code>{t.style.fontWeight ?? 400}</code></label>
            <label>Zeile <code>{t.style.lineHeight.unit === "auto" ? (t.style.lineHeight.value && t.style.lineHeight.value !== 1 ? `auto × ${r2(t.style.lineHeight.value)}` : "auto") : (t.style.lineHeight.unit === "px" ? L(t.style.lineHeight.value) : `${r2(t.style.lineHeight.value)} %`)}</code></label>
            <label>Laufweite <code>{t.style.letterSpacing.unit === "px" ? L(t.style.letterSpacing.value) : `${r2(t.style.letterSpacing.value)} %`}</code></label>
          </div>
          <blockquote>{t.characters.slice(0, 300)}</blockquote>
        </section>
      </Fold>}

      {n.fills.length > 0 && <Fold id="fills" title={n.type === "text" ? "Textfarbe" : "Füllung"} summary={<PaintSummary paints={n.fills} />}>
        <section>{n.fills.map((p, i) => <PaintRow key={i} doc={doc} paint={p} />)}</section>
      </Fold>}
      {n.stroke && <Fold id="stroke" title="Kontur" summary={<PaintSummary paints={n.stroke.paints} prefix={formatLength(n.stroke.weight, units)} />}>
        <section>
          {n.stroke.paints.map((p, i) => <PaintRow key={i} doc={doc} paint={p} />)}
          <div className="prop"><code>{formatLength(n.stroke.weight, units)} · {n.stroke.align}{n.stroke.dashes ? " · gestrichelt" : ""}</code></div>
        </section>
      </Fold>}
      {fx.length > 0 && <Fold id="effects" title="Effekte" summary={effectsText(n.effects)}>
        <section>
          {fx.map((e, i) => (
            <div key={i} className="prop">
              {e.type === "drop-shadow" || e.type === "inner-shadow"
                ? <><Swatch color={e.color} /><code>{e.type === "drop-shadow" ? "Schatten" : "Innenschatten"} {r2(e.offset.x)} {r2(e.offset.y)} · {r2(e.radius)}</code></>
                : e.type === "noise" ? <><Swatch color={e.color} /><code>Rauschen {r2(e.size)} · {Math.round(e.density * 100)} %</code></>
                : e.type === "glass" ? <code>Glas {r2(e.frost)} · Brechung {Math.round(e.refraction * 100)} %</code>
                : <code>{e.type} {r2(e.radius)}{(e as BlurFx).progressive ? ` (von ${r2((e as BlurFx).progressive!.startRadius)})` : ""}</code>}
            </div>
          ))}
        </section>
      </Fold>}
      </>}

      <Fold id="annotations" title="Annotationen" summary={countText(annotations.filter((a) => a.address === hit.address || a.measureTo?.address === hit.address).length)}>
        {annotationsBody}
      </Fold>
      {canExport && exportFold}
    </>,

    prototype: <>
      {onEdit && editNode && <Fold id="prototype" title="Interaktionen" summary={countText(interactions)} onKeyDown={(e) => e.stopPropagation()}>
        <PrototypeSection key={`proto:${hit.address}`} doc={doc} node={editNode} onChange={(p) => onEdit(hit.address, p)} {...(protoFocus?.node === hit.address ? { focus: protoFocus } : {})}
          {...(inInstance ? { instance: { anchor: hit.address.split(";")[0]!, name: doc.nodes[hit.address.split(";")[0]!]?.name ?? "Instanz", overridden: !!overrides?.groups?.some((g) => g.id === "prototype"), ...(overrides?.onResetGroups ? { onReset: () => overrides.onResetGroups!(["prototype"]) } : {}) } } : {})} />
      </Fold>}
      {!onEdit && interactions > 0 && <Fold id="prototype" title="Interaktionen" summary={countText(interactions)}>
        <PrototypeSection key={`proto:${hit.address}`} doc={doc} node={n} onChange={() => {}} readOnly />
      </Fold>}
      {!(onEdit && editNode) && !interactions && <p className="hint pad">Keine Interaktionen an dieser Ebene.</p>}
      {motionSection && <Fold id="motion" title="Animation" summary={editNode?.motion || n.motion ? "animiert" : undefined} onKeyDown={(e) => e.stopPropagation()}>{motionSection}</Fold>}
    </>,

    checks: <>
      {own.length > 0 && <Fold id="own-findings" title="Befunde dieser Ebene" count={own.length} tone={own.some((f) => f.kind === "error") ? "danger" : "warning"}>
        <ul className="own-findings">{own.map((f, i) => <li key={i} className={f.kind}>{f.message}</li>)}</ul>
      </Fold>}
      {onEdit && editNode && report && <Fold id="a11y-hints" title="Hinweise zur Ebene">
        <A11yHints key={`hints:${hit.address}`} fileId={fileId} address={hit.address} node={n} item={item} canAnnotate={canInspect} onA11yChange={onA11yChange} onEdit={onEdit}
          issues={report.issues.filter((i) => i.address === hit.address)} contrast={contrast.find((c) => c.address === hit.address)} />
      </Fold>}
      {frame && <Fold id="contrast" title="Kontrast" summary={ownContrast ? `${ratioText(ownContrast.ratio)} · ${LEVEL[ownContrast.level].label}` : undefined} count={contrastFail} tone="danger">
        <ContrastSection hit={hit} frame={frame} results={contrast} onSelect={onSelect} />
      </Fold>}
      {frame && report && nonText && <Fold id="a11y-check" title="Barrierefreiheit prüfen" count={a11yMain} tone="danger">
        <CheckSection hit={hit} frame={frame} issues={report.issues.filter((i) => i.rule !== "contrast")} libraryInstances={report.libraryInstances} withLibrary={withLibrary} onToggleLibrary={toggleLibrary} onSelect={onSelect} fileId={fileId} pageId={pageId} canAnnotate={canInspect} a11y={a11y} onA11yChange={onA11yChange} />
      </Fold>}
      <Fold id="a11y" title="Semantik" summary={a11ySummary}>
        <A11ySection key={`a11y:${hit.address}`} fileId={fileId} address={hit.address} node={n} item={item} canEdit={canInspect} onChange={onA11yChange} />
      </Fold>
      {frame && report && hit.address === frame.address && <Fold id="focus" title="Fokusreihenfolge" summary={countText(report.focus.length)} defaultOpen={false}>
        <FocusOrderSection fileId={fileId} stops={report.focus} a11y={a11y} canEdit={canInspect} onA11yChange={onA11yChange} onSelect={onSelect} />
      </Fold>}
      {lint.length > 0 && <Fold id="lint" title="Design-Linter" count={lintMain} tone="warning" defaultOpen={false}>
        <LintSection issues={lint} onSelect={onSelect} {...(onLintFix ? { onFix: onLintFix } : {})} />
      </Fold>}
      {frame && nonText && <Fold id="l10n" title="Übersetzung" count={l10nWarn} tone="warning" defaultOpen={false}>
        <L10nSection hit={hit} frame={frame} issues={expansion} doc={doc} canExport={canInspect} onSelect={onSelect} {...(onAssignKeys ? { onAssignKeys } : {})} />
      </Fold>}
    </>,

    code: <>
      {!canInspect && <section className="hint">Code-Ansicht und Kopieren brauchen mindestens die Rolle „Entwickeln“.</section>}
      {canInspect && <Fold id="code" title="Code" summary={tab === "css" ? "CSS" : tab === "swiftui" ? "SwiftUI" : tab === "compose" ? "Jetpack Compose" : target ? target.name : `React · ${styling === "tailwind" ? "Tailwind" : "CSS-Module"}`}>
        <section className="code">
          <div className="tabs">
            <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)} aria-label="Code-Format">
              <Tab value="css">CSS</Tab>
              <Tab value="react">React</Tab>
              <Tab value="swiftui">SwiftUI</Tab>
              <Tab value="compose">Compose</Tab>
              {targets.map((t) => <Tab key={t.id} value={`t:${t.id}`}>{t.label}</Tab>)}
            </TabList>
            {tab === "react" && (
              <Select size="small" value={styling} onChange={(_, d) => setStyling(d.value as "tailwind" | "css")} aria-label="Styling">
                <option value="tailwind">Tailwind</option>
                <option value="css">CSS-Module</option>
              </Select>
            )}
            {target?.options.map((o) => (
              <Select key={o.key} size="small" value={optionsOf(target)[o.key]} aria-label={o.label}
                onChange={(_, d) => setTargetOptions((m) => ({ ...m, [target.id]: { ...m[target.id], [o.key]: d.value } }))}>
                {o.values.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
              </Select>
            ))}
            <Copy text={shown} iconOnly />
          </div>
          <pre>{shown}</pre>
        </section>
      </Fold>}
      {canInspect && hasCodeConnect(doc, n) && <Fold id="code-connect" title="Code Connect" summary={info?.name}>
        <CodeConnectSection doc={doc} node={n} fileId={fileId} tab={tab} canEdit={canInspect} />
      </Fold>}
      {canInspect && boxFold}
      {canInspect && <Fold id="annotations" title="Annotationen" summary={countText(annotations.filter((x) => x.address === hit.address || x.measureTo?.address === hit.address).length)}>
        {annotationsBody}
      </Fold>}
      {canInspect && canPlay(doc, n) && <Fold id="playground" title="Spielwiese" summary={info?.name}>
        <Playground key={`play:${hit.address}`} doc={doc} ctx={ctx} node={n} fonts={fonts} codeLinks={codeLinks as NonNullable<Parameters<typeof generateReact>[2]>["codeLinks"]} />
      </Fold>}
      {canExport && exportFold}
      {onCodeInteract && <Fold id="code-layer" title="Code-Ebene" summary={n.code ? "React-Komponente" : undefined} defaultOpen={!!n.code}>
        <CodeLayerSection key={`code:${hit.address}`} doc={doc} node={onEdit && editNode ? editNode : n} address={hit.address} interactive={codeInteract === hit.address} onInteract={onCodeInteract}
          {...(onEdit && editNode ? { onChange: (code: Node["code"]) => onEdit(hit.address, { code }) } : {})}
          {...(onEdit && editNode && onCodeChat && !hit.address.includes(";") ? { fileId, onChat: (msgs: NonNullable<Node["codeChat"]>) => onCodeChat(hit.address, msgs) } : {})}
          {...(onEdit && onCodeExtract && (n.code || n.type === "instance") ? { onExtract: () => onCodeExtract(hit.address) } : {})} />
      </Fold>}
    </>,
  };

  // nur Abschnitte, die es für diese Ebene gibt (leere Teilabschnitte zählen mit, das stört nicht)
  const present: Record<string, boolean> = {
    spec: n.type === "spec" && !inInstance, "component-edit": !!(onEdit && onComponent), component: !!info && !onComponent && mode === "view",
    "edit-layer": mode === "edit", "edit-position": mode === "edit" && !inInstance, "edit-layout": mode === "edit", "edit-appearance": mode === "edit", "edit-text": mode === "edit" && !!t && !!textEditing, "edit-fills": mode === "edit",
    "edit-stroke": mode === "edit" && nonText, "edit-effects": mode === "edit", "selection-colors": !!(onEdit && onRecolor && selectionRoots && selectionHasColors(selectionRoots)),
    size: mode === "view", "box-model": mode === "view" || (sub === "code" && canInspect), annotations: sub !== "code" || canInspect, "auto-layout": mode === "view" && !!al, grid: mode === "view" && !!n.grid, type: mode === "view" && !!t,
    fills: mode === "view" && n.fills.length > 0, stroke: mode === "view" && !!n.stroke, effects: mode === "view" && fx.length > 0, prototype: interactions > 0 || (mode === "edit" && !inInstance),
    "own-findings": own.length > 0, "a11y-hints": mode === "edit", "a11y-check": nonText, focus: !!frame && hit.address === frame.address, lint: lint.length > 0, l10n: nonText,
    code: canInspect, playground: canInspect && canPlay(doc, n), export: canExport, "code-layer": !!onCodeInteract,
  };
  const ids = FOLD_IDS[sub].filter((id) => present[id] ?? true);
  const defaultOf = (id: string) => (id === "code-layer" ? !!n.code : !CLOSED.has(id));
  const anyOpen = ids.some((id) => isOpen(folds.state, id, defaultOf(id)));
  return (
    <FoldProvider value={folds.state}>
    <div className="inspect">
      <header className="inspect-head">
        <div className="inspect-title">
          <div className="type">{onEdit && (selectionCount ?? 1) > 1 ? `${selectionCount} Ebenen ausgewählt` : n.type}</div>
          <h2 title={n.name}>{n.name}</h2>
          {onEdit && (selectionCount ?? 1) > 1 && <div className="hint">Werte von „{n.name}“; Änderungen gelten für alle {selectionCount} Ebenen</div>}
          {inInstance && <div className="hint" title={hit.address}>in Instanz „{doc.nodes[hit.address.split(";")[0]!]?.name ?? hit.address.split(";")[0]}“</div>}
        </div>
        {ids.length > 1 && <Button size="small" appearance="transparent" className="fold-all" title={anyOpen ? "Alle Abschnitte zuklappen" : "Alle Abschnitte aufklappen"}
          icon={anyOpen ? <ChevronUpRegular /> : <ChevronDownRegular />} aria-label={anyOpen ? "Alle zuklappen" : "Alle aufklappen"} onClick={() => folds.setAll(ids, !anyOpen)} />}
      </header>
      <div className="inspect-body" aria-label={SUB_LABEL[sub]} role="region">{sections[sub]}</div>
    </div>
    </FoldProvider>
  );
}

export type SubTab = "design" | "prototype" | "checks" | "code";
export interface InspectCounts { interactions: number; problems: number; errors: number; a11yMain?: number; contrastFail?: number; lintMain?: number; l10nWarn?: number }
const SUB_LABEL: Record<SubTab, string> = { design: "Design", prototype: "Prototyp", checks: "Prüfen", code: "Entwickeln" };
/** gemerkter Bereich bzw. Arbeitsmodus (je Browser) */
export function storedSub(): SubTab { try { const v = localStorage.getItem(SUB_KEY); return v && v in FOLD_IDS ? v as SubTab : "design"; } catch { return "design"; } }
export function storeSub(v: SubTab) { try { localStorage.setItem(SUB_KEY, v); } catch { /* ohne Speicher */ } }
const SUB_KEY = "moqli.inspect.tab";
const FOLD_IDS: Record<SubTab, string[]> = {
  design: ["component-edit", "edit-layer", "edit-position", "edit-layout", "edit-appearance", "edit-text", "edit-fills", "edit-stroke", "edit-effects", "selection-colors", "size", "box-model", "component", "auto-layout", "grid", "type", "fills", "stroke", "effects", "annotations", "export"],
  prototype: ["prototype"],
  checks: ["own-findings", "a11y-hints", "contrast", "a11y-check", "a11y", "focus", "lint", "l10n"],
  code: ["code", "code-connect", "box-model", "annotations", "playground", "export", "code-layer"],
};
const CLOSED = new Set(["focus", "l10n", "lint"]);

const countText = (k: number) => (k ? String(k) : "");

/** Befunde, deren Rahmen (relativ zum obersten Frame) in der Auswahl liegt */
function insideOf<T extends { bounds: { x: number; y: number; w: number; h: number } }>(hit: Hit, frame: Hit, list: T[]): T[] {
  const ox = hit.bounds.x - frame.bounds.x, oy = hit.bounds.y - frame.bounds.y;
  return list.filter((r) => r.bounds.x >= ox - 0.5 && r.bounds.y >= oy - 0.5 && r.bounds.x + r.bounds.w <= ox + hit.bounds.w + 0.5 && r.bounds.y + r.bounds.h <= oy + hit.bounds.h + 0.5);
}

const LEVEL: Record<ContrastResult["level"], { label: string; color: "success" | "warning" | "danger" }> = {
  AAA: { label: "AAA", color: "success" }, AA: { label: "AA", color: "warning" }, fail: { label: "unter AA", color: "danger" },
};
const ratioText = (r: number) => `${r.toFixed(2).replace(".", ",")} : 1`;

/** Kontrast des gewählten Textes oder Übersicht aller Texte im gewählten Bereich. */
function ContrastSection({ hit, frame, results, onSelect }: { hit: Hit; frame: Hit; results: ContrastResult[]; onSelect(address: string): void }) {
  const [all, setAll] = useState(false);
  if (hit.node.type === "text") {
    const r = results.find((x) => x.address === hit.address);
    if (!r) return null;
    return (
      <section className="contrast">
        <h3>Kontrast</h3>
        <div className="contrast-sample" style={{ background: colorToCss(r.background), color: colorToCss(r.foreground) }}>Aa</div>
        <div className="prop"><strong>{ratioText(r.ratio)}</strong> <Badge size="small" appearance="tint" color={LEVEL[r.level].color}>{LEVEL[r.level].label}</Badge></div>
        <div className="prop hint">Mindestens {String(r.required).replace(".", ",")} : 1 ({r.large ? "großer Text" : "normaler Text"}) · APCA Lc {Math.round(r.apca)}</div>
        <div className="prop"><Swatch color={r.foreground} /><code>{colorToCss(r.foreground)}</code> auf <Swatch color={r.background} /><code>{colorToCss(r.background)}</code></div>
        {r.uncertain && <div className="hint">Näherung: {r.uncertain.join("; ")}.</div>}
      </section>
    );
  }
  // Texte innerhalb der Auswahl (Rahmen relativ zum obersten Frame)
  const inside = insideOf(hit, frame, results);
  if (!inside.length) return null;
  const failing = inside.filter((r) => r.level === "fail").sort((a, b) => a.ratio - b.ratio);
  const list = all ? [...inside].sort((a, b) => a.ratio - b.ratio) : failing;
  return (
    <section className="contrast">
      <h3>Kontrast</h3>
      <div className="prop">
        {inside.length} Texte · {failing.length
          ? <Badge size="small" appearance="tint" color="danger">{failing.length} unter AA</Badge>
          : <Badge size="small" appearance="tint" color="success">alle mindestens AA</Badge>}
      </div>
      {list.length > 0 && (
        <ul className="contrast-list">
          {list.slice(0, 50).map((r) => (
            <li key={r.address}>
              <button type="button" onClick={() => onSelect(r.address)} title={r.uncertain?.join("; ")}>
                <span className="contrast-chip" style={{ background: colorToCss(r.background), color: colorToCss(r.foreground) }}>Aa</span>
                <span className="name">{r.text || r.name}</span>
                <code>{r.ratio.toFixed(2).replace(".", ",")}</code>
                {r.uncertain && <span className="hint" aria-label="Näherung">≈</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failing.length < inside.length && <Button size="small" appearance="transparent" onClick={() => setAll(!all)}>{all ? "Nur Probleme zeigen" : "Alle Texte zeigen"}</Button>}
    </section>
  );
}

const ROLE_LABEL: Partial<Record<A11yRole, string>> = {
  button: "Schaltfläche", link: "Link", heading: "Überschrift", img: "Bild", textbox: "Eingabefeld", searchbox: "Suchfeld",
  checkbox: "Kontrollkästchen", radio: "Optionsfeld", switch: "Schalter", combobox: "Auswahlliste", slider: "Schieberegler",
  tab: "Reiter", tablist: "Reiterleiste", tabpanel: "Reiterinhalt", dialog: "Dialog", alert: "Warnung", status: "Statusmeldung",
  list: "Liste", listitem: "Listeneintrag", menu: "Menü", menuitem: "Menüeintrag", navigation: "Navigation (Landmark)",
  main: "Hauptinhalt (Landmark)", banner: "Kopfbereich (Landmark)", contentinfo: "Fußbereich (Landmark)",
  complementary: "Ergänzung (Landmark)", region: "Bereich (Landmark)", search: "Suche (Landmark)", form: "Formular", none: "keine (nur Darstellung)",
};

/** Barrierefreiheits-Annotation einer Ebene: Rolle, Name, Fokusreihenfolge … – fließt in generate_code. */
function A11ySection({ fileId, address, node, item, canEdit, onChange }: { fileId: string; address: string; node: Node; item: A11yItem | undefined; canEdit: boolean; onChange(item: A11yItem | null, address: string): void }) {
  const [edit, setEdit] = useState(false);
  const [a, setA] = useState<A11yAnnotation>(() => pick(item));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<A11yAnnotation>) => setA((x) => ({ ...x, ...p }));
  const save = async (value: A11yAnnotation | null) => {
    setBusy(true);
    try {
      const r = await api.setA11y(fileId, address, value);
      onChange(r, address);
      setEdit(false);
      notify(r ? "Annotation gespeichert" : "Annotation entfernt", "success");
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };

  if (!edit) {
    if (!item && !canEdit) return null;
    return (
      <section className="a11y">
        <h3>Barrierefreiheit</h3>
        {item ? (
          <>
            {item.decorative && <div className="prop">dekorativ (für Screenreader ausgeblendet)</div>}
            {item.role && <div className="prop">Rolle <code>{item.role === "heading" ? `heading h${item.level ?? 2}` : item.role}</code></div>}
            {item.label && <div className="prop">Name <code>{item.label}</code></div>}
            {item.description && <div className="prop">Beschreibung <code>{item.description}</code></div>}
            {item.order !== undefined && <div className="prop">Fokusreihenfolge <code>{item.order}</code></div>}
            {item.note && <div className="hint">{item.note}</div>}
          </>
        ) : <div className="hint">Keine Annotation. Rolle, Namen und Fokusreihenfolge festlegen – erzeugter Code nutzt sie.</div>}
        {canEdit && <Button size="small" onClick={() => { setA(pick(item)); setEdit(true); }}>{item ? "Bearbeiten" : "Annotieren"}</Button>}
      </section>
    );
  }

  const isGraphic = node.type === "vector" || node.type === "boolean" || node.type === "star" || node.type === "polygon" || node.type === "line" || node.fills.some((f) => f.type === "image");
  return (
    <section className="a11y">
      <h3>Barrierefreiheit</h3>
      <form className="a11y-form" onSubmit={(e) => { e.preventDefault(); void save(a); }}>
        <Checkbox label="Dekorativ (ausblenden)" checked={!!a.decorative} onChange={(_, d) => set({ decorative: !!d.checked })} />
        {!a.decorative && <>
          <Field label="Rolle" size="small">
            <Select size="small" value={a.role ?? ""} onChange={(_, d) => set({ role: (d.value || undefined) as A11yRole | undefined })}>
              <option value="">automatisch</option>
              {A11Y_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
            </Select>
          </Field>
          {a.role === "heading" && (
            <Field label="Ebene" size="small">
              <Select size="small" value={String(a.level ?? 2)} onChange={(_, d) => set({ level: Number(d.value) })}>
                {[1, 2, 3, 4, 5, 6].map((l) => <option key={l} value={l}>h{l}</option>)}
              </Select>
            </Field>
          )}
          <Field label={isGraphic || a.role === "img" ? "Alternativtext" : "Zugänglicher Name"} size="small" hint={node.type === "text" ? "Leer lassen, wenn der sichtbare Text passt." : undefined}>
            <Input size="small" value={a.label ?? ""} onChange={(_, d) => set({ label: d.value || undefined })} />
          </Field>
          <Field label="Beschreibung" size="small">
            <Input size="small" value={a.description ?? ""} onChange={(_, d) => set({ description: d.value || undefined })} />
          </Field>
          <Field label="Fokusreihenfolge" size="small">
            <SpinButton size="small" min={1} max={9999} value={a.order ?? null} onChange={(_, d) => { const v = d.value ?? (d.displayValue ? Number(d.displayValue) : undefined); set({ order: v && Number.isFinite(v) ? v : undefined }); }} />
          </Field>
        </>}
        <Field label="Hinweis an die Entwicklung" size="small">
          <Textarea size="small" resize="vertical" placeholder="z. B. Esc schließt, Pfeiltasten wechseln Reiter" value={a.note ?? ""} onChange={(_, d) => set({ note: d.value || undefined })} />
        </Field>
        <div className="row">
          <Button size="small" appearance="primary" type="submit" disabled={busy}>Speichern</Button>
          <Button size="small" onClick={() => setEdit(false)} disabled={busy}>Abbrechen</Button>
          {item && <Button size="small" appearance="subtle" onClick={() => void save(null)} disabled={busy}>Entfernen</Button>}
        </div>
      </form>
    </section>
  );
}

function pick(i: A11yItem | undefined): A11yAnnotation {
  if (!i) return {};
  const { address: _a, updatedAt: _u, updatedBy: _b, updatedVia: _v, ...rest } = i;
  return rest;
}

const RULE_LABEL: Record<A11yIssue["rule"], string> = {
  contrast: "Kontrast", "non-text-contrast": "Nicht-Text-Kontrast", "target-size": "Zielgröße", "missing-name": "Fehlender Name", "missing-alt": "Alternativtext",
  "heading-order": "Überschriften", "focus-order": "Fokusreihenfolge",
};

/** Prüfbefunde (ohne Kontrast) für die gewählte Ebene und alles darin. */
function CheckSection({ hit, frame, issues, libraryInstances, withLibrary, onToggleLibrary, onSelect, fileId, pageId, canAnnotate, a11y, onA11yChange }: { hit: Hit; frame: Hit; issues: A11yIssue[]; libraryInstances: number; withLibrary: boolean; onToggleLibrary(): void; onSelect(address: string): void; fileId: string; pageId: string; canAnnotate: boolean; a11y: Map<string, A11yItem>; onA11yChange(item: A11yItem | null, address: string): void }) {
  const [showInfo, setShowInfo] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const inside = useMemo(() => insideOf(hit, frame, issues).map((i) => ({ ...i, message: `${i.message}${i.wcag ? ` (WCAG ${i.wcag})` : ""}` })), [hit, frame, issues]);
  const infos = inside.filter((i) => i.severity === "info").length;
  return (
    <section className="contrast">
      <h3>Barrierefreiheit prüfen</h3>
      <div className="prop"><CheckSummaryBadges issues={inside} showInfo={showInfo} /></div>
      <CheckGroups issues={inside} labels={RULE_LABEL} showInfo={showInfo} onSelect={onSelect} />
      {infos > 0 && <Button size="small" appearance="transparent" onClick={() => setShowInfo(!showInfo)}>{showInfo ? "Hinweise ausblenden" : "Hinweise zeigen"}</Button>}
      {(libraryInstances > 0 || withLibrary) && (
        <p className="hint">
          {withLibrary ? "Instanzen aus Bibliotheken werden mitgeprüft. " : `${libraryInstances} ${libraryInstances === 1 ? "Instanz" : "Instanzen"} aus Bibliotheken: Zielgröße und Innenleben prüft die Bibliothek, hier nur Name und Kontrast. `}
          <Button size="small" appearance="transparent" onClick={onToggleLibrary}>{withLibrary ? "Bibliotheken ausnehmen" : "Doch mitprüfen"}</Button>
        </p>
      )}
      <div className="row">
        {canAnnotate && <Button size="small" onClick={() => setSuggest(true)}>Namen und Rollen vorschlagen …</Button>}
        <Button size="small" appearance="subtle" onClick={() => window.open(api.a11yReportUrl(fileId, pageId), "_blank", "noopener")}>Abnahmebericht</Button>
      </div>
      <p className="hint">Erkennt Bedienelemente an Annotationen und an Namen wie „Button“ oder „Checkbox“. Details im Tooltip.</p>
      {suggest && <SuggestDialog fileId={fileId} nodeId={hit.address} frameName={hit.node.name} a11y={a11y} onA11yChange={onA11yChange} onSelect={onSelect} onClose={() => setSuggest(false)} />}
    </section>
  );
}

/** Textlängen bei Übersetzung und Text-Export für die gewählte Ebene. */
function L10nSection({ hit, frame, issues, doc, canExport, onSelect, onAssignKeys }: { hit: Hit; frame: Hit; issues: ExpansionIssue[]; doc: MoqliDocument; canExport: boolean; onSelect(address: string): void; onAssignKeys?(keys: [string, string][]): void }) {
  const inside = insideOf(hit, frame, issues);
  const warn = inside.filter((i) => i.severity === "warning");
  const exportStrings = (pseudo: boolean) => {
    const list = extractStrings(doc, hit.resolved);
    const data = pseudo ? Object.fromEntries(list.map((e) => [e.key, pseudoLocalize(e.text)])) : Object.fromEntries(list.map((e) => [e.key, e.text]));
    download(`${safeName(hit.node.name)}${pseudo ? ".pseudo" : ""}.json`, JSON.stringify(data, null, 2) + "\n", "application/json");
  };
  // Vorgeschlagene Schlüssel festschreiben (in Instanzen an der Komponente bzw. als Override der Instanz)
  const strings = useMemo(() => extractStrings(doc, hit.resolved), [doc, hit.resolved]);
  const open = strings.filter((s) => !s.explicit && isTranslatable(s.text));
  const fixedCount = strings.filter((s) => s.explicit).length;
  return (
    <section className="contrast">
      <h3>Übersetzung</h3>
      {strings.length > 0 && <p className="small muted">{fixedCount} von {strings.length} Texten mit festem Schlüssel</p>}
      {onAssignKeys && open.length > 0 && (
        <div className="export-row">
          <Button size="small" title="Vorgeschlagene Schlüssel (Frame.Pfad.Ebene) an den Textebenen speichern" onClick={() => onAssignKeys(open.map((s) => [s.address, s.key]))}>
            Schlüssel festlegen ({open.length})
          </Button>
        </div>
      )}
      <div className="prop">
        {warn.length
          ? <Badge size="small" appearance="tint" color="warning">{warn.length} {warn.length === 1 ? "Text läuft" : "Texte laufen"} vermutlich über</Badge>
          : <Badge size="small" appearance="tint" color="success">Texte haben Reserve</Badge>}
      </div>
      {warn.length > 0 && (
        <ul className="contrast-list">
          {warn.slice(0, 50).map((i) => (
            <li key={i.address}><button type="button" onClick={() => onSelect(i.address)} title={i.message}><span className="name">{i.text}</span><code>+{Math.round(i.expansion * 100)} %</code></button></li>
          ))}
        </ul>
      )}
      {canExport && (
        <div className="export-row">
          <Button size="small" icon={<ArrowDownloadRegular />} onClick={() => exportStrings(false)}>Texte (JSON)</Button>
          <Button size="small" icon={<ArrowDownloadRegular />} onClick={() => exportStrings(true)}>Pseudo</Button>
        </div>
      )}
      <p className="hint">Schätzung nach Textlänge (kurz +100 %, lang +30 %) gegen den Platz im Layout.</p>
    </section>
  );
}

const LINT_LABEL: Record<LintIssue["rule"], string> = {
  "missing-component": "Komponente fehlt", "hardcoded-color": "Ohne Token", "detached-instance": "Getrennt", "default-name": "Standardname", "off-grid": "Raster", "empty-frame": "Leer", "hidden-layer": "Ausgeblendet", "unlinked-style": "Stil", "deprecated": "Veraltet", "font-not-allowed": "Schrift", "foreign-component": "Fremde Komponente", "pattern": "Pattern-Regel", "frame-overlap": "Überlappung", "stale-binding": "Wert veraltet",
};

/** Sammelkorrektur nur für Vorschläge ohne Risiko (nichts wird gelöscht oder ersetzt) */
const SAFE_FIX = new Set<LintFix["kind"]>(["bind-variable", "apply-style", "snap-grid", "rename", "sync-bindings"]);

function LintSection({ issues, onSelect, onFix }: { issues: LintIssue[]; onSelect(address: string): void; onFix?(items: { address: string; fix: LintFix }[]): void }) {
  const [all, setAll] = useState(false);
  const main = issues.filter((i) => i.severity !== "info");
  const list = all ? issues : main;
  const safe = list.filter((i) => i.fixes?.[0] && SAFE_FIX.has(i.fixes[0].kind));
  const safeOf = (items: LintIssue[]) => items.filter((i) => i.fixes?.[0] && SAFE_FIX.has(i.fixes[0].kind));
  return (
    <section className="contrast">
      <h3>Design-Linter</h3>
      <div className="prop"><CheckSummaryBadges issues={issues} showInfo={all} /></div>
      <CheckGroups issues={issues} labels={LINT_LABEL} showInfo={all} onSelect={onSelect}
        {...(onFix ? {
          // Gleichnamige Ebenen: der erste Vorschlag für alle; mehrere Vorschläge nur bei einer einzelnen Ebene
          entryAction: (items: LintIssue[]) => {
            const i = items[0]!;
            if (!i.fixes) return null;
            if (items.length > 1) { const s = safeOf(items); return s.length ? <Button size="small" appearance="subtle" className="lint-fix" title={`${i.fixes[0]!.label} (${s.length}×)`} onClick={() => onFix(s.map((x) => ({ address: x.address, fix: x.fixes![0]! })))}>Beheben</Button> : null; }
            return i.fixes.length === 1
              ? <Button size="small" appearance="subtle" className="lint-fix" title={i.fixes[0]!.label} onClick={() => onFix([{ address: i.address, fix: i.fixes![0]! }])}>Beheben</Button>
              : (
                <Menu>
                  <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="lint-fix" title={i.message}>Beheben …</Button></MenuTrigger>
                  <MenuPopover><MenuList>{i.fixes.map((f, j) => <MenuItem key={j} onClick={() => onFix([{ address: i.address, fix: f }])}>{f.label}</MenuItem>)}</MenuList></MenuPopover>
                </Menu>
              );
          },
        } : {})} />
      {onFix && safe.length > 1 && <Button size="small" onClick={() => onFix(safe.map((i) => ({ address: i.address, fix: i.fixes![0]! })))} title="Binden, Stile anwenden, ins Raster runden, umbenennen, gebundene Werte abgleichen – Löschen und Ersetzen bleiben Einzelentscheidungen">{safe.length} Vorschläge übernehmen</Button>}
      {issues.length > main.length && <Button size="small" appearance="transparent" onClick={() => setAll(!all)}>{all ? "Hinweise ausblenden" : "Hinweise zeigen"}</Button>}
    </section>
  );
}
