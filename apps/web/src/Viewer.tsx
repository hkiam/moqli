import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { FIGMA_IMPORTER_REVISION, componentLibrary, adaptiveChanges, instanceTextsFrom, screenVersions, adaptiveOptions, sizeClassFor, contentChanged, screenOf, versionCounterparts, withImagesFrom, assignTextKey, documentLanguages, fitVariantSet, variantCounterparts, pushOverridesToMain, flowMap, svgToVector, mapVector, shapeToVector, convertibleToVector, type VectorPath, renameVariantProp, addVariantProp, nextVariantName, followComponent, applyStyle, instanceRootFields, selectableModes, fillSlot, findSlotFrame, layoutSlot, slotContent, slotDefs, touchedSlots, buildChildIndex as childIndexOf, deprecatedUsage, replaceDeprecated, importFromLibrary, pendingVariant, instanceAt, flowInsertBefore, libraryPrefix, libraryUsage, linkFigmaLibrary, refreshFromLibrary, swapLibrary, detachEditedBindings, numberBindingChanges, booleanBindingChanges, bindFont, byCollectionAndPosition, defaultModes, responsivePatch, fontStylePatch, resolveVariableString, overrideBindingChanges, bindOverrideNumber, type NumberField, instanceTextAddresses, type FontField, type BreakpointEdit, type LibraryConflict, type LibraryImport, type LibrarySnapshot, detachEditedStyles, styleChanges, styleFromNode, styleTypeOf, STYLE_KIND_LABEL, textStyleValues, unlinkStyle, type Style, type StyleKind, boundTextAddresses, buildChildIndex, colorModeCollections, combineAsVariants, createComponent, createMultipleComponents, addVariantFromMenu, resetOverrideGroup, overriddenGroups, rootOverrideFields, rootOverrideGroups, resetRootOverrideGroups, type OverrideGroupId, createInstance, detachInstance, instanceInPlace, newPropDef, pageOf, propHolder, removePropDef, setInstanceProp, swapInstance, type ComponentEdit, styleAt, type TextStyle, type ModeSelection, type MoqliDocument, type Node, transitionBindingChanges, resolveVariableColor, sameStyleValues, variableChangeFilter, type VariableFilter, type LibraryRefreshSkip, type PartialDocument, type FindOptions } from "@moqli/model";
import { createContext, disposeContext, imageSize, renderToPng, type RenderContext } from "@moqli/render";
import { cropRect, cropTransform, fillRect, type CropRect } from "./imagecrop.ts";
import { NoAccess } from "./NoAccess.tsx";
import { api, ApiError, can, ROLE_LABEL, type A11yItem, type Agent, DEV_STATUS_LABEL, type DevItem, type DevStatus, type Annotation, type Comment, type FileMeta, type Proposal, type ProposalPlan } from "./api.ts";
import { LOCAL, LiveSession, type SyncState } from "./livesync.ts";
import { beside, CONTAINER, dirtyTops, duplicate, editFields, fixedAfterResize, invert, isLineTool, lastPosition, mixedKeys, movedTransform, multiEditPatch, newId, newLine, newShape, normalizeDeg, parentHandedness, ROTATE_COMMANDS, autoEditAllowed, fileNodeCount, liveChildIndex, patchChildIndex, resized, rotationOf, SHAPE_NAME, withRotation, type CanvasTool, type DrawTool, type Handle } from "./editing.ts";
import { instancesOf } from "./componentrefs.ts";
import { hasPage, isMotionMime, resolveTree, setColorProfile, type ColorProfile, type InstanceOverride } from "@moqli/model";
import { annotationCategories } from "@moqli/model";
import { writeAnnotationCategories } from "./annotationcats.ts";
import { annotationShown, useHiddenCategories } from "./annfilter.ts";
import { setUnitUser } from "./devunits.ts";
import { displaySupportsP3, PROFILE_LABEL } from "./colorprofile.ts";
import { dataBindingPatch, dataOps, writeDataToYDoc, type DataBinding, OpError } from "@moqli/model";
import { createBreakpointCollection, canRotate, DEVICE_GROUP_LABEL, DEVICE_PROFILES, deviceProfile, deviceSize, addPaths, alignDeltas, between, betweenN, childrenOf, multiply, clearOverrides, gridCellAt, gridExtent, gridGeometry, constrain, distributeDeltas, tidyDeltas, smartSpacing, reorderDeltas, inFlow, layoutInstance, resizeInstance, type AlignMode, type ConstraintResult, type DistributeAxis, colorBindingChanges, deleteNodes, findByAddress, insertNodes, upsertNodes, instancePatch, overridablePatch, overrideCount, overridesAt, reflow, toggleInstanceFlag, setNodeFields, setOverride, setTableEntries, splitAddress, updateNodes, sortPositions, type AutoLayout, type Matrix, type Op, type VectorAnchor } from "@moqli/model";
import { useOverlapNotice } from "./overlapwatch.ts";
import { VariablesDialog, type VariableWrite } from "./VariablesDialog.tsx";
import { ColorStudio } from "./ColorStudio.tsx";
import { FeedbackDialog } from "./FeedbackDialog.tsx";
import { ToolRail, type RailItem } from "./ToolRail.tsx";
import { setFeedbackSource } from "./feedback.ts";
import { StyleFieldEditor, StylesDialog, type StyleWrite } from "./StylesDialog.tsx";
import { sortStyles } from "./styletree.ts";
import { deepestHitAt, fillWithVariable, styleKindFor, textStyleChange } from "./stylepick.ts";
import { figmaCopies, LibrariesDialog } from "./LibrariesDialog.tsx";
import { LibraryUpdatesDialog, type UpdateTarget } from "./LibraryUpdatesDialog.tsx";
import { laterVersion, rememberLater, showUpdateHint } from "./libupdates.ts";
import { ImportReportDialog } from "./ImportReportDialog.tsx";
import { groupImportReport, hasImportReport, importNotice } from "./importreport.ts";
import { arcField, FULL_ARC, type Arc } from "./arcedit.ts";
import { FileExportDialog } from "./FileExportDialog.tsx";
import { AssetList } from "./AssetList.tsx";
import { WholeFileFrames } from "./wholefileframes.ts";
import { deletedPatternSources, deletedSourcesText, mayBePatternSource, mergedPatternSources, useWholeFilePatterns } from "./wholefilepatterns.ts";
import { FramesPdfDialog } from "./FramesPdfDialog.tsx";
import { MotionExportDialog } from "./MotionExport.tsx";
import { selectionCss } from "./copycss.ts";
import { FontsDialog, useFontReport } from "./FontsDialog.tsx";
import { lineHeightPx, styleName } from "@moqli/text";
import { fontService } from "./fonts.ts";
import { newText, textFields, type TextChange } from "./textedit.ts";
import { ZoomMenu } from "./ZoomMenu.tsx";
import { editorPrefs, setEditorPrefs, useEditorPrefs } from "./editorprefs.ts";
import { keyboardLayoutMenu, useDetectedLayout } from "./keyboardlayoutsync.ts";
import { useTextOnPath } from "./useTextOnPath.ts";
import { scaleTextPath } from "./textpath-tool.ts";
import { TEXT_COMMANDS, TextEditor, type TextCommand, type TextShortcut } from "./TextEditor.tsx";
import { textCommandChange, normalizeLink } from "./textcommands.ts";
import { currentFrame, frameOrder, hideOthersPatch, invertSelection, isPageDivider, layersAt, loadPageViews, opacityFromDigit, packOffsets, restorableSelection, roundedPatch, savePageViews, siblingStep, stepIn, stepPage, swapFillStroke, type PageView } from "./navigation.ts";
import { beginEditStep, type EditStep } from "./textundo.ts";
import { autoLayoutHandles, flowKids, flowStep, insertionLine } from "./alhandles.ts";
import { ScrubStepContext } from "./scrub.ts";
import { focusTextField, type TextEditing } from "./PropertiesEditor.tsx";
import { bindVariables } from "./bindpick.ts";
import type { UndoStepFn } from "./BindPopover.tsx";
import { CanvasView, type ProtoLink, createViewStore, VISION_LABEL, type CanvasHandle, type Marker, type View, type Vision } from "./CanvasView.tsx";
import { type A11yAnnotation, accessibilitySteps, backdropOf, checkPlatform, checkTextExpansion, exportSvg, lintContext, lintFixPatch, lintTree, type LintConfig, type LintFix } from "@moqli/io-code";
import { svgTransformOf } from "./exportcore.ts";
import { buildThreads, CommentPins, CommentsPanel, type Draft, type Person } from "./Comments.tsx";
import { useCommentReads } from "./useCommentReads.ts";
import { anchorOffset, pinPosition } from "./commentpos.ts";
import { DevPanel, rulesNote } from "./DevPanel.tsx";
import { PrototypePlayer, prototypeLink } from "./PrototypePlayer.tsx";
import { QrCode, reachableFromPhone } from "./QrCode.tsx";
import { FlowMapDialog } from "./FlowMapDialog.tsx";
import { isDark, setThemePref, THEME_LABEL, useThemePref } from "./theme.ts";
import { screensOf, topFrameOf } from "./prototype.ts";
import { useLegacyDeviceMigration, useProtoCanvas } from "./useProtoCanvas.ts";
import { CommandPalette, type PaletteAction } from "./CommandPalette.tsx";
import { guessPlatform, PatternDialog } from "./TemplatesDialog.tsx";
import { openContextMenu, type MenuEntry } from "./ContextMenu.tsx";
import { COMMANDS as SHORTCUT_COMMANDS, commandInfo, matches, shortcutLabel, shortcutOverrides, withShortcut } from "./shortcuts.ts";
import { flipNodes, moveInTree, reorder, toggleLocked, toggleVisible, ungroup, wrapSelection, resizeToFit, scaleNodes, type LayerEdit } from "./layerops.ts";
import { ShortcutsDialog } from "./ShortcutsDialog.tsx";
import { AiChat, type ChatMessage as AiChatMessage, type ChatOutcome } from "./AiChat.tsx";
import { autoLayoutOps, generateFrameOps, planLocal, previewPlan, textLayouter, writePlan } from "./ai.ts";
import { aiMenu, catalogAssets, interactionPatch, localAssets, runLabel, selectionHasText, suggestionLinks } from "./aiactions.ts";
import { AiRunBar, InteractionReview, type ProtoSuggestState } from "./AiActions.tsx";
import { PluginRun, type PluginBridge, type PluginUiState } from "./pluginhost.ts";
import { fromOrg, lastPlugin, localPlugins, pluginSource, rememberLast, type InstalledPlugin } from "./pluginstore.ts";
import { PluginFrame, PluginsDialog } from "./Plugins.tsx";
import { DataDialog } from "./DataDialog.tsx";
import { UsabilityDialog } from "./UsabilityDialog.tsx";
import { BranchDialog } from "./BranchDialog.tsx";
import { DerivedDialog } from "./DerivedDialog.tsx";
import type { Branch, Derivation, LiveReplaceResult, VersionInfo } from "./api.ts";
import { DataView } from "./DataView.tsx";
import { applyProposalPlan, proposalTargets, ProposalsSection, type ProposalFinding } from "./Proposals.tsx";
import { CropOnCanvas, EditGesture, GradientOnCanvas, ImageUpload, type GradientCanvas, PatternSources, type PatternSource, type UploadedFill } from "./PaintEditor.tsx";
import { Minimap } from "./Minimap.tsx";
import { addBookmark, loadBookmarks, nextBookmarkName, saveBookmarks, type Bookmark } from "./minimap.ts";
import { isMediaFile, MEDIA_ACCEPT, prepareMedia } from "./media.ts";
import { leaveComments, type RightPanel } from "./panelmode.ts";
import { InspectPanel, storedSub, storeSub, type InspectCounts, type SubTab } from "./InspectPanel.tsx";
import { LATER_LAYERS, useSteps } from "./laterchecks.ts";
import { Timeline, useMotionTimeline } from "./Timeline.tsx";
import { MotionSection } from "./MotionSection.tsx";
import { patchChildren, previewAt } from "./motiontimeline.ts";
import { applyPreset } from "@moqli/model";
import { FramePresets } from "./FramePresets.tsx";
import { presetFrame, presetName, presetPlacement, type FramePreset, type Orientation } from "./framePresets.ts";
import type { ComponentAction } from "./ComponentSection.tsx";
import { DOCK_PANEL, LEFT_PANEL, ResizeHandle, RIGHT_PANEL, SIDE_KEY, sideOnOpen, useStoredWidth, type SideView } from "./panelsize.tsx";
import { AlignBar, type ArrangeOp, type ShapeAction } from "./AlignBar.tsx";
import type { PixelPreview } from "./pixelpreview.ts";
import { fitBoolean, flatten, makeBoolean, outlineStrokes, toggleMask, type ShapeEdit } from "./shapeops.ts";
import { scaleGroup, scaleOne } from "./scaletool.ts";
import { adoptIntoSection } from "./sectiontool.ts";
import { RADIUS_TYPES } from "./radiushandles.ts";
import { VECTOR_OPS, VectorBar, type VectorOp } from "./VectorBar.tsx";
import { ToolSplit, type ToolChoice } from "./ToolGroups.tsx";
import { copyProps, propsPatch, type PropsClip } from "./props.ts";
import { LayersPanel, type LayerEditing } from "./LayersPanel.tsx";
import { FindReplace } from "./FindReplace.tsx";
import { SAME_BY, selectSame } from "./findreplace.ts";
import { AssetsPanel, DropHintOverlay, type AssetRef, type DragPayload, type DropHint, type StylePick, type VariablePick } from "./AssetsPanel.tsx";
import { VariantAddHandle } from "./VariantAddHandle.tsx";
import { slotLocal, slotTargetAt, slotWouldRecurse, within as slotWithin, type SlotTarget } from "./slotdrop.ts";
import { loadCanvasKitBrowser } from "./canvaskit.ts";
import { ConnectionHint } from "./ConnectionHint.tsx";
import { openDocument, openVersionPaged, useLazyImages, usePagedDocument, usePagedVersion, type VersionViewState } from "./pagedview.ts";
import { useIndexed, wholeFileLintContext } from "./fileindex.ts";
import { ComponentUsage, usageTarget } from "./ComponentUsage.tsx";
import { FileLintDialog } from "./FileLintDialog.tsx";
import { loadErrorMessage, partialPreference, storedPartialPreference, type PageCache } from "./pageloader.ts";
import { unloadGuard, watchedBytes } from "./loadwatch.ts";
import { useLive, type CommentEvent, type Handoff, type Presence, type RemoteView } from "./live.ts";
import { clearHandoff, followFor, followInto, handOver, leaderFor } from "./followhandoff.ts";
import { mirrorLink, mirrorScreen, mirrorTarget } from "./mirror.ts";
import { CursorChatInput, LiveCursors } from "./LiveCursors.tsx";
import { BreakpointView } from "./BreakpointView.tsx";
import { LanguageView } from "./LanguageView.tsx";
import { TranslationsDialog, type L10nWrite } from "./TranslationsDialog.tsx";
import { documentFontKeys, ensureDocumentFonts, languageTextHook } from "./l10n.ts";
import { newVector, runVectorOp, scaledVector, vectorFields } from "./vectoredit.ts";
import { libraryInstances } from "./libusage.ts";
import { clipFromDocument, copyNodes, detachMissing, figmaClipboardBytes, fromHtml, libraryNeeds, missingRefs, pasteNodes, toHtml, type ClipData } from "./clipboard.ts";
import { union } from "./snap.ts";
import { resizeGroup, rotateGroup, SELECTION_BOX, type BoxItem } from "./selectionbox.ts";
import { HistoryForgetter } from "./forgethistory.ts";
import { useEditPrefetch } from "./editprefetch.ts";
import { layeredPaths, modeView, viewChildren } from "./viewoverlay.ts";
import { reuseScene } from "./scenereuse.ts";
import { BIG_SCENE, buildPageScene, focusScene, heavyUpdate, releaseScene, SceneBuild, sceneHasLayoutGrids, updatePageScene, type PageScene } from "./scene.ts";
import { FocusBar } from "./FocusBar.tsx";
import { navigate, onNavigate } from "./router.ts";
import { useSession } from "./session.tsx";
import { ShareDialog } from "./ShareDialog.tsx";
import { NotificationBell } from "./NotificationBell.tsx";
import { SaveVersionButton } from "./SaveVersion.tsx";
import { useVersionActions, VersionBar, VersionsPanel } from "./VersionsPanel.tsx";
import { Badge, Button, CounterBadge, Menu, MenuDivider, MenuItemCheckbox, MenuGroup, MenuGroupHeader, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Spinner, Tab, TabList, Toolbar, ToolbarButton, ToolbarDivider, ToolbarToggleButton, Tooltip } from "@fluentui/react-components";
import { ArrowLeftRegular, ArrowSyncRegular, CheckmarkRegular, BranchForkRegular, LinkRegular, ImageRegular, VideoClipRegular, ChevronDownRegular, StarRegular, TriangleRegular, ArrowRightRegular, LineHorizontal1Regular, PhoneTabletRegular, FlowchartRegular, TimelineRegular, ChevronLeftRegular, ChevronRightRegular, GridRegular, TextFontRegular, LocalLanguageRegular, DatabaseRegular, PeopleCheckmarkRegular, PhoneLaptopRegular, PhoneAddRegular, AccessibilityCheckmarkRegular, BracesVariableRegular, LibraryRegular, PaintBrushRegular, PlayRegular, SparkleRegular, ChatSparkleRegular, CircleRegular, PenRegular, TextTRegular, ColorRegular, ColorFillRegular, CursorRegular, FrameRegular, SquareRegular, EditRegular, CommentAddRegular, EyeRegular, EyeTrackingRegular, ShareRegular, ZoomInRegular, ZoomOutRegular, DocumentRegular, PuzzlePieceRegular, PersonFeedbackRegular, DismissRegular, HandLeftRegular, ResizeRegular, TabDesktopRegular, CutRegular, DocumentTextRegular } from "@fluentui/react-icons";
import { askText, Avatar, confirmAction, DockProvider, Modal, Note, notify } from "./ui.tsx";
import { DevicesPanel } from "./DevicesPanel.tsx";
import { CodeLayersOverlay, liveCodeLayers } from "./CodeLayer.tsx";
import { useSpecs } from "./useSpecs.tsx";
import { AgentAvatars, AgentCursors } from "./AgentPresence.tsx";
import { PresenceAvatars } from "./PresenceAvatars.tsx";
import type { AgentActivity } from "./live.ts";
import { extractCodeDesign } from "./codeextractrun.ts";
import { sceneFitsPage } from "./fitview.ts";

interface Loaded { meta: FileMeta; doc: MoqliDocument; children: Map<string, Node[]>; ctx: RenderContext; ck: CanvasKit }

/** Hinweis auf die geänderten Kürzel (⇧⌘K = Bild, KI-Chat ⌃⌥K) schon gezeigt */
const SHORTCUT_NOTE = "moqli.note.shortcuts-6.7";
/** Linke Seitenleiste beim Öffnen; `fresh` = gerade über „Neue Datei“ angelegt (?new=1) */
function readSide(fresh: boolean): SideView | undefined {
  try { return sideOnOpen(localStorage.getItem(SIDE_KEY), fresh); } catch { return "file"; }
}

/** Hinweis, wenn eine Bibliothekskette eine andere Version einer vorgelagerten Bibliothek verlangt hätte */
/** Rückweg nach „Hauptkomponente“ (über Dateien hinweg mit allen vorigen Stufen) */
interface MainReturn { fileId: string; node: string; earlier: { fileId: string; node: string }[] }
function parseTrail(s: string | null): { fileId: string; node: string }[] {
  try {
    const v: unknown = s ? JSON.parse(s) : [];
    return Array.isArray(v) ? v.filter((x): x is { fileId: string; node: string } => typeof x?.fileId === "string" && typeof x?.node === "string").slice(-10) : [];
  } catch { return []; }
}
const returnQuery = (r: MainReturn) =>
  `&from=${encodeURIComponent(r.fileId)}&fromNode=${encodeURIComponent(r.node)}${r.earlier.length ? `&trail=${encodeURIComponent(JSON.stringify(r.earlier.slice(-10)))}` : ""}`;

function reportConflicts(conflicts: LibraryConflict[] | undefined) {
  if (!conflicts?.length) return;
  const why = { pinned: "festgehalten", newer: "neuere Version schon in der Datei", older: "ältere Version ersetzt" } as const;
  notify(`Bibliothekskette: ${conflicts.map((c) => `„${c.name}“ bleibt auf v${c.kept === "have" ? c.have : c.incoming} (verlangt v${c.incoming}, ${why[c.reason]})`).join("; ")}.`, "info");
}

/** so lange wartet, wer einer Person in eine andere Datei gefolgt ist, auf ihre Ankunft */
const FOLLOW_ARRIVE_MS = 15_000;

export function Viewer({ fileId, pageParam, nodeParam, commentParam, panelParam, editParam, presentParam, embedParam, focusParam, mirrorParam, usageParam }: { fileId: string; /** aus der Bibliotheksanalyse: Instanzen dieser Bibliothekskomponente (Schlüssel) auswählen */ usageParam?: string | undefined; /** Telefon-Spiegelung: zeigt den Bildschirm, an dem dieselbe Person gerade arbeitet */ mirrorParam?: boolean; /** Fokusansicht (Dev Mode) auf diese Ebene */ focusParam?: string | undefined; pageParam?: string | undefined; nodeParam?: string | undefined; commentParam?: string | undefined; panelParam?: string | undefined; editParam?: boolean; presentParam?: string | undefined; /** eingebettet (iframe): nur der Prototyp */ embedParam?: boolean }) {
  const { me, org } = useSession();
  const [loaded, setLoaded] = useState<Loaded>();
  // Seitenweises Ansehen (docs/19): Schalter aus der Adresse beim Öffnen (?partial=1/0), Seitenpakete, gemeinsame Bilder
  const [partialPref] = useState(() => partialPreference(location.search) ?? storedPartialPreference());
  const [pageCache, setPageCache] = useState<PageCache>();
  const sharedImages = useRef(new Map<string, Uint8Array>());
  const [status, setStatus] = useState("Lade Dokument …");
  const [error, setError] = useState<string>();
  const [errorStatus, setErrorStatus] = useState<number>();
  const [scene, setScene] = useState<PageScene>();
  // Seite, zu der `scene` gehört (Welle 17.1: die Zeichenfläche zeigt keine Szene der vorigen Seite)
  const [scenePageId, setScenePageId] = useState<string>();
  const [selected, setSelected] = useState<string | undefined>(nodeParam);
  /** Mehrfachauswahl beim Bearbeiten (enthält `selected` als zuletzt gewählte Ebene) */
  const [selection, setSelection] = useState<string[]>(nodeParam ? [nodeParam] : []);
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState<RightPanel>(commentParam ? "comments" : panelParam === "dev" ? "dev" : panelParam === "versions" ? "versions" : "inspect");
  // Arbeitsmodus: steuert Werkzeugleiste und Inspektor-Bereich (gemerkt je Browser)
  const [mode, setModeState] = useState<SubTab>(storedSub);
  /** Zähler des Inspektors für die Modusleiste (Interaktionen, Befunde der gewählten Ebene) */
  const [inspectCounts, setInspectCounts] = useState<InspectCounts>({ interactions: 0, problems: 0, errors: 0 });
  const setMode = useCallback((m: SubTab) => {
    setModeState(m); storeSub(m);
    setPanel((p) => (p === "dev" && m !== "code" ? "inspect" : p));
  }, []);
  const inMode = (...ms: SubTab[]) => ms.includes(mode);
  /** Versionsverlauf: eigenes Panel rechts, unabhängig vom Modus (Welle 13.1) */
  const showVersions = useCallback(() => setPanel("versions"), []);
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null);
  // Breiten der Seitenleisten und des Andockbereichs: je Browser/Gerät gespeichert, am Rand ziehbar
  const [dockWidth, resizeDock] = useStoredWidth(DOCK_PANEL);
  const [leftWidth, resizeLeft] = useStoredWidth(LEFT_PANEL);
  const [rightWidth, resizeRight] = useStoredWidth(RIGHT_PANEL);
  /** Höchstbreite eines Panels, damit von der Fläche mindestens 360 px bleiben */
  const roomFor = (current: number) => () => current + Math.max(0, (document.querySelector<HTMLElement>(".viewer .stage")?.clientWidth ?? 800) - 360);
  /** Erhöht sich bei Roundtrip-Ereignissen (Status, Code-Links) → Entwickeln-Übersicht lädt neu */
  const [rtKey, setRtKey] = useState(0);
  const [a11y, setA11y] = useState<Map<string, A11yItem>>(new Map());
  /** Neue Version eines anderen: Hinweis zum Neuladen */
  const [newVersion, setNewVersion] = useState<number>();
  /** Hinweis „älterer Figma-Import“ für diese Datei ausgeblendet */
  const [partialNoteHidden, setPartialNoteHidden] = useState(false);
  const [reimportHidden, setReimportHidden] = useState(() => { try { return localStorage.getItem(`moqli.reimport.${fileId}`) === "1"; } catch { return false; } });
  /** Erhöhen lädt das Dokument neu */
  const [docRev, setDocRev] = useState(0);
  /** Schreibgeschützt gezeigte frühere Version (Versionsverlauf, Welle 13.1) */
  const [versionView, setVersionView] = useState<VersionViewState<VersionInfo>>();
  useEffect(() => setVersionView(undefined), [fileId, docRev]);
  const [tool, setTool] = useState<CanvasTool>("select");
  const [showVars, setShowVars] = useState(false);
  const [showPatterns, setShowPatterns] = useState(false);
  const [showColors, setShowColors] = useState(false);
  /** Stilverwaltung offen (mit vorgewähltem Stil) */
  const [showStyles, setShowStyles] = useState<{ focus?: string }>();
  const [showFind, setShowFind] = useState(false);
  /** Prüfregeln über alle Seiten (seitenweise geöffnete große Datei) */
  const [showFileLint, setShowFileLint] = useState(false);
  /** Bibliotheken-Dialog; Zähler für neue Bibliotheksversionen (Ereignis vom Server) */
  const [showLibs, setShowLibs] = useState(panelParam === "libraries");
  const [showExport, setShowExport] = useState(false);
  const [showFramesPdf, setShowFramesPdf] = useState(false);
  const [showMotionExport, setShowMotionExport] = useState(false);
  const [showFonts, setShowFonts] = useState(false);
  /** Importbericht: Dialog offen; Bericht des letzten Imports (`{}` bei Dateien aus Moqli, undefined solange er lädt) */
  const [showReport, setShowReport] = useState(false);
  const [importReport, setImportReport] = useState<unknown>();
  /** Gerade importiert (?imported=1 vom Upload) bzw. neue Version aus Figma: Hinweis anbieten, sobald der Bericht da ist */
  const announceReport = useRef(new URLSearchParams(location.search).has("imported"));
  useEffect(() => {
    const url = new URL(location.href);
    // Merker nur für das erste Öffnen: neu laden oder den Link teilen zeigt die Datei wie jede andere
    if (url.searchParams.has("imported") || url.searchParams.has("new")) { url.searchParams.delete("imported"); url.searchParams.delete("new"); history.replaceState(history.state, "", url); }
  }, []);
  /** Zähler: Schriften der Organisation geändert (Bericht, Katalog und Auswahllisten neu laden) */
  const [fontRev, setFontRev] = useState(0);
  const [libRev, setLibRev] = useState(0);
  /** verfügbare Updates aktivierter Bibliotheken, die die Datei verwendet */
  const [libUpdates, setLibUpdates] = useState<{ id: string; name: string; version: number; pinned?: number }[]>([]);
  /** Namen der Bibliotheken dieser Datei (Herkunft an der Instanz im Inspektor) */
  const [libNames, setLibNames] = useState<Record<string, string>>({});
  // Namen unabhängig von der Nutzung laden: auch nach dem ersten Übernehmen (Tauschen, Einfügen) soll die Herkunft sie nennen
  useEffect(() => { api.libraries(fileId).then((list) => setLibNames(Object.fromEntries(list.map((l) => [l.fileId, l.name])))).catch(() => {}); }, [fileId, libRev]);
  /** Schnappschüsse aktivierter Bibliotheken für „Tauschen“ im Inspektor (je Bibliothek und Version einmal geladen) */
  const libSnaps = useRef(new Map<string, Promise<LibrarySnapshot>>());
  const librarySnap = useCallback((id: string, version: number) => {
    const k = `${id}@${version}`;
    let p = libSnaps.current.get(k);
    if (!p) { p = api.librarySnapshot(id, version); p.catch(() => libSnaps.current.delete(k)); libSnaps.current.set(k, p); }
    return p;
  }, []);
  const libraryInfo = useMemo(() => ({
    names: libNames, updates: Object.fromEntries(libUpdates.map((u) => [u.id, u.version])),
    components: async () => {
      const libs = (await api.libraries(fileId)).filter((l) => l.enabled && l.fileId !== fileId);
      const snaps = await Promise.all(libs.map((l) => librarySnap(l.fileId, l.pinned ?? l.version).then((s) => ({ l, s })).catch(() => undefined)));
      return snaps.flatMap((x) => (x ? x.s.components.map((c) => ({ libraryId: x.l.fileId, libraryName: x.l.name, key: c.key, name: c.name })) : []));
    },
  }), [libNames, libUpdates, fileId, librarySnap]);
  /** Bibliotheks-Update im Review (Welle 9.3) */
  const [reviewLib, setReviewLib] = useState<UpdateTarget>();
  /** Update-Review öffnen; seitenweise zuerst die Kopien dieser Bibliothek von allen Seiten nachladen (docs/19, 2.5) */
  const reviewNodes = useRef<(lib: string) => Promise<void>>(async () => {});
  const openLibraryReview = useCallback(async (t: UpdateTarget) => {
    try { await reviewNodes.current(t.id); } catch (e) { notify((e as Error).message, "error"); }
    setReviewLib(t);
  }, []);
  /** Rückweg nach „Zur Hauptkomponente“: Datei und Ebene, von der aus gesprungen wurde */
  // `earlier`: vorige Stufen bei Ketten (App → Fachbibliothek → Basis), damit der Rückweg bis zum Anfang führt
  const [mainReturn, setMainReturn] = useState<MainReturn | undefined>(() => {
    const q = new URLSearchParams(location.search);
    const from = q.get("from"), node = q.get("fromNode");
    return from && node ? { fileId: from, node, earlier: parseTrail(q.get("trail")) } : undefined;
  });
  /** festgehaltene Bibliotheksversionen dieser Datei (für Übernahmen und Updates in Ketten) */
  const libPins = useRef<Record<string, number>>({});
  /** Breakpoint-Ansicht für diesen Frame */
  const [breakpoints, setBreakpoints] = useState<string>();
  const [showData, setShowData] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  const [showFlow, setShowFlow] = useState(false);
  /** Vektor in der Punktbearbeitung */
  const [vecEdit, setVecEdit] = useState<string>();
  /** Cursor-Chat: Lage der Eingabe (Seitenkoordinaten am eigenen Zeiger) */
  const [chatAt, setChatAt] = useState<{ x: number; y: number }>();
  const [gradEdit, setGradEdit] = useState<{ id: string; kind: "fills" | "stroke"; index: number }>();
  const [cropEdit, setCropEdit] = useState<{ id: string; index: number }>();
  const themePrefNow = useThemePref();
  const [showUsability, setShowUsability] = useState(false);
  const [showBranches, setShowBranches] = useState(panelParam === "branches");
  /** Ist diese Datei ein Branch? (für den Hinweis im Kopf) */
  const [branchInfo, setBranchInfo] = useState<Branch | null>(null);
  /** Ableitung: Herkunft und ob die Basis neue Änderungen hat */
  const [derivation, setDerivation] = useState<Derivation | null>(null);
  const [showDerived, setShowDerived] = useState(false);
  const [derivedRev, setDerivedRev] = useState(0);
  const [dataView, setDataView] = useState<string>();
  /** Prototyp läuft (Start-Frame bzw. null = Standard) */
  const [playing, setPlaying] = useState<{ start?: string } | undefined>(undefined);
  // Code-Ziele mit Projekten (Fluent UI 2 …) für den App-Download im Prototyp
  const [codeProjects, setCodeProjects] = useState<{ id: string; name: string }[]>([]);
  /** Prototyp-Link (?present=Bildschirm bzw. 1): gleich präsentieren, beim Schließen den Parameter entfernen */
  const presentOnce = useRef(presentParam ?? (embedParam ? "1" : undefined));
  const closePlayer = useCallback(() => {
    setPlaying(undefined);
    const url = new URL(location.href);
    if (url.searchParams.has("present")) { url.searchParams.delete("present"); history.replaceState(history.state, "", url); }
  }, []);
  /** Textknoten, der gerade auf der Zeichenfläche bearbeitet wird */
  const [textEdit, setTextEdit] = useState<string>();
  /** Code-Ebene, mit der gerade auf der Zeichenfläche interagiert wird (Adresse) */
  const [codeInteract, setCodeInteract] = useState<string>();
  /** Auswahl im bearbeiteten Text (für Stil je Abschnitt) */
  const [textSel, setTextSel] = useState<[number, number]>();
  const [vision, setVision] = useState<Vision>("normal");
  // Layout-Raster anzeigen (wie Figma standardmäßig an; im Browser gemerkt)
  const [showGrids, setShowGrids] = useState(() => { try { return localStorage.getItem("moqli.layoutGrids") !== "0"; } catch { return true; } });
  const [outlineView, setOutlineView] = useState(false);
  const [hideUi, setHideUi] = useState(false);
  const [showRulers, setShowRulers] = useState(() => { try { return localStorage.getItem("moqli.rulers") === "1"; } catch { return false; } });
  const toggleRulers = useCallback(() => setShowRulers((on) => { try { localStorage.setItem("moqli.rulers", on ? "0" : "1"); } catch { /* ohne Speicher */ } return !on; }), []);
  const [showMinimap, setShowMinimap] = useState(() => { try { return localStorage.getItem("moqli.minimap") === "1"; } catch { return false; } });
  const toggleMinimap = useCallback(() => setShowMinimap((on) => { try { localStorage.setItem("moqli.minimap", on ? "0" : "1"); } catch { /* ohne Speicher */ } return !on; }), []);
  /** Lesezeichen: gemerkte Ausschnitte je Seite, nur in diesem Browser */
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => loadBookmarks(fileId));
  useEffect(() => { setBookmarks(loadBookmarks(fileId)); }, [fileId]);
  const writeBookmarks = useCallback((list: Bookmark[]) => { saveBookmarks(fileId, list); setBookmarks(list); }, [fileId]);
  const [showPixelGrid, setShowPixelGrid] = useState(() => { try { return localStorage.getItem("moqli.pixelGrid") !== "0"; } catch { return true; } });
  const togglePixelGrid = useCallback(() => setShowPixelGrid((on) => { try { localStorage.setItem("moqli.pixelGrid", on ? "0" : "1"); } catch { /* ohne Speicher */ } return !on; }), []);
  const [pixelPreview, setPixelPreviewState] = useState<PixelPreview>(() => { try { const v = Number(localStorage.getItem("moqli.pixelPreview")); return v === 1 || v === 2 ? v : 0; } catch { return 0; } });
  const setPixelPreview = useCallback((m: PixelPreview) => { setPixelPreviewState(m); try { localStorage.setItem("moqli.pixelPreview", String(m)); } catch { /* ohne Speicher */ } }, []);
  /** Smart Duplicate: letzte Kopie (Quelle → Kopie); wurde die Kopie verschoben, wiederholt ⌘D den Versatz */
  const lastDup = useRef<{ sources: string[]; copies: string[] } | null>(null);
  const toggleGrids = useCallback(() => setShowGrids((on) => { try { localStorage.setItem("moqli.layoutGrids", on ? "0" : "1"); } catch { /* ohne Speicher */ } return !on; }), []);
  const [modes, setModes] = useState<ModeSelection>({});
  /** Sprache der Zeichenfläche (Texte übersetzt gezeichnet); undefined = Texte wie im Entwurf */
  const [lang, setLang] = useState<string>();
  /** Text-Hook der Sprachansicht samt Pfadtabelle, in die er neue Glyphen schreibt */
  const [langHook, setLangHook] = useState<{ hook: (n: Node) => Node; paths: Record<string, string> }>();
  const [showTranslations, setShowTranslations] = useState<{ key?: string; lang?: string }>();
  const [langView, setLangView] = useState<string>();
  // Prüfungen auf der Fläche: Annotationen immer, Befunde im Modus „Prüfen“ (Standard: alle)
  const [checkSel, setChecks] = useState<string[]>(["notes", "a11y", "lint", "l10n", "platform"]);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  // Dev Mode (Welle 14.1): Filter der Annotationen nach Kategorie (auch auf der Fläche)
  const hiddenCats = useHiddenCategories();
  const [annRev, setAnnRev] = useState(0);
  /** Maß anlegen: Adresse der ersten Ebene, die nächste Auswahl ist das Ziel */
  const [measureFrom, setMeasureFrom] = useState<string>();
  const [comments, setComments] = useState<Comment[]>([]);
  const [activeThread, setActiveThread] = useState<string | undefined>(commentParam);
  const [draft, setDraft] = useState<Draft>();
  /** Werkzeug aus der schwebenden Leiste wählen (ein offener Kommentarentwurf entfällt) */
  const pickTool = useCallback((t: CanvasTool) => { setTool(t); setDraft(undefined); }, []);
  const [people, setPeople] = useState<Person[]>([]);
  // ?share=1 (Link aus der Anfrage-Mail) öffnet den Teilen-Dialog
  const [sharing, setSharing] = useState(() => new URLSearchParams(location.search).has("share"));
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has("share")) { url.searchParams.delete("share"); history.replaceState(history.state, "", url); }
  }, []);
  /** Vorschläge von Agenten; Vorschau eines Vorschlags auf der Zeichenfläche */
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [proposalPreview, setProposalPreview] = useState<{ id: string; plan: ProposalPlan | null; error: string | null; zoomed?: boolean }>();
  const [proposalBusy, setProposalBusy] = useState<string>();
  /** KI im Editor: Befehlspalette, laufende Anfrage, Vorschau eines Vorschlags */
  const [palette, setPalette] = useState(false);
  const [aiBusy, setAiBusy] = useState<string>();
  const [aiStatus, setAiStatus] = useState<{ enabled: boolean; model: string | null; disabled?: boolean }>({ enabled: false, model: null });
  /** laufender KI-Auftrag: abbrechen bis zum Server (Welle 10.2) */
  const aiAbort = useRef<AbortController | undefined>(undefined);
  /** vorgeschlagene Prototyp-Verbindungen zur Durchsicht (Welle 10.3) */
  const [protoSuggest, setProtoSuggest] = useState<ProtoSuggestState>();
  const [protoHot, setProtoHot] = useState<string>();
  const [aiPreview, setAiPreview] = useState<{ title: string; summary: string; ops: Op[]; plan: ProposalPlan; counts: { created: number; updated: number; deleted: number }; scratch?: string; chatId?: string }>();
  // linke Seitenleiste: Datei (Seiten, Ebenen, Assets), KI oder eingeklappt; je Browser gemerkt, neue Dateien mit Ebenenliste
  const freshFile = useRef(new URLSearchParams(location.search).has("new"));
  const [side, setSideState] = useState<SideView | undefined>(() => readSide(freshFile.current));
  const prefs = useEditorPrefs();
  const detectedLayout = useDetectedLayout();
  const sideNow = useRef(side);
  sideNow.current = side;
  /** Seite, deren Name gerade in der Seitenliste bearbeitet wird (neue Seite, „Umbenennen“; Welle 8.6) */
  const [renamingPage, setRenamingPage] = useState<string>();
  const setSide = useCallback((v: SideView | undefined | ((cur: SideView | undefined) => SideView | undefined)) => setSideState((cur) => {
    const next = typeof v === "function" ? v(cur) : v;
    // bewusst gewählt: gilt ab jetzt auch hier wie gemerkt (Reiter Ebenen/Assets nach dem Wiederöffnen wie zuletzt)
    freshFile.current = false;
    try { localStorage.setItem(SIDE_KEY, next ?? "none"); } catch { /* nur für diese Sitzung */ }
    return next;
  }), []);
  const showChat = side === "ai";
  const [showFeedback, setShowFeedback] = useState(false);
  // KI-Agenten dieser Datei und der im Chat gewählte (leer = allgemeiner Assistent)
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState<string>();
  const [chatOutcomes, setChatOutcomes] = useState<Record<string, ChatOutcome>>({});
  const canvas = useRef<CanvasHandle>(null);
  /** Zeile der Ebenenliste unter dem Zeiger auf der Fläche hervorheben – nur die Markierungen, ohne React-Render */
  const highlightLayer = useCallback((address: string | undefined) => canvas.current?.highlight(address), []);
  /** ⌥L: Zähler, bei jeder Änderung klappt die Ebenenliste ganz zu */
  const [collapseLayers, setCollapseLayers] = useState(0);
  // ---- Bearbeiten (Live-Dokument) ----
  const [session, setSession] = useState<LiveSession>();
  const [live, setLive] = useState<{ doc: MoqliDocument; children: Map<string, Node[]> }>();
  const [syncState, setSyncState] = useState<SyncState>("synced");
  const [liveChanged, setLiveChanged] = useState(false);
  const [opening, setOpening] = useState(false);
  /** Server bereitet die Datei fürs Bearbeiten vor (`/live/info` antwortet lange, Review 28.11.) */
  const [preparing, setPreparing] = useState(false);
  // Verlassen bzw. Neuladen mit ungesendeten eigenen Änderungen: Browser fragt nach (Review 28.11.)
  useEffect(() => {
    if (!session) return;
    const guard = unloadGuard(() => session.pending);
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [session]);
  /** Seit dem letzten Szenenaufbau geänderte Knoten (für den schrittweisen Neuaufbau) */
  const pendingChange = useRef<{ prev: MoqliDocument; ids: Set<string> } | undefined>(undefined);
  // Motion-Zeitleiste (Welle 16.2): Abspielkopf zeigt den Stand auf der Fläche, nur dessen Bildschirm wird neu gezeichnet
  const motionTl = useMotionTimeline({ active: mode === "prototype" && !!live, doc: live?.doc, children: live?.children, selected, onDirty: (ids) => {
    const d = live?.doc;
    if (!d) return;
    const p = pendingChange.current;
    pendingChange.current = { prev: p?.prev ?? d, ids: new Set([...(p?.ids ?? []), ...ids]) };
  } });
  const scenePage = useRef<string | undefined>(undefined);
  /** Zuletzt gebaute Szene (synchron, auch bevor React neu rendert) */
  const sceneRef = useRef<PageScene | undefined>(undefined);
  /** Abgelöste Szenen; werden nach dem nächsten Rendern freigegeben (übernommene Bilder bleiben erhalten) */
  const retired = useRef<PageScene[]>([]);
  const sceneBuild = useMemo(() => new SceneBuild(), []);
  /** große Szene wird gerade in Portionen neu aufgebaut (die angezeigte ist veraltet) */
  const rebuilding = useRef(false);
  /** Grundlagen der Ansicht beim letzten Szenenaufbau (siehe Szenen-Effekt): Einstellungen und Live-Stand getrennt */
  const sceneDeps = useRef<{ settings: unknown[]; live: unknown } | undefined>(undefined);
  /** Anstoß für den Szenen-Effekt: ein Aufbau in Portionen ist fertig, währenddessen gesammelte Änderungen nachziehen */
  const [sceneKick, setSceneKick] = useState(0);
  const retire = (s: PageScene | undefined) => { if (s) retired.current.push(s); };
  const [historyForget] = useState(() => new HistoryForgetter());
  const moveStart = useRef<{ id: string; items: { id: string; transform: Matrix; world: Matrix }[] } | undefined>(undefined);
  /** Ziehen im Auto Layout: Einfügestrich (Seite) und zuletzt live angewandter Platz („vor“-Kind bzw. Ende) */
  const [dropLine, setDropLine] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } }>();
  const flowDrag = useRef<{ key: string; line: string } | undefined>(undefined);
  const moveStep = useRef<EditStep | undefined>(undefined);
  const resizeStart = useRef<{ id: string; node: Node; world: Matrix; doc: MoqliDocument; children: Map<string, Node[]>; moved: Set<string> } | undefined>(undefined);
  const rotateStart = useRef<{ id: string; node: Node; hand: 1 | -1 } | undefined>(undefined);
  /** Mehrfachauswahl über den gemeinsamen Rahmen skalieren bzw. drehen */
  const boxStart = useRef<{ items: BoxItem[]; box: { x: number; y: number; w: number; h: number }; doc: MoqliDocument; children: Map<string, Node[]>; moved: Set<string> } | undefined>(undefined);
  /** Auto Layout jetzt nachziehen (gesetzt, solange bearbeitet wird) */
  const reflowNow = useRef<() => void>(undefined);
  const viewStore = useMemo(createViewStore, []);

  const role = loaded?.meta.role;
  const user = me.user;
  // Einheit im Dev Mode (Welle 14.1) je Nutzer merken
  useEffect(() => { setUnitUser(user?.id); }, [user?.id]);
  useEffect(() => {
    if (!user) return;
    let off = false;
    void api.query<{ branch?: Branch }>("list_branches", { fileId }).then((r) => { if (!off) setBranchInfo(r.branch ?? null); }, () => {});
    return () => { off = true; };
  }, [fileId, user, showBranches]);
  useEffect(() => {
    if (!user) return;
    let off = false;
    void api.derivedInfo(fileId).then((r) => { if (!off) setDerivation(r.derivation); }, () => {});
    return () => { off = true; };
  }, [fileId, user, derivedRev]);
  const canComment = !!user && can(role, "commenter");
  const canInspect = can(role, "developer");
  useEffect(() => {
    if (!playing || !canInspect) return;
    let off = false;
    api.codeTargets(fileId).then((ts) => { if (!off) setCodeProjects(ts.filter((t) => t.project).map((t) => ({ id: t.id, name: t.name }))); }).catch(() => {});
    return () => { off = true; };
  }, [fileId, !!playing, canInspect]); // eslint-disable-line react-hooks/exhaustive-deps
  const canManageLinks = !!user && can(role, "editor");
  const canEdit = !!user && can(role, "editor");
  // Exportsperre der Datei: Betrachter und Kommentierende dürfen dann nicht exportieren oder als Bild kopieren
  const canExport = loaded?.meta.canExport !== false;
  const editing = !!session && !!live;

  // Dokument und CanvasKit laden; große Dateien seitenweise (Kopf + Startseite), Bilder danach im Hintergrund (1.1)
  useEffect(() => {
    let cancelled = false;
    let partial = false;
    (async () => {
      const ckLoad = loadCanvasKitBrowser();
      const meta = await api.getFile(fileId);
      if (cancelled) return;
      const opened = await openDocument(fileId, meta, mirrorParam ? false : partialPref, pageParam, nodeParam);
      partial = !!opened.cache;
      const ck = await ckLoad;
      if (cancelled) return;
      const ctx = createContext(ck, opened.doc, sharedImages.current);
      setPageCache(opened.cache);
      // Kindindex nur einmal bauen (createContext hat ihn schon; bei großen Dateien zig Millisekunden)
      setLoaded({ meta, doc: opened.doc, children: ctx.children, ctx, ck });
      setNewVersion(undefined);
    })().catch((e: Error) => {
      if (cancelled) return;
      // Speicher- und Abbruchfehler verständlich melden (Schutz 0.5), statt einer weißen Seite
      setError(e instanceof ApiError ? e.message : loadErrorMessage(e, partial));
      setErrorStatus(e instanceof ApiError ? e.status : undefined);
    });
    return () => { cancelled = true; };
  }, [fileId, docRev]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bilder des angezeigten Stands nach und nach laden (auch später hinzukommende, z. B. aus Datenquellen)
  const [imgRev, setImgRev] = useState(0);
  useLazyImages(fileId, live?.doc.assets ?? loaded?.doc.assets, loaded?.ctx, useCallback(() => setImgRev((x) => x + 1), []));

  const loadedCtx = loaded?.ctx;
  // Kontexte eines Teil-Dokuments teilen ihre Caches (Seitenwechsel); freigeben nur, was nicht mehr benutzt wird
  const ctxNow = useRef(loadedCtx);
  ctxNow.current = loadedCtx;
  useEffect(() => () => { if (loadedCtx && ctxNow.current?.pathCache !== loadedCtx.pathCache) disposeContext(loadedCtx); }, [loadedCtx]);
  useEffect(() => () => { if (ctxNow.current) disposeContext(ctxNow.current); }, []);

  // Kommentare und erwähnbare Personen
  useEffect(() => { api.comments(fileId).then(setComments).catch(() => {}); }, [fileId]);
  useEffect(() => { if (canComment) api.people(fileId).then(setPeople).catch(() => {}); }, [fileId, canComment]);
  const threads = useMemo(() => buildThreads(comments), [comments]);
  // Welle 13.3: Gelesen-Status je Person, Anhänge
  const { unread: unreadThreads, markAllRead } = useCommentReads(fileId, threads, user?.id, activeThread);
  const uploadAttachment = useMemo(() => (canComment ? (f: File) => api.uploadCommentAttachment(fileId, f, f.name) : undefined), [canComment, fileId]);

  const onCommentEvent = useCallback((e: CommentEvent) => {
    setComments((list) => {
      if (e.type === "deleted") return list.filter((c) => c.id !== e.comment.id && c.threadId !== e.comment.id);
      const rest = list.filter((c) => c.id !== e.comment.id);
      return [...rest, e.comment].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });
    if (e.type === "deleted") setActiveThread((t) => (t === e.comment.id ? undefined : t));
  }, []);

  // Seiten: beim Bearbeiten aus dem Live-Stand (neue Seiten etwa aus Mustern erscheinen sofort), sonst aus dem gespeicherten
  // Ebenenzahl je Seite aus dem Live-Stand (auch neue Inhalte aus angenommenen Vorschlägen); zurückgestellt, damit
  // das Zählen großer Dateien keine Bearbeitung ausbremst
  const deferredLive = useDeferredValue(live);
  const liveCounts = useMemo(() => {
    if (!deferredLive) return undefined;
    const { children, doc } = deferredLive;
    const count = (id: string): number => { let k = 0; for (const c of children.get(id) ?? []) k += 1 + count(c.id); return k; };
    return new Map((children.get(doc.rootId) ?? []).map((p) => [p.id, count(p.id)]));
  }, [deferredLive]);
  const meta = useMemo(() => {
    const src = versionView ?? live;
    if (!loaded || !src) return loaded?.meta;
    const root = src.doc.rootId;
    const order = (src.children.get(root) ?? []).filter((n) => n.type === "page");
    if (!order.length) return loaded.meta;
    const known = new Map(loaded.meta.pages.map((p) => [p.id, p]));
    const list = order.map((n) => { const k = known.get(n.id); return { internal: !!n.internal || (k?.internal ?? false), id: n.id, name: n.name, nodeCount: (versionView ? (versionView.doc as PartialDocument).partial?.nodeCounts?.[n.id] : liveCounts?.get(n.id)) ?? k?.nodeCount ?? 0 }; });
    return { ...loaded.meta, pages: list };
  }, [loaded, live, liveCounts, versionView]);
  const pages = meta?.pages.filter((p) => !p.internal) ?? [];
  // ohne Seitenangabe: Seite des verlinkten Knotens (z. B. Hauptkomponente aus einer anderen Datei)
  const nodePage = useMemo(() => (!pageParam && nodeParam && loaded ? pageOf(loaded.doc, nodeParam) : undefined), [pageParam, nodeParam, loaded]);
  const pageId = pageParam && pages.some((p) => p.id === pageParam) ? pageParam : nodePage && pages.some((p) => p.id === nodePage) ? nodePage : (pages.find((p) => !isPageDivider(p.name)) ?? pages[0])?.id;
  const pageNames = useMemo(() => new Map(pages.map((p) => [p.id, p.name])), [pages]);
  // Seitenweises Ansehen: Seitenwechsel lädt nach, fehlende Knoten und Prototyp-Ziele ebenso (docs/19, 2.4/2.5)
  const paged = usePagedDocument({ cache: pageCache, loaded, setLoaded, pageId, active: !live && !versionView, playing: !!playing, selected, onError: (m) => notify(m, "error") });
  /** Teil-Dokument wird angezeigt (große Datei, nur geladene Seiten vorhanden) */
  const partialView = !!pageCache && !live && !versionView;
  // Versionsansicht großer Dateien: Seiten der Version nachladen (docs/19, 2.5)
  usePagedVersion({ fileId, view: versionView, setView: setVersionView, pageId, images: sharedImages.current, onError: (m) => notify(m, "error") });
  // Dateiweite Abfragen vom Server, solange nur geladene Seiten vorliegen (docs/19, 2.5): Katalog und Verzeichnis für
  // Prüfregeln, Bibliotheksnutzung (für Hinweise und den Dialog). `null` = älterer Server → nur geladene Seiten.
  const indexVersion = loaded?.meta.version;
  const componentIdx = useIndexed(partialView || !!session?.paged, fileId, indexVersion, "components", () => api.fileIndex.components(fileId));
  const libraryIdx = useIndexed(partialView, fileId, indexVersion, "libraries", () => api.fileIndex.libraries(fileId));
  // Export über nicht geladene Seiten (Strang M): Liste der markierten Ebenen aller Seiten, solange der Dialog offen ist
  const wholeFileExport = partialView || (!!session?.paged && !!live && !versionView);
  const exportIdx = useIndexed(showExport && wholeFileExport, fileId, indexVersion, "exports", () => api.fileIndex.exports(fileId));
  /** im Browser geladene Seiten (seitenweise Ansicht bzw. seitenweises Bearbeiten) */
  const loadedPageIds = () => (partialView ? ((view?.doc as PartialDocument | undefined)?.partial?.pages ?? []) : pages.filter((p) => session?.hasPage(p.id)).map((p) => p.id));
  const exportSource = useMemo(() => ({
    pkg: (pid: string) => api.package(fileId, { pages: [pid] }),
    image: (h: string) => watchedBytes(`/api/files/${fileId}/assets/${h}`, { credentials: "same-origin" }),
  }), [fileId]);
  const translationTexts = useIndexed(partialView && !!showTranslations, fileId, indexVersion, "texts", () => api.fileIndex.texts(fileId).then((r) => r.texts));

  // Beobachtungsmodus: Ansicht einer anderen Verbindung folgen; Spotlight: alle folgen mir
  // Aus einer anderen Datei hierher gewechselt (followhandoff.ts): als gefolgte Person mit der angekündigten Verbindung
  // und ggf. weiter im Spotlight; als Folgende mit der Verbindung, mit der die gefolgte Person hier ankommt (`since`:
  // bis sie da ist, gilt eine kurze Karenz)
  const handed = useMemo(() => ({ leader: leaderFor(fileId), follow: followFor(fileId) }), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => clearHandoff(fileId), [fileId]);
  const [following, setFollowing] = useState<{ clientId: string; spotlight: boolean; since?: number; name?: string; moving?: boolean } | undefined>(() => handed.follow && { clientId: handed.follow.clientId, spotlight: handed.follow.spotlight, since: Date.now(), ...(handed.follow.name ? { name: handed.follow.name } : {}) });
  const [spotlight, setSpotlight] = useState(() => !!handed.leader?.spotlight);
  const handoffRef = useRef<(h: Handoff) => void>(undefined);
  const followRect = useRef<RemoteView>(undefined);
  const followingRef = useRef(following);
  followingRef.current = following;
  const pageIdRef = useRef(pageId);
  pageIdRef.current = pageId;

  // Telefon-Spiegelung: gefolgte Verbindung, ihre zuletzt gemeldete Ansicht und das Live-Dokument (nur lesend)
  const [mirrorTargetId, setMirrorTargetId] = useState<string>();
  const [showMirror, setShowMirror] = useState(false);
  const [mirrorView, setMirrorView] = useState<RemoteView>();
  const [mirrorSession, setMirrorSession] = useState<LiveSession>();
  const [mirrorRev, setMirrorRev] = useState(0);
  const { presence, agents: liveAgents, clientId, cursors, sendCursor, sendView, sendChat, myCursor } = useLive(fileId, { pageId, selection: mirrorParam ? undefined : selected, following: mirrorParam ? mirrorTargetId : following?.clientId, spotlight, ...(mirrorParam ? { mirror: true } : {}) }, onCommentEvent, (e) => {
    if (e.event === "library") { setLibRev((r) => r + 1); return; }
    setRtKey((k) => k + 1);
    if (e.event !== "version.created" || !e.version || e.version === loaded?.meta.version) return;
    // Beim Bearbeiten ist der Live-Stand schon aktuell (Version aus dem Editor, auch automatische Stände; das Ereignis
    // kommt vor dem neuen Basisstand an) – nur die Angaben auffrischen. Hochladen/Wiederherstellen setzt den Live-Stand zurück.
    if (session) void api.getFile(fileId).then((meta) => setLoaded((l) => l && { ...l, meta })).catch(() => {});
    else setNewVersion(e.version);
  }, (e) => {
    const ls = session ?? mirrorSession;
    if (!ls) return;
    if (e.type === "update") ls.applyRemote(e.update, e.clientId);
    else if (e.type === "ydoc") ls.applyDoc(e.docId, e.update, e.clientId);
    else if (e.type === "yclosure") ls.reloadClosure(e.pageId);
    else if (e.type === "yview") ls.applyViewPatch(e);
    else if (e.type === "livestate") {
      if (e.reset && !session) setMirrorRev((r) => r + 1); // Spiegelung: Live-Dokument neu öffnen
      // Knotenformat der Seiten-Docs gewechselt (Strang Z): erst Ausstehendes senden (der Server übersetzt es), dann
      // mit dem neuen Stand weiterbearbeiten
      else if (e.reset && e.format && session) {
        void session.drain().then((ok) => {
          stopEditingRef.current();
          notify(ok ? "Die Datei wurde auf ein neues Speicherformat umgestellt – Bearbeiten wurde neu gestartet, deine Änderungen sind gespeichert." : "Die Datei wurde auf ein neues Speicherformat umgestellt – bitte die Seite neu laden.", ok ? "info" : "error");
          if (ok) { autoEdit.current = true; setDocRev((r) => r + 1); }
        });
      }
      // Format gewechselt (seitenweise bzw. wieder als Ganzes, docs/19a): mit dem neuen Format weiterbearbeiten
      else if (e.reset && e.paged !== undefined) { stopEditingRef.current(); notify(e.paged ? "Die Datei wird jetzt seitenweise bearbeitet – Bearbeiten wurde neu gestartet." : "Die Datei wird wieder als Ganzes bearbeitet – Bearbeiten wurde neu gestartet.", "info"); autoEdit.current = true; setDocRev((r) => r + 1); }
      else if (e.reset) { stopEditingRef.current(); notify("Eine neue Version wurde hochgeladen – Bearbeiten wurde beendet.", "info"); setDocRev((r) => r + 1); }
      else ls.setChanged(e.changed, e.baseVersion);
    }
    else void ls.pull().catch(() => {}); // nach Verbindungsabbruch Fehlendes holen
  }, (v) => {
    if (mirrorParam) { if (v.clientId === mirrorTargetId) setMirrorView(v); return; }
    if (v.clientId !== followingRef.current?.clientId) return;
    followRect.current = v;
    if (v.pageId !== pageIdRef.current) setPageRef.current(v.pageId);
    else canvas.current?.show(v);
  }, { ...(handed.leader ? { clientId: handed.leader.clientId } : {}), onHandoff: (h) => handoffRef.current?.(h) });

  // Bearbeiten beginnen/beenden
  /** Laufender Rückweg nach dem Bearbeiten (gespeicherte Version nachladen); ein neuer Start verwirft ihn */
  const restoreRun = useRef(0);
  const liveRef = useRef(live);
  liveRef.current = live;
  const startEditing = useCallback(async () => {
    if (session || opening) return;
    restoreRun.current++;
    setVersionView(undefined);
    setOpening(true);
    try {
      const s = await LiveSession.open(fileId, clientId, { pageId: pageIdRef.current, loadView: api.liveView, onPreparing: () => setPreparing(true) });
      // seitenweise: Ebenen anderer Seiten (Hülle) sind schreibgeschützt; Verschieben auf andere Seiten über „Auf Seite verschieben“
      s.onReject = (_ids, reason) => notify(reason === "readonly" ? "Diese Ebene gehört zu einer anderen Seite – dort bearbeiten." : reason === "crosspage" ? "Auf eine andere Seite bitte über „Auf Seite verschieben“." : "Die Seite ist noch nicht geladen – bitte kurz warten.", "info");
      s.onUndoError = (e) => notify(e.message, "error");
      // Ebene einer anderen Seite bearbeitet (Hülle): Seite wird erst jetzt zum Bearbeiten geladen (Strang F)
      s.onPageEdit = (e) => {
        if (e.phase === "loading") notify(`Seite „${e.name}“ wird zum Bearbeiten geladen …`, "info");
        else if (e.phase === "failed") notify(e.message ?? `Seite „${e.name}“ ließ sich nicht bearbeiten.`, "error");
        else notify(`Änderung auf der Seite „${e.name}“ übernommen. ⌘Z macht sie rückgängig.`, "success");
      };
      // Felder von Ebenen einer nicht geladenen Seite setzt der Server (Strang U); „Übertragen“ meldet sich selbst
      s.onServerEdit = (e) => {
        if (e.phase === "failed") notify(e.message ?? `Änderung auf der Seite „${e.name}“ ließ sich nicht speichern.`, "error");
        else if (!e.joined) notify(`Auf der Seite „${e.name}“ gespeichert. ⌘Z macht es rückgängig.`, "success");
      };
      // Variablen geändert: gebundene Werte der nicht geladenen Seiten zieht der Server nach (Strang Q, idempotent) –
      // nur an die geänderten Variablen gebundene (Strang Y); gesammelt bis zum Senden
      if (s.paged) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const vars = new Set<string>(), cols = new Set<string>();
        s.onVariablesChanged = (c) => {
          for (const v of c.variables) vars.add(v);
          for (const v of c.collections) cols.add(v);
          clearTimeout(timer);
          timer = setTimeout(() => {
            const changed = { variables: [...vars], collections: [...cols] };
            vars.clear(); cols.clear();
            void s.flush().then(() => api.liveBindings(fileId, s.loadedPages(), changed)).catch((err: Error) => notify(`Gebundene Werte auf den übrigen Seiten ließen sich nicht nachziehen: ${err.message}`, "error"));
          }, 600);
        };
      }
      let current = s.mirror.doc;
      let children = liveChildIndex(current);
      setLive({ doc: current, children });
      // Keine Doppelhaltung (docs/19, Phase 1.4): Der geladene Stand wird durch den Anfangsstand des Spiegels ersetzt
      // und kann freigegeben werden; der Kontext (Bilder, Caches) bleibt dasselbe Objekt, sonst würde er entsorgt.
      setLoaded((l) => {
        if (!l) return l;
        l.ctx.doc = current; l.ctx.children = children;
        return { ...l, doc: current, children };
      });
      // Auto Layout nach eigenen Änderungen nachziehen (nicht während einer Geste, sonst springt das Gezogene zurück)
      const pendingReflow = new Set<string>();
      // Instanzen mit geändertem Inhalt (Overrides, Eigenschaften, Größe, Auto Layout): Ebenen darin neu legen
      const pendingInstances = new Set<string>();
      // Komponenten mit geändertem Inhalt (eigene Bearbeitung, Bibliotheks-Update): ihre Instanzen ebenso
      const pendingComponents = new Set<string>();
      // Stand der Komponenten vor ihrer Änderung: Instanzen übernehmen geänderte Wurzelfelder (Füllung, Abstände …)
      const componentBefore = new Map<string, Node>();
      // Bildschirme mit geänderter Breite oder adaptiven Instanzen: Varianten der Größenklasse prüfen
      const pendingAdaptive = new Set<string>();
      // Ebenen mit geändertem Inhalt (Text, Bild) in Bildschirmen mit Gerätefassungen
      const pendingContent = new Set<string>();
      const runReflow = () => {
        if (!pendingReflow.size || moveStart.current || resizeStart.current || rotateStart.current || boxStart.current) return;
        if (pendingAdaptive.size) {
          const swaps = adaptiveChanges(s.mirror.doc, { screens: pendingAdaptive, children });
          pendingAdaptive.clear();
          if (Object.keys(swaps).length) updateNodes(s.ydoc, swaps, LOCAL);
        }
        if (pendingContent.size) {
          const d = s.mirror.doc;
          const fills: Record<string, Partial<Node>> = {};
          for (const id of pendingContent) {
            const src = d.nodes[id];
            if (!src) continue;
            for (const c of versionCounterparts(d, id, children)) {
              if (src.text && c.text && c.text.characters !== src.text.characters) void applyTextRef.current?.(c.id, { characters: src.text.characters });
              const f = withImagesFrom(c, src);
              if (f) fills[c.id] = { fills: f };
              const t = instanceTextsFrom(d, c, src);
              if (t.patch) fills[c.id] = { ...fills[c.id], ...t.patch };
              for (const x of t.texts) void relayoutTextRef.current?.(`${c.id};${x.path.join("/")}`, x.characters);
            }
          }
          pendingContent.clear();
          if (Object.keys(fills).length) updateNodes(s.ydoc, fills, LOCAL);
        }
        const ids = [...pendingReflow];
        pendingReflow.clear();
        const changes = reflow(s.mirror.doc, ids, children);
        if (pendingComponents.size) {
          for (const n of instancesOf(s.mirror.doc, pendingComponents)) {
            if (n.type !== "instance" || !n.component || !pendingComponents.has(n.component.componentId)) continue;
            pendingInstances.add(n.id);
            const before = componentBefore.get(n.component.componentId), comp = s.mirror.doc.nodes[n.component.componentId];
            if (before && comp) { const p = followComponent(n, before, comp); if (Object.keys(p).length) changes[n.id] = { ...changes[n.id], ...p }; }
          }
          pendingComponents.clear();
          componentBefore.clear();
        }
        for (const id of pendingInstances) for (const [k, c] of Object.entries(layoutInstance(s.mirror.doc, id, children))) changes[k] = { ...changes[k], ...c };
        // Komponentensets wachsen mit ihren Varianten (verschoben, größer, neu)
        const sets = new Set(ids.flatMap((id) => { const n = s.mirror.doc.nodes[id]; const p = n?.parentId ? s.mirror.doc.nodes[n.parentId] : undefined; return p?.type === "component-set" ? [p.id] : []; }));
        for (const sid of sets) for (const [k, c] of Object.entries(fitVariantSet(s.mirror.doc, sid, children))) changes[k] = { ...changes[k], ...c };
        pendingInstances.clear();
        // Slot-Inhalte, die sich geändert haben, im Auto Layout ihres Slots neu legen
        const slots = touchedSlots(s.mirror.doc, [...ids, ...Object.keys(changes)]);
        if (slots.length) {
          const base = s.mirror.doc;
          const nodes = { ...base.nodes };
          for (const [id, c] of Object.entries(changes)) if (nodes[id]) nodes[id] = { ...nodes[id]!, ...c };
          const work = { ...base, nodes };
          for (const t of slots) for (const [id, c] of Object.entries(layoutSlot(work, t.instanceId, t.propId, children))) changes[id] = { ...changes[id], ...c };
        }
        if (s.paged) for (const id of Object.keys(changes)) if (s.isReadOnly(id)) delete changes[id];
        if (!Object.keys(changes).length) return;
        updateNodes(s.ydoc, changes, LOCAL);
        // Gestreckte oder gefüllte Texte neu setzen
        for (const [id, c] of Object.entries(changes)) {
          const n = s.mirror.doc.nodes[id];
          if (c.size && n?.type === "text") void applyTextRef.current?.(id, { size: c.size });
        }
      };
      reflowNow.current = runReflow;
      s.mirror.subscribe((doc, changed, origin) => {
        const prev = current;
        if (origin === LOCAL && changed.size) {
          for (const id of changed) {
            pendingReflow.add(id);
            const a = prev.nodes[id], b = doc.nodes[id];
            if (b) {
              const screen = screenOf(doc, id);
              if (screen?.id === id && a && a.size.x !== b.size.x) pendingAdaptive.add(id);
              if (b.type === "instance" && b.adaptive && a?.adaptive !== b.adaptive && screen) pendingAdaptive.add(screen.id);
              if (screen?.versionGroup && screen.id !== id) { const c = contentChanged(a, b); if (c.text || c.images) pendingContent.add(id); }
            }
            if (b?.type === "instance" && (!a || a.component !== b.component || a.derived !== b.derived || a.autoLayout !== b.autoLayout || a.size !== b.size)) pendingInstances.add(id);
            if (b?.type === "component" && a) { pendingComponents.add(id); if (!componentBefore.has(id)) componentBefore.set(id, a); }
            for (let n = b ?? a, i = 0; n?.parentId && i < 64; i++) {
              const up = doc.nodes[n.parentId];
              if (up?.type === "component") pendingComponents.add(up.id);
              n = up;
            }
          }
          queueMicrotask(runReflow);
        }
        const before = children;
        children = changed.size ? patchChildIndex(children, prev, doc, changed) : liveChildIndex(doc);
        historyForget.note(before, children, changed.size);
        current = doc;
        const p = pendingChange.current;
        pendingChange.current = { prev: p?.prev ?? prev, ids: new Set([...(p?.ids ?? []), ...(changed.size ? changed : Object.keys(doc.nodes))]) };
        setLive({ doc, children });
      });
      s.onState(() => { setSyncState(s.state); setLiveChanged(s.changed); });
      setLiveChanged(s.changed);
      setSession(s);
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setOpening(false); setPreparing(false); }
  }, [session, opening, fileId, clientId]);

  // ?edit=1 (neue Datei) oder Live-Stand mit noch nicht gespeicherten Änderungen: gleich bearbeiten (die Ansicht
  // zeigte sonst die letzte Version, eine neue Datei wäre leer); Parameter danach entfernen
  const autoEdit = useRef(editParam);
  const liveAutoTried = useRef(false);
  useEffect(() => {
    // große Dateien nicht von selbst (Bearbeiten hält den ganzen Stand zusätzlich): Hinweis mit „Bearbeiten starten“
    if (!mirrorParam && loaded?.meta.liveChanged && autoEdit.current === false && !session && canEdit && !liveAutoTried.current) { liveAutoTried.current = true; autoEdit.current = autoEditAllowed(loaded.meta); }
    if (!autoEdit.current || !loaded || !canEdit) return;
    autoEdit.current = false;
    void startEditing();
    const url = new URL(location.href);
    url.searchParams.delete("edit");
    history.replaceState(history.state, "", url);
  }, [loaded, canEdit, startEditing]);

  const stopEditing = useCallback(() => {
    if (session?.pending) void session.flush();
    const last = session?.mirror?.doc, lastChildren = liveRef.current?.children, liveDiffers = !!session && (session.changed || session.pending);
    session?.destroy();
    setSession(undefined); setLive(undefined); pendingChange.current = undefined;
    setTool((t) => (t === "comment" ? t : "select"));
    // `loaded` trägt seit dem Start den Anfangsstand des Spiegels (keine Doppelhaltung). Ohne Bearbeiten zeigt die Datei
    // die gespeicherte Version: Ist der Live-Stand gespeichert, ist das der letzte Stand des Spiegels; sonst kommt sie
    // neu vom Server, bis dahin bleibt der letzte Live-Stand sichtbar (kein Rücksprung).
    if (!session || !last) return;
    // Seitenweise geöffnete große Datei: wieder seitenweise laden statt den vollen Live-Stand zu behalten
    if (pageCache) { setDocRev((r) => r + 1); return; }
    const swap = (doc: MoqliDocument, children: Map<string, Node[]>) => setLoaded((l) => {
      if (!l || l.meta.id !== fileId) return l;
      l.ctx.doc = doc; l.ctx.children = children;
      return { ...l, doc, children };
    });
    swap(last, lastChildren ?? buildChildIndex(last));
    if (!liveDiffers) return;
    const run = ++restoreRun.current;
    api.document(fileId).then((doc) => { if (run === restoreRun.current) swap(doc, buildChildIndex(doc)); }).catch(() => {});
  }, [session, fileId, pageCache]);
  useEffect(() => () => session?.destroy(), [session]);
  const stopEditingRef = useRef(stopEditing);
  // Versionsverlauf: Version schreibgeschützt zeigen (beendet das Bearbeiten), fehlende Bilder aus der Version nachladen
  const versionLoad = useRef(0);
  const openVersion = useCallback(async (v: VersionInfo | undefined) => {
    const run = ++versionLoad.current;
    if (!v || !loaded) { setVersionView(undefined); return; }
    if (session) stopEditing();
    try {
      // Große Datei (seitenweise geöffnet): auch die Version seitenweise – aktuelle Seite zuerst, weitere beim Wechseln
      if (pageCache) {
        const { doc, cache } = await openVersionPaged(fileId, v.number, pageId, loaded.ctx.images);
        if (run !== versionLoad.current) return;
        setVersionView({ info: v, doc, children: buildChildIndex(doc), cache });
        return;
      }
      const doc = await api.versionDocument(fileId, v.number);
      const missing = Object.fromEntries(Object.entries(doc.assets).filter(([h]) => !loaded.ctx.images.has(h)));
      if (Object.keys(missing).length) for (const [h, b] of await api.versionImages(fileId, v.number, missing)) loaded.ctx.images.set(h, b);
      if (run !== versionLoad.current) return;
      setVersionView({ info: v, doc, children: buildChildIndex(doc) });
    } catch (e) { notify((e as Error).message, "error"); }
  }, [fileId, loaded, session, stopEditing, pageCache, pageId]);
  const versionActions = useVersionActions(loaded?.meta, useCallback(() => setDocRev((r) => r + 1), []));
  stopEditingRef.current = stopEditing;

  const saveVersion = useCallback(async (label: string | undefined) => {
    if (!session) return;
    await session.flush();
    if (session.pending) { notify("Änderungen sind noch nicht beim Server – bitte gleich noch einmal versuchen.", "info"); return; }
    try {
      const r = await api.saveLiveVersion(fileId, label);
      // Serverwert übernehmen: Änderungen anderer während des Speicherns halten den Stand „geändert“
      session.setChanged(r.changed ?? false, r.file.version);
      // Antwort trägt nur die Dateifelder (ohne Rolle, Projekt …): ergänzen statt ersetzen
      setLoaded((l) => l && { ...l, meta: { ...l.meta, ...r.file } });
      const s = r.changes.summary;
      notify(`Version ${r.file.version} gespeichert – ${s.nodesChanged + s.nodesAdded + s.nodesRemoved} Ebenen geändert.`, "success");
    } catch (e) { notify((e as Error).message, "error"); }
  }, [session, fileId]);
  // Andere Personen (je Person einmal; die eigenen anderen Tabs zählen mit, damit man ihnen folgen kann)
  // je Person die zuletzt aktive Verbindung (Seitenwechsel, Auswahl), damit man nicht einem ruhenden Tab folgt; Reihenfolge bleibt
  const others = (() => {
    const key = (p: Presence) => p.user?.id ?? p.clientId;
    const best = new Map<string, Presence>();
    for (const p of presence) if (p.clientId !== clientId && (best.get(key(p))?.at ?? -1) < (p.at ?? 0)) best.set(key(p), p);
    return presence.filter((p) => best.get(key(p)) === p);
  })();
  const mine = presence.find((p) => p.clientId === clientId);

  // Ansicht mit gewählten Variablen-Modes (gebundene Farben ersetzt); Caches für Pfade und Bilder werden geteilt.
  // Dokument und Kindindex der Ansicht hängen nicht an `imgRev`: Kommen nur Bilder an, bleiben sie dieselben Objekte –
  // sonst sähe die Szene (gleiche Grundlage?) bei Mode- und Sprachansichten jedes Bild als neue Grundlage und baute
  // die ganze Seite neu auf (Review-Korrekturen Darstellung)
  const viewDoc = useMemo(() => {
    if (!loaded) return undefined;
    const current = versionView?.doc ?? live?.doc ?? loaded.doc;
    const plan = versionView ? undefined : proposalPreview?.plan ?? aiPreview?.plan;
    const base = plan ? applyProposalPlan(current, plan) : current;
    const currentChildren = versionView ? versionView.children : live ? live.children : current === loaded.doc ? loaded.children : undefined;
    let doc = modeView(base, modes);
    const motionAt = versionView ? undefined : motionTl.preview;
    // Grundstand für „was ist betroffen?“ nach Änderungen (dirtyTops): ohne Mode-Überlagerung und Sprachansicht, sonst
    // liefen Musterquellen und Verweisindex je Änderung über alle Knoten durch die Überlagerung (die Zeitleiste ändert
    // Knoten der Ansicht selbst, dort zählt weiter die Ansicht)
    const dirtyBase = motionAt ? undefined : { doc: base, children: base === current ? currentChildren : undefined };
    if (doc === loaded.doc && !langHook && !outlineView && !motionAt) return { doc, children: undefined, dirtyBase };
    let children = doc === current && versionView ? versionView.children : doc === current && live ? live.children
      : viewChildren(doc, current, currentChildren) ?? buildChildIndex(doc);
    // Abspielkopf der Zeitleiste: animierte Werte nur in der Ansicht, das Dokument bleibt unverändert
    if (motionAt) { const next = previewAt(doc, motionAt.ids, motionAt.time); children = patchChildren(children, next, motionAt.ids); doc = next; }
    // Sprachansicht: gleiche Knoten, Texte beim Zeichnen ersetzt; neue Glyphen in eigener Pfadtabelle
    if (langHook) doc = { ...doc, paths: layeredPaths(doc.paths, langHook.paths) };
    return { doc, children, dirtyBase };
  }, [loaded, modes, live, versionView, proposalPreview?.plan, aiPreview?.plan, langHook, outlineView, motionTl.preview]);
  const view = useMemo(() => {
    if (!loaded || !viewDoc) return undefined;
    const { doc, children, dirtyBase } = viewDoc;
    if (!children) return { doc, ctx: loaded.ctx, dirtyBase };
    const ctx: RenderContext = { ...loaded.ctx, doc, children, ...(langHook ? { textHook: langHook.hook } : {}), ...(outlineView ? { outline: true } : {}), ...(Object.keys(modes).length ? { modes } : {}) };
    return { doc, ctx, dirtyBase };
  }, [loaded, viewDoc, imgRev]); // eslint-disable-line react-hooks/exhaustive-deps
  // (nach `view`: loadedPageIds liest in der seitenweisen Ansicht view.doc)
  // Bildschirme aller Seiten für Prototyp-Ziele und Usability-Tests (Strang Q): Ansicht gespeichert, Bearbeiten live
  const loadedPagesKey = wholeFileExport ? loadedPageIds().join(",") : "";
  const wholeFrames = useMemo(() => (wholeFileExport ? { fileId, version: indexVersion, live: !partialView, loaded: loadedPagesKey ? loadedPagesKey.split(",") : [] } : undefined),
    [wholeFileExport, fileId, indexVersion, partialView, loadedPagesKey]);
  const modeCollections = useMemo(() => { const d = live?.doc ?? loaded?.doc; return (d ? colorModeCollections(d).map((id) => d.variableCollections[id]!) : []).sort((a, b) => a.name.localeCompare(b.name)); }, [loaded, live?.doc]);

  // KI-Vorschläge als Verbindungen (die vorhandenen sammelt useProtoCanvas, Welle 12.2)
  const protoLinks = useMemo<ProtoLink[] | undefined>(() => {
    if (mode !== "prototype" || !protoSuggest) return undefined;
    return suggestionLinks(protoSuggest.links, protoSuggest.accepted).map((l) => (l.from === protoHot ? { ...l, hot: true } : l));
  }, [mode, protoSuggest, protoHot]);

  // Prototyp-Link: sobald die Seite steht, ab dem genannten Bildschirm präsentieren
  useEffect(() => {
    const p = presentOnce.current;
    if (!p || !view || !pageId || !scene) return;
    presentOnce.current = undefined;
    setPlaying(p !== "1" && view.doc.nodes[p] ? { start: p } : {});
  }, [view, pageId, scene]);

  // Prüfansicht: alle obersten Frames der Seite prüfen und als Markierungen zeichnen
  // Regelwerk von Organisation und Projekt: Prüfregeln für Prüfmodus und Inspektor
  const [designLint, setDesignLint] = useState<LintConfig>();
  useEffect(() => {
    if (!fileId || !user) return;
    let off = false;
    api.fileDesignRules(fileId).then((r) => { if (!off) setDesignLint(r.lint); }, () => {});
    return () => { off = true; };
  }, [fileId, user, rtKey]);

  // Vorschau eines Vorschlags: Befunde des Regelwerks an den neuen bzw. geänderten Ebenen (wie die Antwort an den Agenten)
  const proposalFindings = useMemo<ProposalFinding[] | undefined>(() => {
    const plan = proposalPreview?.plan;
    if (!plan || !scene || !view) return undefined;
    const mine = new Set([...plan.created.map((n) => n.id), ...Object.keys(plan.updated)]);
    const lintCtx = lintContext(view.doc);
    const tops = new Set<string>();
    for (const id of mine) {
      let n = view.doc.nodes[id];
      for (let i = 0; n?.parentId && view.doc.nodes[n.parentId]?.type !== "page" && i < 200; i++) n = view.doc.nodes[n.parentId];
      if (n) tops.add(n.id);
    }
    const out: ProposalFinding[] = [];
    for (const top of scene.hits) {
      if (top.depth !== 0 || !tops.has(top.address)) continue;
      for (const i of lintTree(view.doc, top.resolved, designLint ?? {}, lintCtx)) if (i.severity !== "info" && mine.has(i.address.split(";")[0]!)) out.push({ address: i.address, name: i.name, message: i.message, severity: i.severity });
    }
    return out;
  }, [proposalPreview?.plan, scene, view, designLint]);

  // Prüfbefunde der Seite (Strang AL): Barrierefreiheit, Plattform, Textlänge und Lint aller obersten Frames in Scheiben
  // statt am Stück bei jeder Änderung (Seite mit einem Bildschirm aus 8.000 Ebenen: ≈ 150 ms); bis sie fertig sind, stehen
  // die vorigen Befunde. Auf großen Seiten erst nach der letzten Änderung (beim Ziehen also am Ende, spätestens nach 1 s),
  // kleine Seiten am Stück wie bisher; andere Prüfbereiche gewählt → sofort.
  const checkKinds = mode === "checks" ? checkSel.filter((c) => c !== "notes") : [];
  const checkDoc = view?.doc;
  const { value: checkFindings, running: checksRunning } = useSteps(
    checkKinds.length && scene && checkDoc ? () => pageCheckSteps(scene, checkDoc, checkKinds, Object.fromEntries(a11y), designLint ?? {},
      () => (checkKinds.includes("lint") ? (partialView && componentIdx ? wholeFileLintContext(lintContext(checkDoc), componentIdx) : lintContext(checkDoc)) : undefined)) : undefined,
    [scene, checkDoc, a11y, designLint, partialView, componentIdx],
    { sync: !scene || scene.hits.length < LATER_LAYERS, immediate: checkKinds.join(",") });

  const markers = useMemo<Marker[] | undefined>(() => {
    const checks = mode === "checks" ? checkSel : checkSel.filter((c) => c === "notes");
    const shownPlan = proposalPreview?.plan ?? aiPreview?.plan;
    const targets = shownPlan ? proposalTargets(shownPlan) : [];
    if ((!checks.length && !targets.length) || !scene || !view) return undefined;
    const out: Marker[] = [];
    // Vorschau eines Vorschlags: betroffene Ebenen hervorheben
    const created = new Set(shownPlan?.created.map((n) => n.id));
    for (const id of targets) { const h = scene.byAddress.get(id); if (h) out.push({ bounds: h.bounds, kind: "change", label: created.has(id) ? "neu" : "geändert" }); }
    if (proposalPreview?.plan && !checks.includes("lint")) for (const f of proposalFindings ?? []) { const h = scene.byAddress.get(f.address); if (h) out.push({ bounds: h.bounds, kind: f.severity, message: f.message, address: f.address }); }
    if (checks.includes("notes")) {
      let i = 0;
      const cats = annotationCategories(view.doc), known = new Set(cats.map((c) => c.id));
      for (const a of annotations) {
        const h = scene.byAddress.get(a.address);
        if (!h || a.missing) continue;
        if (!annotationShown(a, hiddenCats, known)) continue;
        const color = cats.find((c) => c.id === a.category?.id)?.color;
        if (a.kind === "measure") { const t = scene.byAddress.get(a.measureTo!.address); if (t) out.push({ bounds: h.bounds, to: t.bounds, kind: "measure", ...(color ? { color } : {}) }); }
        else out.push({ bounds: h.bounds, kind: "note", label: String(++i), ...(color ? { color } : {}) });
      }
    }
    // Befunde aus einer noch laufenden Rechnung: Ebenen, die es nicht mehr gibt, gleich weglassen
    if (checks.some((c) => c !== "notes")) for (const m of checkFindings ?? []) if (!m.address || scene.byAddress.has(m.address)) out.push(m);
    return mergeFindings(out);
  }, [checkSel, mode, scene, view, checkFindings, annotations, hiddenCats, proposalPreview?.plan, aiPreview?.plan, proposalFindings]);

  // Befunde der Seite der Reihe nach durchgehen (Modus „Prüfen“)
  const findings = useMemo(() => (markers ?? []).filter((m) => m.message && m.address && (m.kind === "error" || m.kind === "warning"))
    .sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x), [markers]);
  const findingAt = findings.findIndex((m) => m.address === selected);
  const stepFinding = (d: number) => {
    if (!findings.length) return;
    const cur = findingAt < 0 ? (d > 0 ? -1 : findings.length) : findingAt;
    const m = findings[(cur + d + findings.length) % findings.length]!;
    select(m.address!);
    const pad = Math.max(m.bounds.w, m.bounds.h) * 1.5 + 40;
    canvas.current?.fit({ x: m.bounds.x - pad, y: m.bounds.y - pad, w: m.bounds.w + 2 * pad, h: m.bounds.h + 2 * pad });
  };

  // Vorschläge von Agenten (neu laden bei Live-Ereignissen); Vorschau auffrischen, wenn sich der Stand ändert
  useEffect(() => {
    if (!user) return;
    let off = false;
    api.proposals(fileId).then((l) => { if (!off) setProposals(l); }).catch(() => {});
    return () => { off = true; };
  }, [fileId, user, rtKey]);
  const previewProposal = useCallback((id: string | undefined) => {
    if (!id) { setProposalPreview(undefined); return; }
    api.proposalPreview(fileId, id).then((r) => {
      setProposalPreview((cur) => ({ id, plan: r.plan, error: r.error, zoomed: cur?.id === id ? cur.zoomed : false }));
      if (r.plan) {
        // Vorschau auf der Seite des Vorschlags zeigen
        const doc = applyProposalPlan(live?.doc ?? loaded!.doc, r.plan);
        const first = proposalTargets(r.plan)[0];
        const page = first ? pageOf(doc, first) : undefined;
        if (page && page !== pageId) setPage(page);
      }
    }).catch((e: Error) => notify(e.message, "error"));
  }, [fileId, live, loaded, pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const p = proposalPreview && proposals.find((x) => x.id === proposalPreview.id);
    if (proposalPreview && (!p || p.status !== "open")) setProposalPreview(undefined);
  }, [proposals]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!proposalPreview?.plan || proposalPreview.zoomed || !scene) return;
    const bounds = proposalTargets(proposalPreview.plan).map((id) => scene.byAddress.get(id)?.bounds).filter((b) => !!b);
    if (!bounds.length) return;
    const x = Math.min(...bounds.map((b) => b.x)), y = Math.min(...bounds.map((b) => b.y));
    const w = Math.max(...bounds.map((b) => b.x + b.w)) - x, h = Math.max(...bounds.map((b) => b.y + b.h)) - y;
    // Mit Umfeld zeigen (die Änderung im Zusammenhang)
    const m = Math.max(w, h) * 0.75;
    canvas.current?.fit({ x: x - m, y: y - m, w: w + 2 * m, h: h + 2 * m });
    setProposalPreview((cur) => cur && { ...cur, zoomed: true });
  }, [scene, proposalPreview]);
  const applyProposal = useCallback(async (p: Proposal) => {
    setProposalBusy(p.id);
    try {
      // Angenommen wird ins Live-Dokument – dafür in den Bearbeitungsmodus wechseln, damit man das Ergebnis sieht
      if (!session) await startEditing();
      const r = await api.applyProposal(fileId, p.id);
      setProposalPreview(undefined);
      setProposals((l) => l.map((x) => (x.id === r.id ? r : x)));
      notify(`„${p.title}“ angenommen – als Version speichern, wenn es so bleiben soll.`, "success");
    } catch (e) { notify((e as Error).message, "error"); } finally { setProposalBusy(undefined); }
  }, [fileId, session, startEditing]);
  const discardProposal = useCallback(async (p: Proposal) => {
    if (!(await confirmAction({ title: `Vorschlag „${p.title}“ verwerfen?`, confirm: "Verwerfen", danger: true }))) return;
    setProposalBusy(p.id);
    try {
      const r = await api.discardProposal(fileId, p.id);
      if (proposalPreview?.id === p.id) setProposalPreview(undefined);
      setProposals((l) => l.map((x) => (x.id === r.id ? r : x)));
    } catch (e) { notify((e as Error).message, "error"); } finally { setProposalBusy(undefined); }
  }, [fileId, proposalPreview?.id]);
  const openProposals = proposals.filter((p) => p.status === "open").length;

  // Annotationen und Maße (neu laden bei Roundtrip-Ereignissen und neuen Versionen)
  useEffect(() => {
    let off = false;
    api.annotations(fileId).then((list) => { if (!off) setAnnotations(list); }, () => {});
    return () => { off = true; };
  }, [fileId, rtKey, annRev, loaded?.meta.version]);

  // Entwicklungsstatus der Frames (Punkte an den Namen, Kontextmenü); neu bei Roundtrip-Ereignissen und Versionen
  const [devItems, setDevItems] = useState<DevItem[]>([]);
  const [devRev, setDevRev] = useState(0);
  useEffect(() => {
    if (!fileId || !canInspect) return;
    let off = false;
    api.devItems(fileId).then((list) => { if (!off) setDevItems(list); }, () => {});
    return () => { off = true; };
  }, [fileId, canInspect, rtKey, devRev, loaded?.meta.version]);
  const frameStatus = useMemo(() => {
    const m = new Map<string, DevStatus | "changed">();
    for (const i of devItems) if (i.status) m.set(i.nodeId, i.changedSince ? "changed" : i.status);
    return m.size ? m : undefined;
  }, [devItems]);
  const setFrameDev = useCallback((nodeId: string, status: DevStatus | null) => {
    void api.setDev(fileId, nodeId, { status }).then((r) => { setDevRev((x) => x + 1); if (r?.rules) notify(rulesNote(r.rules), "info"); else notify(status ? `Status: ${DEV_STATUS_LABEL[status]}` : "Status entfernt"); }, (e: Error) => notify(e.message, "error"));
  }, [fileId]);

  // Barrierefreiheits-Annotationen (neu laden bei Roundtrip-Ereignissen)
  useEffect(() => {
    if (!fileId) return;
    let off = false;
    api.a11y(fileId).then((list) => { if (!off) setA11y(new Map(list.map((i) => [i.address, i]))); }, () => {});
    return () => { off = true; };
  }, [fileId, rtKey]);

  // Szene der Seite aufbauen (Bilder aufzeichnen + Trefferliste)
  useEffect(() => {
    if (!view || !pageId) return;
    // Seitenweises Ansehen: Seite noch nicht geladen – Ladeanzeige statt leerer Seite, das Paket kommt nach
    if (!hasPage(view.doc, pageId)) {
      sceneBuild.cancel();
      rebuilding.current = false;
      setStatus("Lade Seite …");
      retire(sceneRef.current);
      sceneRef.current = undefined;
      scenePage.current = undefined;
      setScene(undefined);
      return;
    }
    // Nur Bilder neu, wenn sich außer `imgRev` keine Grundlage der Ansicht geändert hat (der Live-Stand kann Knoten an
    // Ort und Stelle ändern, das sähe ein Vergleich des Kontexts nicht)
    const settings = [loaded, modes, versionView, proposalPreview?.plan, aiPreview?.plan, langHook, outlineView, motionTl.preview];
    const last = sceneDeps.current;
    const sameSettings = !!last && last.settings.length === settings.length && settings.every((d, i) => d === last.settings[i]);
    const sameBase = sameSettings && last.live === live;
    sceneDeps.current = { settings, live };
    // Aufbau in Portionen läuft und nur der Live-Stand hat sich geändert (bzw. nur Bilder kamen an): weiterlaufen lassen
    // und die Änderungen in `pendingChange` sammeln – nach dem Übernehmen zeichnet der Änderungsweg unten nur die
    // betroffenen Frames neu. Bisher begann der Aufbau bei jeder Änderung von vorn und wurde auf großen Seiten bei
    // laufendem Bearbeiten nie fertig (Review-Korrekturen Darstellung). Neu nur bei anderer Seite bzw. anderen
    // Einstellungen (Modes, Umriss, Sprache, Version …) oder einer Änderung ohne bekannte Knoten.
    if (sameSettings && scenePage.current === pageId && sceneBuild.building(pageId) && (sameBase || pendingChange.current)) {
      sceneBuild.bump();
      return;
    }
    if (!sameBase) sceneBuild.cancel();
    // Nach Änderungen im Editor: nur betroffene oberste Frames neu aufzeichnen, ohne die Ansicht zu verlassen
    const change = pendingChange.current;
    pendingChange.current = undefined;
    const cur = sceneRef.current;
    /** fertig aufgebaut: inzwischen gesammelte Änderungen nachziehen (Effekt erneut anstoßen) */
    const built = () => { if (pendingChange.current) setSceneKick((k) => k + 1); };
    // Große Seite ganz neu (Wechsel Version → Live-Stand, Seite kommt an, Komponente geändert): in Portionen aufbauen,
    // die bisherige Szene bleibt bis dahin sichtbar (sonst blockierte der Aufbau den Tab sekundenlang, Strang W).
    // Kein eigenes Abbrechen: `start` setzt einen Aufbau mit gleicher Grundlage fort (ankommende Bilder werden am Ende
    // nachgezogen) und bricht nur bei anderer Grundlage ab
    const sliced = () => {
      rebuilding.current = true;
      sceneBuild.start(view.ctx, pageId, (s) => {
        rebuilding.current = false;
        retire(sceneRef.current);
        sceneRef.current = s;
        setScene(s);
        built();
      });
    };
    const big = !!cur && cur.hits.length > BIG_SCENE;
    if (change && cur && scenePage.current === pageId && !rebuilding.current) {
      sceneBuild.cancel();
      // Grundstand ohne Mode-/Sprachüberlagerung vergleichen (vorher und nachher roh, ohne Umweg über die Überlagerung)
      const after = view.dirtyBase?.doc ?? view.doc;
      const dirty = dirtyTops(change.prev, after, change.ids, pageId, view.dirtyBase?.children ?? view.ctx.children);
      // „alles neu“ (z. B. Komponente der Hülle neu angekommen): nach Inhalt vergleichen, nur Geändertes neu (Strang AA)
      const reused = dirty === "all" ? reuseScene(cur, view.ctx, pageId, { ...change, next: after }) : undefined;
      if (reused) { retire(cur); sceneRef.current = reused; setScene(reused); return; }
      if (dirty === "all" && big) { sliced(); return; }
      // große Frames: nur die geänderten Teilbilder neu aufzeichnen (Strang AI); müsste ein großer Frame ganz neu
      // aufgezeichnet werden (z. B. Komponente darin geändert), in Portionen – die bisherige Szene bleibt bis dahin stehen
      const changed = { prev: change.prev, next: after, ids: change.ids };
      if (dirty !== "all" && heavyUpdate(cur, pageId, dirty, changed)) {
        rebuilding.current = true;
        sceneBuild.update(cur, view.ctx, pageId, dirty, changed, (s) => {
          rebuilding.current = false;
          retire(sceneRef.current);
          sceneRef.current = s;
          setScene(s);
          built();
        });
        return;
      }
      const next = dirty === "all" ? buildPageScene(view.ctx, pageId) : updatePageScene(cur, view.ctx, pageId, dirty, { changed });
      retire(cur);
      sceneRef.current = next;
      setScene(next);
      return;
    }
    // Gleiche Seite ohne bekannte Änderung (z. B. Modes, neuer Live-Stand): neu aufbauen, ohne die Zeichenfläche
    // abzubauen – sonst springt die Ansicht zurück auf „alles zeigen“. Kamen nur Bilder an, zeichnet die Szene nur
    // die betroffenen Frames neu auf (docs/19, 1.5)
    if (cur && scenePage.current === pageId) {
      const onlyImages = sameBase && !rebuilding.current && sceneBuild.refresh(cur, view.ctx, pageId, (s) => {
        if (sceneRef.current !== cur) { s.dispose(); return; }
        retire(cur);
        sceneRef.current = s;
        setScene(s);
      });
      if (onlyImages) return;
      // neue Grundlage (Version → Live-Stand): inhaltsgleiche Frames behalten statt alles neu aufzuzeichnen (Strang AA)
      const reused = rebuilding.current ? undefined : reuseScene(cur, view.ctx, pageId);
      if (reused) { retire(cur); sceneRef.current = reused; setScene(reused); return; }
      if (big || rebuilding.current) { sliced(); return; }
      const next = buildPageScene(view.ctx, pageId);
      retire(cur);
      sceneRef.current = next;
      setScene(next);
      return;
    }
    rebuilding.current = false;
    setStatus("Bereite Seite vor …");
    retire(sceneRef.current);
    sceneRef.current = undefined;
    setScene(undefined);
    scenePage.current = pageId;
    // in Portionen aufbauen, damit der Tab bei großen Seiten bedienbar bleibt (docs/19, 1.5)
    sceneBuild.start(view.ctx, pageId, (s, ms) => {
      sceneRef.current = s;
      console.info(`Seite aufgebaut: ${s.pictures.length} Frames, ${s.hits.length} Ebenen, ${Math.round(ms)} ms`);
      setScene(s);
      setScenePageId(pageId);
      built();
    });
  }, [view, pageId, sceneKick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const list = retired.current.filter((r) => r !== scene);
    retired.current = retired.current.filter((r) => r === scene);
    // abgelöste Szenen ganz leeren – alte Render-Closures halten sie sonst samt Treffern fest (Strang U)
    for (const r of list) releaseScene(r);
  }, [scene]);
  // nach großen Änderungen (Seite geladen/freigegeben) alte Live-Stände leeren, sobald kein Vergleich mehr aussteht
  useEffect(() => {
    historyForget.run(session?.mirror, !!pendingChange.current, [loaded?.children, loaded?.ctx.children]);
  }, [live, scene]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { sceneBuild.cancel(); for (const r of retired.current) r.dispose(); sceneRef.current?.dispose(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setParam = (key: string, value: string | undefined) => {
    const url = new URL(location.href);
    if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    history.replaceState(null, "", url);
  };

  const select = useCallback((address: string | undefined) => {
    if (measureFrom && address && address !== measureFrom) {
      const from = measureFrom;
      setMeasureFrom(undefined);
      void api.addAnnotation(fileId, { address: from, measureTo: address }).then(() => { setAnnRev((r) => r + 1); notify("Maß angeheftet"); }, (e: Error) => notify(e.message, "error"));
      return;
    }
    setSelected(address); setParam("node", address);
    setSelection(address ? [address] : []);
  }, [measureFrom, fileId]);

  /** ⇧ + Klick: Ebene zur Auswahl hinzufügen bzw. entfernen */
  const onCanvasSelect = useCallback((address: string | undefined, additive?: boolean) => {
    if (!additive || !address) { select(address); return; }
    setSelection((list) => {
      const next = list.includes(address) ? list.filter((a) => a !== address) : [...list, address];
      const primary = next[next.length - 1];
      setSelected(primary); setParam("node", primary);
      return next;
    });
  }, [select]);
  const selectMany = useCallback((list: string[]) => {
    setSelection(list);
    const primary = list[list.length - 1];
    setSelected(primary); setParam("node", primary);
  }, []);

  const setPage = (id: string) => { select(undefined); setDraft(undefined); navigate(`/file/${fileId}?page=${encodeURIComponent(id)}${activeThread ? `&comment=${activeThread}` : ""}${mirrorParam ? "&mirror=1" : ""}`); };
  const setPageRef = useRef(setPage);
  setPageRef.current = setPage;

  // ---- Beobachtungsmodus und Spotlight ----
  const followers = presence.filter((p) => p.following === clientId).length;
  const spotlightBy = presence.find((p) => p.spotlight && p.clientId !== clientId);
  const dismissedSpot = useRef<string>(undefined);
  // Spotlight eines anderen: automatisch folgen (einmal je Spotlight; wer aussteigt, bleibt draußen)
  useEffect(() => {
    if (mirrorParam) return;
    if (spotlightBy && dismissedSpot.current !== spotlightBy.clientId && followingRef.current?.clientId !== spotlightBy.clientId) {
      setSpotlight(false);
      setFollowing({ clientId: spotlightBy.clientId, spotlight: true });
    }
    if (!spotlightBy) {
      dismissedSpot.current = undefined;
      // aus einer anderen Datei mitgekommen: Die präsentierende Person ist vielleicht noch nicht da (Karenz unten)
      if (followingRef.current?.spotlight && !followingRef.current.since) setFollowing(undefined);
    }
  }, [spotlightBy?.clientId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Wem man folgt, der hat die Datei verlassen (in eine andere Datei gewechselt: siehe Übergabe unten). Nach einem
  // Wechsel mitgekommen: höchstens `FOLLOW_ARRIVE_MS` auf die gefolgte Person warten
  const [arriveTick, setArriveTick] = useState(0);
  /** Name der gefolgten Person (für Hinweise, wenn sie nicht mehr in der Präsenz steht) */
  const lastLeadName = useRef<string>(undefined);
  { const lead = following && presence.find((p) => p.clientId === following.clientId); if (lead) lastLeadName.current = lead.user?.name ?? "Gast"; }
  useEffect(() => {
    // wechselt gerade mit in eine andere Datei (Zugriff wird geprüft)
    if (!following || following.moving) return;
    const lead = presence.find((p) => p.clientId === following.clientId);
    if (lead) { if (following.since) setFollowing({ clientId: following.clientId, spotlight: following.spotlight }); return; }
    const wait = following.since ? following.since + FOLLOW_ARRIVE_MS - Date.now() : 0;
    if (wait > 0) { const t = setTimeout(() => setArriveTick((n) => n + 1), wait); return () => clearTimeout(t); }
    setFollowing(undefined);
    const who = following.name ?? lastLeadName.current;
    notify(following.since ? `${who ?? "Die Person, der du folgst,"} ist hier nicht angekommen – Folgen beendet.` : `${who ?? "Die Person, der du folgst,"} hat die Datei verlassen – Folgen beendet.`, "info");
  }, [presence, following, arriveTick]);
  // Gefolgte Person wechselt in eine andere Datei: mitkommen, wenn der Zugriff reicht (sonst Hinweis statt stummer Sperre)
  handoffRef.current = (h) => {
    if (mirrorParam) { if (h.clientId === mirrorTargetId) { followInto(h.fileId, h.next, false); navigate(`/file/${encodeURIComponent(h.fileId)}?mirror=1`); } return; }
    const f = followingRef.current;
    if (!f || h.clientId !== f.clientId) return;
    const name = presence.find((p) => p.clientId === h.clientId)?.user?.name ?? lastLeadName.current ?? "Gast";
    // gleich danach verschwindet sie aus der Präsenz: bis die Zugriffsprüfung zurück ist, nicht als „verlassen“ werten
    setFollowing({ ...f, moving: true, name });
    void api.getFile(h.fileId).then((meta) => {
      if (followingRef.current?.clientId !== h.clientId) return;
      followInto(h.fileId, h.next, !!h.spotlight || f.spotlight, name);
      const q = new URLSearchParams();
      if (h.pageId) q.set("page", h.pageId);
      if (h.nodeId) q.set("node", h.nodeId);
      notify(`Du folgst ${name} nach „${meta.name}“.`, "info");
      navigate(`/file/${encodeURIComponent(h.fileId)}${q.size ? `?${q}` : ""}`);
    }, () => {
      if (followingRef.current?.clientId !== h.clientId) return;
      stopFollowing();
      notify(`${name} hat eine Datei geöffnet, auf die du keinen Zugriff hast – Folgen beendet.`, "info");
    });
  };
  const stopFollowing = useCallback(() => {
    const f = followingRef.current;
    if (!f) return;
    if (f.spotlight) dismissedSpot.current = f.clientId;
    followRect.current = undefined;
    setFollowing(undefined);
  }, []);
  const follow = useCallback((id: string) => {
    if (followingRef.current?.clientId === id) { stopFollowing(); return; }
    setSpotlight(false);
    followRect.current = undefined;
    setFollowing({ clientId: id, spotlight: false });
  }, [stopFollowing]);
  // Nach Seitenwechsel den zuletzt gemeldeten Bereich zeigen (nach dem Einpassen der neuen Seite)
  useEffect(() => {
    const r = followRect.current;
    if (following && r && scene && r.pageId === pageId) canvas.current?.show(r);
  }, [scene, pageId, following]);
  // Als gefolgte Person in eine andere Datei wechseln: die Folgenden kommen mit (Ziel und künftige Verbindung ankündigen)
  const followersRef = useRef(followers);
  followersRef.current = followers;
  const spotlightRef = useRef(spotlight);
  spotlightRef.current = spotlight;
  useEffect(() => onNavigate((to) => {
    const m = /^\/file\/([^/?#]+)/.exec(to.pathname);
    const target = m ? decodeURIComponent(m[1]!) : undefined;
    if (!target || target === fileId || !followersRef.current || mirrorParam) return;
    const next = handOver(target, spotlightRef.current);
    const pageTo = to.searchParams.get("page") ?? undefined, nodeTo = to.searchParams.get("node") ?? undefined;
    void api.handoff(fileId, { clientId, fileId: target, next, ...(pageTo ? { pageId: pageTo } : {}), ...(nodeTo ? { nodeId: nodeTo } : {}), ...(spotlightRef.current ? { spotlight: true } : {}) }).catch(() => {});
  }), [fileId, clientId, mirrorParam]);
  // Eigene Ansicht an Folgende senden, solange jemand folgt
  useEffect(() => {
    if (!followers) return;
    const push = () => {
      const r = canvas.current?.visible();
      const pid = pageIdRef.current;
      if (r && pid) sendView({ pageId: pid, ...r });
    };
    push();
    return viewStore.subscribe(push);
  }, [followers, pageId, scene, viewStore, sendView]);

  // ---- Telefon-Spiegelung (?mirror=1) ----
  // Live-Dokument nur lesend öffnen; Änderungen aus dem Editor kommen über die SSE-Ereignisse
  useEffect(() => {
    if (!mirrorParam || !loaded) return;
    let off = false, opened: LiveSession | undefined;
    void LiveSession.open(fileId, clientId).then((s) => {
      if (off) { s.destroy(); return; }
      opened = s;
      let current = s.mirror.doc;
      let children = liveChildIndex(current);
      setLive({ doc: current, children });
      s.mirror.subscribe((doc, changed) => {
        const prev = current;
        children = changed.size ? patchChildIndex(children, prev, doc, changed) : liveChildIndex(doc);
        current = doc;
        const p = pendingChange.current;
        pendingChange.current = { prev: p?.prev ?? prev, ids: new Set([...(p?.ids ?? []), ...(changed.size ? changed : Object.keys(doc.nodes))]) };
        setLive({ doc, children });
      });
      setMirrorSession(s);
    }, (e: Error) => notify(e.message, "error"));
    return () => { off = true; opened?.destroy(); setMirrorSession(undefined); setLive(undefined); };
  }, [mirrorParam, !!loaded, fileId, clientId, mirrorRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const mirrorLead = mirrorParam ? mirrorTarget(presence, { clientId, userId: user?.id }) : undefined;
  useEffect(() => { if (mirrorParam) setMirrorTargetId(mirrorLead?.clientId); }, [mirrorParam, mirrorLead?.clientId]);
  // Seite der gefolgten Verbindung übernehmen
  useEffect(() => {
    if (mirrorLead?.pageId && mirrorLead.pageId !== pageId && view?.doc.nodes[mirrorLead.pageId]) setPage(mirrorLead.pageId);
  }, [mirrorLead?.pageId, pageId, view?.doc]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bildschirm: Auswahl, sonst Mitte der Ansicht; ohne Treffer bleibt der bisherige stehen
  const [mirrorShown, setMirrorShown] = useState<string>();
  useEffect(() => {
    if (!mirrorParam || !view || !scene || !pageId) return;
    const screens = screensOf(view.ctx, pageId).frames.flatMap((n) => { const h = scene.byAddress.get(n.id); return h ? [{ id: n.id, bounds: h.bounds }] : []; });
    const lead = mirrorLead?.pageId === pageId ? mirrorLead : undefined;
    const next = mirrorScreen(view.doc, screens, lead?.selection, mirrorView?.pageId === pageId ? mirrorView : undefined);
    setMirrorShown((cur) => next ?? (cur && screens.some((x) => x.id === cur) ? cur : screens.find((x) => view.doc.nodes[x.id]?.prototype?.start)?.id ?? screens[0]?.id));
  }, [mirrorParam, view, scene, pageId, mirrorLead?.pageId, mirrorLead?.selection, mirrorView]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomTo = useCallback((address: string) => {
    const hit = scene?.byAddress.get(address);
    if (hit) { select(address); canvas.current?.fit(hit.bounds); }
  }, [scene, select]);
  /** Agenten-Präsenz (Welle 10.5): Bereich zeigen, an dem ein Agent arbeitet (auch auf einer anderen Seite) */
  const focusAgent = useCallback((a: AgentActivity) => {
    const r = a.rect;
    if (!r) return;
    if (a.pageId && a.pageId !== pageIdNow.current) { setPageRef.current(a.pageId); setTimeout(() => canvas.current?.fit(r), 400); return; }
    canvas.current?.fit(r);
  }, []);

  // nach dem Einfügen (Muster u. a.): auswählen und hinzoomen, sobald die Szene den Knoten kennt
  const pendingZoom = useRef<string | undefined>(undefined);

  // Rückgängig/Wiederholen stellt die Auswahl zum Zeitpunkt des Schritts wieder her (Welle 8.5, wie Figma): jeder neue
  // Schritt merkt sich die Auswahl davor, beim Zurücknehmen kommt sie wieder (nur Ebenen, die es auf der Seite gibt)
  const selectionNow = useRef(selection);
  selectionNow.current = selection;
  const pageIdNow = useRef(pageId);
  pageIdNow.current = pageId;
  useEffect(() => {
    if (!session) return;
    const undo = session.undo;
    const added = (e: { stackItem: { meta: Map<unknown, unknown> } }) => { if (!e.stackItem.meta.has("selection")) e.stackItem.meta.set("selection", [...selectionNow.current]); };
    const popped = (e: { stackItem: { meta: Map<unknown, unknown> } }) => {
      const sel = e.stackItem.meta.get("selection");
      if (!Array.isArray(sel)) return;
      const next = restorableSelection(session.mirror.doc, sel as string[], pageIdNow.current);
      // nach dem Anwenden des Schritts (Spiegel und Szene folgen im selben Durchlauf)
      queueMicrotask(() => selectMany(next));
    };
    undo.on("stack-item-added", added);
    undo.on("stack-item-popped", popped);
    return () => { undo.off("stack-item-added", added); undo.off("stack-item-popped", popped); };
  }, [session, selectMany]);

  // Seitenweise Live-Sitzung (docs/19a 3.4): Seite beim Wechsel nachladen (Seiten-Doc und Hülle), verlassene Seiten ohne
  // eigene Bearbeitung gibt die Sitzung frei (Strang F); bis dahin zeigt die Fläche den Ladekreis
  useEffect(() => {
    if (!session?.paged || !pageId) return;
    void session.showPage(pageId).catch((e: Error) => notify(`Seite nicht ladbar: ${e.message}`, "error"));
  }, [session, pageId]);
  // angesehene Seite (Strang W): Seiten-Doc vorab anhängen, sobald Bearbeiten wahrscheinlich ist
  useEditPrefetch(session, pageId, selection, tool, sceneRef);

  // Ausschnitt je Seite merken (Welle 8.5, wie Figma): beim Seitenwechsel und beim nächsten Öffnen dort weiter
  const pageViews = useRef<Record<string, PageView>>({});
  useEffect(() => {
    pageViews.current = loadPageViews(fileId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => { clearTimeout(timer); timer = undefined; savePageViews(fileId, pageViews.current); };
    const off = viewStore.subscribe(() => {
      const p = pageIdNow.current;
      if (!p) return;
      const v = viewStore.get();
      pageViews.current[p] = { x: v.x, y: v.y, zoom: v.zoom };
      clearTimeout(timer);
      timer = setTimeout(flush, 500);
    });
    window.addEventListener("pagehide", flush);
    return () => { off(); window.removeEventListener("pagehide", flush); if (timer) flush(); };
  }, [viewStore, fileId]);
  const restoreView = useCallback(() => (pageId ? pageViews.current[pageId] : undefined), [pageId]);
  useEffect(() => {
    const id = pendingZoom.current;
    if (id && scene?.byAddress.has(id)) { pendingZoom.current = undefined; zoomTo(id); }
  }, [scene, zoomTo]);

  /** Sprung zur Hauptkomponente in einer Bibliothek, die es dort nicht (mehr) gibt (nur bei vollständig geladener Datei sicher) */
  const mainMissing = !!mainReturn && mainReturn.fileId !== fileId && !!nodeParam && !partialView && !!(live?.doc ?? loaded?.doc) && !(live?.doc ?? loaded!.doc).nodes[nodeParam.split(";")[0]!];

  // Sprung aus der Bibliotheksanalyse (`usage=<Schlüssel>`): Instanzen dieser Bibliothekskomponente auswählen, zuerst auf
  // der angezeigten Seite, sonst auf der ersten Seite mit einer (der Schlüssel bleibt über den Seitenwechsel gemerkt)
  const usageKey = useRef(usageParam);
  useEffect(() => {
    const key = usageKey.current;
    // das Dokument, aus dem die Szene gebaut ist (der Live-Stand kann beim Start noch leer sein)
    const d = view?.doc;
    if (!key || !d || !scene || scenePageId !== pageId || !scene.hits.length) return;
    usageKey.current = undefined;
    const r = libraryInstances(d, key);
    if (!r.ids.length) { notify(`In dieser Datei gibt es keine Instanz von „${r.name ?? "dieser Komponente"}“${partialView ? " auf den geladenen Seiten" : ""}.`, "info"); return; }
    const here = r.ids.filter((id) => pageOf(d, id) === pageId);
    if (!here.length) { const p = pageOf(d, r.ids[0]!); if (p && p !== pageId) { usageKey.current = key; setPage(p); } return; }
    selectMany(here);
    const rest = r.ids.length - here.length;
    notify(`${here.length} ${here.length === 1 ? "Instanz" : "Instanzen"} von „${r.name}“ ausgewählt${rest ? ` – ${rest} weitere auf anderen Seiten` : ""}.`, "info");
  }, [scene, scenePageId, pageId, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Deep-Link auf einen Knoten (einmal; nicht bei jeder neuen Szene durch Live-Änderungen)
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!scene || !nodeParam || deepLinked.current) return;
    const hit = scene.byAddress.get(nodeParam);
    if (hit) { deepLinked.current = true; requestAnimationFrame(() => canvas.current?.fit(hit.bounds)); }
  }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ebene auf einer anderen Seite auswählen (z. B. aus „Datei exportieren“): nach dem Seitenwechsel, sobald sie in der Szene ist
  const pendingSelect = useRef<string | undefined>(undefined);
  useEffect(() => {
    const address = pendingSelect.current;
    const hit = address ? scene?.byAddress.get(address) : undefined;
    if (!hit) return;
    pendingSelect.current = undefined;
    select(hit.address);
    requestAnimationFrame(() => canvas.current?.fit(hit.bounds));
  }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fokusansicht (Dev Mode): nur eine Ebene zeigen; Wechsel auf ihre Seite über die URL
  const [focus, setFocus] = useState<string | undefined>(focusParam);
  useEffect(() => { setFocus(focusParam); }, [focusParam]);
  const focused = useMemo(() => (focus && scene ? focusScene(scene, focus) : undefined), [scene, focus]);
  const fittedFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focus) { fittedFocus.current = undefined; return; }
    if (!focused || fittedFocus.current === focus) return;
    fittedFocus.current = focus;
    const b = focused.bounds;
    requestAnimationFrame(() => canvas.current?.fit(b));
  }, [focus, focused]);
  const enterFocus = useCallback((nodeId: string, page?: string | null) => {
    if (page && page !== pageId) {
      pendingSelect.current = nodeId;
      navigate(`/file/${fileId}?page=${encodeURIComponent(page)}&focus=${encodeURIComponent(nodeId)}${panel === "dev" ? "&panel=dev" : ""}`);
      return;
    }
    setFocus(nodeId);
    setParam("focus", nodeId);
    select(nodeId);
  }, [pageId, fileId, panel, select]);
  const leaveFocus = useCallback(() => {
    const b = focused?.bounds;
    setFocus(undefined);
    setParam("focus", undefined);
    if (b) requestAnimationFrame(() => canvas.current?.fit(b));
  }, [focused]);

  // Kommentar-Pins hängen an der aktuellen Lage ihrer Ebene (Seitenszene, auch während des Ziehens)
  const commentBounds = useCallback((address: string) => scene?.byAddress.get(address)?.bounds, [scene]);

  // Faden öffnen: auf seine Seite wechseln und hinscrollen
  const openThread = useCallback((id: string | undefined) => {
    setActiveThread(id);
    setParam("comment", id);
    setDraft(undefined);
    if (!id) return;
    setPanel("comments");
    const t = threads.find((x) => x.root.id === id);
    if (t?.root.pageId && t.root.pageId !== pageId) navigate(`/file/${fileId}?page=${encodeURIComponent(t.root.pageId)}&comment=${id}`);
    else if (t) { const at = pinPosition(t.root, commentBounds); if (at) canvas.current?.centerOn(at.x, at.y); }
  }, [threads, pageId, fileId, commentBounds]);
  // Adresse ändert sich bei offener Datei (z. B. Erwähnung in der Glocke): den Faden öffnen – der Viewer wird dabei nicht neu aufgebaut
  const lastCommentParam = useRef(commentParam);
  useEffect(() => {
    if (commentParam === lastCommentParam.current) return;
    lastCommentParam.current = commentParam;
    if (commentParam && commentParam !== activeThread) openThread(commentParam);
  }, [commentParam, activeThread, openThread]);

  /** Kommentar-Panel schließen: zurück zum Inspektor, Kommentarwerkzeug aus */
  const closeComments = useCallback(() => {
    setPanel("inspect"); setDraft(undefined);
    setTool((t) => (t === "comment" ? "select" : t));
  }, []);
  // Wie in Figma: wer nach dem Kommentieren eine Ebene wählt bzw. das Kommentarwerkzeug verlässt, sieht wieder den Inspektor
  const lastSelected = useRef(selected);
  const lastTool = useRef(tool);
  useEffect(() => {
    const leave = leaveComments({ panel, tool, prevTool: lastTool.current, selected, prevSelected: lastSelected.current });
    lastSelected.current = selected; lastTool.current = tool;
    if (leave) setPanel("inspect");
  }, [selected, tool]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nach Seitenwechsel bzw. Deep-Link zum aktiven Faden scrollen
  useEffect(() => {
    if (!scene || !activeThread) return;
    const t = threads.find((x) => x.root.id === activeThread);
    const at = t && t.root.pageId === pageId ? pinPosition(t.root, commentBounds) : undefined;
    if (at) requestAnimationFrame(() => canvas.current?.centerOn(at.x, at.y));
  }, [scene, threads.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tastatur: C = Kommentarwerkzeug, V/Esc = Auswahl
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
      // Layout-Raster ein/aus (⌃G bzw. Strg+Umschalt+4) läuft über den Befehl „view.grids“ (Hauptmenü, Befehlssuche, Kürzel)
      if (canComment && matches(e, "tool.comment")) { setTool("comment"); setPanel("comments"); }
      else if (e.key === "Escape" && codeInteract) setCodeInteract(undefined);
      else if (e.key === "Escape" && measureFrom) setMeasureFrom(undefined);
      else if (e.key === "Escape" && focus && tool !== "comment") leaveFocus();
      // offener Kommentar-Thread: Esc schließt ihn (ein weiteres Esc verlässt das Kommentarwerkzeug)
      else if (e.key === "Escape" && activeThread) openThread(undefined);
      else if (matches(e, "tool.select") || (e.key === "Escape" && tool === "comment")) { setTool("select"); setDraft(undefined); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canComment, tool, measureFrom, codeInteract, focus, leaveFocus, activeThread, openThread]);

  // Laufende Code-Ebenen der Seite; Interaktion endet, wenn die Ebene verschwindet
  const codeLayers = useMemo(() => (scene && view ? liveCodeLayers(view.doc, scene.hits) : []), [scene, view]);
  useEffect(() => { if (codeInteract && !codeLayers.some((l) => l.address === codeInteract)) setCodeInteract(undefined); }, [codeLayers, codeInteract]);

  // ---- Text: neu setzen mit der Textengine (Schriften der Organisation) ----
  const orgId = loaded?.meta.orgId;
  const fonts = useMemo(() => (orgId ? fontService(orgId) : undefined), [orgId]);
  const fontReport = useFontReport(loaded ? fileId : undefined, fontRev);
  const fontGaps = fontReport ? fontReport.families.filter((f) => f.status !== "available") : [];
  const hasFile = !!loaded;
  useEffect(() => {
    if (!hasFile) return;
    let off = false;
    api.importReport(fileId).then((r) => { if (!off) setImportReport(r); }, () => {});
    return () => { off = true; };
  }, [hasFile, fileId, docRev]);
  // für den Berichtsdialog: Figma-Bibliothekskopien und fehlende Schriften (nur solange er offen ist)
  const reportDoc = showReport ? (live?.doc ?? loaded?.doc) : undefined;
  const reportCopies = useMemo(() => (reportDoc ? figmaCopies(reportDoc) : undefined), [reportDoc]);
  const reportFonts = useMemo(() => fontReport?.families.flatMap((f) => (f.status === "available" ? [] : [{ family: f.family, texts: f.texts, status: f.status }])), [fontReport]);
  // nach dem Import: nur wenn etwas fehlt oder anders wirkt, ein ruhiger Hinweis mit Verweis auf den Bericht
  useEffect(() => {
    if (!announceReport.current || importReport === undefined) return;
    announceReport.current = false;
    if (!hasImportReport(importReport)) return;
    const text = importNotice(groupImportReport(importReport));
    if (text) notify(text, "info", { label: "Bericht ansehen", onClick: () => setShowReport(true) });
  }, [importReport]);
  const orgAdmin = !!orgId && ["owner", "admin"].includes(me.orgs?.find((o) => o.id === orgId)?.role ?? "");
  // Sprachansicht: Schriften laden, dann Text-Hook bauen (neu bei geänderten Übersetzungen, Sprachen oder neu benutzten
  // Schriften – nicht bei jeder Live-Änderung: ein neuer Hook hieße für die Szene „neue Grundlage“, also die ganze
  // Seite neu aufzeichnen, Review-Korrekturen Darstellung)
  const l10nDoc = live?.doc ?? loaded?.doc;
  const l10nFonts = useMemo(() => (lang && l10nDoc ? documentFontKeys(l10nDoc) : ""), [lang, l10nDoc]);
  useEffect(() => {
    const language = lang ? l10nDoc?.languages?.[lang] : undefined;
    if (!language || !fonts || !l10nDoc) { setLangHook(undefined); return; }
    let off = false;
    void ensureDocumentFonts(fonts, l10nDoc).then(() => {
      if (off) return;
      // eigene Glyphen über denen des Dokuments (Überlagerung statt Kopie, Strang AA)
      const paths = layeredPaths(l10nDoc.paths);
      setLangHook({ hook: languageTextHook(l10nDoc, language, fonts, paths), paths });
    });
    return () => { off = true; };
    // Übersetzungen und Sprachen hängen am Dokument, neue Schriften zeigt `l10nFonts` (je Dokumentstand gemerkt)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, fonts, l10nDoc?.translations, l10nDoc?.languages, l10nFonts, !!l10nDoc]);
  /** Letzte Ersatzschrift-Meldung je Familie (Hinweis im Inspektor) */
  const [fontFallback, setFontFallback] = useState<Record<string, string>>({});
  /** Standardwert einer Eigenschaft nachziehen, wenn die gebundene Ebene in der Hauptkomponente geändert wird */
  const syncPropDefault = (doc: MoqliDocument, n: Node, propId: string, value: boolean | string) => {
    if (!session) return;
    const h = propHolder(doc, n.id);
    const defs = h?.holder.componentProps;
    if (!h || !defs?.some((d) => d.id === propId && d.default !== value)) return;
    setNodeFields(session.ydoc, h.holder.id, { componentProps: defs.map((d) => (d.id === propId ? { ...d, default: value } : d)) }, LOCAL);
  };
  /** Textänderungen nacheinander anwenden (sie warten auf Schriften); Beenden der Bearbeitung wartet darauf */
  const textQueue = useRef<Promise<void>>(Promise.resolve());
  const applyTextNow = useCallback(async (id: string, change: TextChange, opts?: { styleRef?: string }) => {
    if (!session || !fonts) return;
    const n0 = session.mirror.doc.nodes[id];
    if (!n0 || n0.type !== "text") return;
    const at = change.range && n0.text ? styleAt(n0.text, change.range[0]).style : n0.text?.style;
    const style = { ...(at ?? {}), ...change.style };
    if (style.fontFamily) {
      try { await fonts.ensure(style.fontFamily, style.fontStyle ?? "Regular", style.fontWeight); }
      catch (e) { notify((e as Error).message, "error"); return; }
    }
    const n = session.mirror.doc.nodes[id];
    if (!n) return;
    const r = textFields(fonts.lib, n, change, session.mirror.doc.paths);
    session.ydoc.transact(() => {
      addPaths(session.ydoc, r.paths, LOCAL);
      setNodeFields(session.ydoc, id, r.fields, LOCAL);
      // an eine Text-Eigenschaft gebunden: Text der Hauptkomponente ist ihr Standard
      if (change.characters !== undefined && n.propRefs?.characters) syncPropDefault(session.mirror.doc, n, n.propRefs.characters, change.characters);
      // Textstil: setzen bzw. bei Änderung von Hand lösen (Abschnitte mit eigenem Stil lösen ihn nicht)
      // Schrift oder Größe von Hand geändert: Bindung an die Variable lösen
      if (!change.keepBindings && n.bindings && r.fields.text && !change.range) {
        const d = detachEditedBindings(n, { text: r.fields.text });
        if ("bindings" in d) setNodeFields(session.ydoc, id, { bindings: d.bindings }, LOCAL);
      }
      if (opts?.styleRef) setNodeFields(session.ydoc, id, { styleRefs: { ...(n.styleRefs ?? {}), text: opts.styleRef } }, LOCAL);
      else if (change.style && !change.range && n.styleRefs?.text && r.fields.text) {
        const d = detachEditedStyles(n, { text: r.fields.text });
        if ("styleRefs" in d) setNodeFields(session.ydoc, id, { styleRefs: d.styleRefs }, LOCAL);
      }
    }, LOCAL);
    if (!r.font.exact) setFontFallback((f) => (f[style.fontFamily!] === r.font.family ? f : { ...f, [style.fontFamily!]: `${r.font.family} ${r.font.style}` }));
  }, [session, fonts]);
  const applyText = useCallback((id: string, change: TextChange, opts?: { styleRef?: string }) => {
    const run = () => applyTextNow(id, change, opts);
    const p = textQueue.current.then(run, run);
    textQueue.current = p.catch(() => {});
    return p;
  }, [applyTextNow]);

  const applyTextRef = useRef(applyText);
  applyTextRef.current = applyText;

  /**
   * Viele Textebenen auf einmal neu setzen (gebundene Werte nach Variablen- oder Bibliotheksänderungen): Schriften
   * vorher laden, dann eine Transaktion – sonst baut jede Ebene die Szene einzeln neu auf.
   */
  const applyTextsBatch = useCallback(async (list: { id: string; style: Partial<TextStyle>; block?: TextChange["block"] }[]) => {
    if (!session || !fonts || !list.length) return;
    const want = new Map<string, Partial<TextStyle>>();
    for (const { id, style } of list) { const n = session.mirror.doc.nodes[id]; const st = { ...n?.text?.style, ...style }; if (st.fontFamily) want.set(`${st.fontFamily}|${st.fontStyle}|${st.fontWeight}`, st); }
    for (const st of want.values()) { try { await fonts.ensure(st.fontFamily!, st.fontStyle ?? "Regular", st.fontWeight); } catch { /* Ersatzschrift */ } }
    const doc = session.mirror.doc;
    const results = list.flatMap(({ id, style, block }) => { const n = doc.nodes[id]; return n?.text ? [{ id, r: textFields(fonts.lib, n, { style, ...(block ? { block } : {}) }, doc.paths) }] : []; });
    session.ydoc.transact(() => {
      for (const { r } of results) addPaths(session.ydoc, r.paths, LOCAL);
      updateNodes(session.ydoc, Object.fromEntries(results.map(({ id, r }) => [id, r.fields])), LOCAL);
    }, LOCAL);
  }, [session, fonts]);
  const applyTextsBatchRef = useRef(applyTextsBatch);
  applyTextsBatchRef.current = applyTextsBatch;
  /** Textebenen, deren gebundene Werte (Schrift, Größe …) nicht zu den Variablen passen */
  const boundTextChanges = (doc: MoqliDocument, vars?: VariableFilter) => {
    const modes = defaultModes(doc);
    const out: { id: string; style: Partial<TextStyle>; block?: TextChange["block"] }[] = [];
    for (const n of Object.values(doc.nodes)) {
      if (!n.text || !n.bindings) continue;
      const rp = responsivePatch(doc, n, modes, vars);
      // Absatzabstand steht am Text, nicht im Stil
      const ps = rp?.patch.text?.paragraphSpacing;
      if (rp?.text && rp.patch.text) out.push({ id: n.id, style: rp.patch.text.style, ...(ps !== n.text.paragraphSpacing ? { block: { paragraphSpacing: ps || undefined } } : {}) });
    }
    return out;
  };
  /**
   * Texte in Instanzen gebündelt neu setzen (Glyphen und Größe als abgeleitete Werte der Instanz): Schriften vorher
   * laden, je Instanz einmal auflösen, eine Transaktion.
   */
  const relayoutInstanceTexts = useCallback(async (addresses: string[]) => {
    if (!session || !fonts || !addresses.length) return;
    const byInst = new Map<string, string[]>();
    for (const a of addresses) { const sp = splitAddress(a); if (sp) byInst.set(sp.instanceId, [...(byInst.get(sp.instanceId) ?? []), a]); }
    const resolve = (doc: MoqliDocument) => {
      const children = childIndexOf(doc);
      const found = new Map<string, Node>();
      for (const [id, list] of byInst) {
        const want = new Set(list);
        const stack = [resolveTree(doc, id, { includeHidden: true, children })];
        while (stack.length) { const r = stack.pop(); if (!r) continue; if (want.has(r.address) && r.node.text) found.set(r.address, r.node); stack.push(...r.children); }
      }
      return found;
    };
    const firstDoc = session.mirror.doc;
    const first = resolve(firstDoc);
    const want = new Map<string, TextStyle>();
    for (const n of first.values()) { const st = n.text!.style; want.set(`${st.fontFamily}|${st.fontStyle}|${st.fontWeight}`, st); }
    for (const st of want.values()) { try { await fonts.ensure(st.fontFamily, st.fontStyle ?? "Regular", st.fontWeight); } catch { /* Ersatzschrift */ } }
    const doc = session.mirror.doc;
    const nodes = doc === firstDoc ? first : resolve(doc);
    const derivedBy = new Map<string, InstanceOverride[] | undefined>();
    const paths: Parameters<typeof addPaths>[1][] = [];
    for (const [address, node] of nodes) {
      const sp = splitAddress(address)!;
      const inst = doc.nodes[sp.instanceId];
      if (!inst?.component) continue;
      const t = textFields(fonts.lib, node, {}, doc.paths);
      const cur = derivedBy.has(inst.id) ? derivedBy.get(inst.id) : inst.derived?.instance;
      derivedBy.set(inst.id, setOverride(cur, sp.path, { derived: { ...(overridesAt(cur, sp.path).derived ?? {}), text: t.fields.derived!.text! }, size: t.fields.size! }));
      paths.push(t.paths);
    }
    if (!derivedBy.size) return;
    session.ydoc.transact(() => {
      for (const p of paths) addPaths(session.ydoc, p, LOCAL);
      updateNodes(session.ydoc, Object.fromEntries([...derivedBy].map(([id, list]) => [id, { derived: { ...doc.nodes[id]!.derived, instance: list } }])), LOCAL);
    }, LOCAL);
  }, [session, fonts]); // eslint-disable-line react-hooks/exhaustive-deps
  const relayoutInstanceTextsRef = useRef(relayoutInstanceTexts);
  relayoutInstanceTextsRef.current = relayoutInstanceTexts;
  /**
   * Gebundene Werte an die aktuellen Variablen angleichen: Farben, Zahlen, Sichtbarkeit (auch in Instanz-Overrides)
   * in einer Transaktion, danach Texte (Ebenen und Texte in Instanzen, die davon abhängen) gebündelt neu setzen.
   * `vars`: nur Bindungen an diese (geänderten) Variablen – Strang Y, wie in Figma; ohne `vars` alle (ausdrücklicher
   * Abgleich, Prüfregel „Gebundener Wert veraltet“). `nodes`: nur diese Ebenen. Liefert die Zahl geänderter Ebenen.
   */
  const syncBoundNow = async (opts: { vars?: VariableFilter; nodes?: ReadonlySet<string> } = {}): Promise<number> => {
    if (!session) return 0;
    const { vars, nodes } = opts;
    const doc = session.mirror.doc;
    const changes = colorBindingChanges(doc, vars);
    for (const [id, p] of Object.entries(numberBindingChanges(doc, undefined, vars))) changes[id] = { ...changes[id], ...p };
    for (const [id, p] of Object.entries(booleanBindingChanges(doc, undefined, vars))) changes[id] = { ...changes[id], ...p };
    for (const [id, p] of Object.entries(transitionBindingChanges(doc, vars))) changes[id] = { ...changes[id], ...p };
    // Overrides auf dem Stand nach den Farben prüfen (beide schreiben `component`)
    const applied: MoqliDocument = { ...doc, nodes: { ...doc.nodes } };
    for (const [id, p] of Object.entries(changes)) if (applied.nodes[id]) applied.nodes[id] = { ...applied.nodes[id]!, ...p };
    const ov = overrideBindingChanges(applied, undefined, undefined, vars);
    for (const [id, p] of Object.entries(ov.nodes)) changes[id] = { ...changes[id], ...p };
    // seitenweise: Komponenten anderer Seiten (Hülle, nur lesen) gleicht der Server ab (Strang Q, onVariablesChanged)
    const writable = (id: string) => !session.paged || !session.isReadOnly(id);
    const own = (id: string) => writable(id) && (!nodes || nodes.has(id));
    for (const id of Object.keys(changes)) if (!own(id)) delete changes[id];
    if (Object.keys(changes).length) session.ydoc.transact(() => updateNodes(session.ydoc, changes, LOCAL), LOCAL);
    const texts = boundTextChanges(session.mirror.doc, vars).filter((t) => own(t.id));
    await applyTextsBatchRef.current(texts);
    const addresses = new Set(ov.texts.filter((a) => own(a.split(";")[0]!)));
    // Instanzen der neu gesetzten Texte (auch außerhalb von `nodes`): ihre Glyphen stammen von diesen Texten
    for (const a of instanceTextAddresses(session.mirror.doc, new Set(texts.map((t) => t.id)))) if (writable(a.split(";")[0]!)) addresses.add(a);
    await relayoutInstanceTextsRef.current([...addresses]);
    if (ov.layout || addresses.size) queueMicrotask(() => reflowNow.current?.());
    return new Set([...Object.keys(changes), ...texts.map((t) => t.id)]).size;
  };
  const syncBoundNowRef = useRef(syncBoundNow);
  syncBoundNowRef.current = syncBoundNow;

  // Schriftfamilien für den Inspektor (einmal je Bearbeitungssitzung)
  const [fontFamilies, setFontFamilies] = useState<TextEditing["families"]>();
  useEffect(() => {
    if (!editing || !fonts) return;
    let off = false;
    fonts.families().then((f) => { if (!off) setFontFamilies(f.map((x) => ({ family: x.family, ...(x.local ? { local: true } : {}), styles: x.styles.map((y) => ({ style: y.style, weight: y.weight, italic: y.italic })) }))); }, () => {});
    return () => { off = true; };
  }, [editing, fonts, fontRev]);

  // Schriftwahl: Familien der Datei (aus dem Schriftbericht), Vorschau-Schriften laden, Live-Vorschau als ein Rückgängig-Schritt
  const fileFamilies = useMemo(() => fontReport?.families.map((f) => f.family), [fontReport]);
  const loadFontPreview = useCallback((family: string) => fonts ? fonts.ensure(family, "Regular", 400) : Promise.resolve(), [fonts]);
  const fontPreviewStep = useCallback(() => {
    const step = session ? beginEditStep(session.undo) : undefined;
    // erst ausstehende Textänderungen abwarten (sie warten ggf. auf die Schrift), dann abschließen bzw. zurücknehmen
    return { end: (discard?: boolean) => { void textQueue.current.then(() => step?.end(discard)); } };
  }, [session]);

  // Tasten zwischen dem Anlegen des Texts und dem Einblenden des Felds (die Szene baut erst neu auf) puffern
  const earlyKeys = useRef("");
  const takeEarly = useCallback(() => { const s = earlyKeys.current; earlyKeys.current = ""; return s; }, []);
  /** laufende Textbearbeitung als ein Rückgängig-Schritt (ⓘ textundo.ts) */
  const textStep = useRef<EditStep | undefined>(undefined);
  const finishTextEdit = useCallback((discard = false) => {
    const id = textEdit;
    setTextEdit(undefined);
    setTextSel(undefined);
    if (!session || !id) return;
    // erst noch ausstehende Eingaben anwenden (sie warten ggf. auf die Schrift)
    void textQueue.current.then(() => {
      // Verwerfen: alles seit Beginn der Bearbeitung zurücknehmen; sonst bleibt die Bearbeitung ein Schritt
      const step = textStep.current;
      textStep.current = undefined;
      step?.end(discard);
      const n = session.mirror.doc.nodes[id];
      // Leerer Text wird beim Verlassen entfernt (wie in Figma); Texte in Instanzen bleiben (leerer Override)
      if (n && n.type === "text" && !n.text?.characters.trim()) { deleteNodes(session.ydoc, session.mirror.doc, [id], LOCAL); select(undefined); }
      session.undo.stopCapturing();
    });
  }, [textEdit, session]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Markierter Bereich im bearbeiteten Text (leer = ganzer Text) */
  const textRange = (id: string): [number, number] | undefined => (textEdit === id && textSel && textSel[1] > textSel[0] ? textSel : undefined);
  /** ⌘B/⌘I/⌘U/⌘⇧X im Text: Stil der Auswahl umschalten (ohne Auswahl: ganzer Text) */
  /**
   * Textbefehle (Welle 8.7) für gewählte Textebenen bzw. beim Bearbeiten für den Bereich: ein Rückgängig-Schritt.
   * Link fragt die Adresse ab (leer = entfernen).
   */
  const runTextCommand = useCallback((kind: TextCommand, ids: string[], range?: [number, number]) => {
    if (!session) return;
    const doc = session.mirror.doc;
    const nodes = ids.map((id) => doc.nodes[id]).filter((n): n is Node => !!n?.text && !n.locked);
    if (!nodes.length) return;
    if (kind === "text.link") {
      const n = nodes[0]!;
      const span = range && range[1] > range[0] ? range : undefined;
      const cur = (span ? styleAt(n.text!, span[0]).style : n.text!.style).link;
      void askText({ title: span ? "Link für den markierten Text" : "Link für den Text", label: "Adresse (leer = Link entfernen)", value: cur ?? "https://", confirm: "Übernehmen" }).then((v) => {
        if (v === undefined) return;
        session.undo.stopCapturing();
        void Promise.all(nodes.map((x) => applyText(x.id, { style: { link: normalizeLink(v) }, ...(span ? { range: span } : {}) }))).then(() => session.undo.stopCapturing());
      });
      return;
    }
    session.undo.stopCapturing();
    void Promise.all(nodes.map((n) => { const c = textCommandChange(kind, n.text!, range); return c ? applyText(n.id, c) : undefined; })).then(() => session.undo.stopCapturing());
  }, [session, applyText]);

  const onTextShortcut = useCallback((kind: TextShortcut, range: [number, number]) => {
    if (!session || !textEdit) return;
    if (kind !== "bold" && kind !== "italic" && kind !== "underline" && kind !== "strikethrough") { runTextCommand(kind, [textEdit], range); return; }
    const inInstance = textEdit.includes(";");
    const t = (inInstance ? sceneRef.current?.byAddress.get(textEdit)?.node : session.mirror.doc.nodes[textEdit])?.text;
    if (!t) return;
    // Overrides in Instanzen gelten für den ganzen Text (Stil je Abschnitt gibt es dort nicht)
    const r: [number, number] | undefined = range[1] > range[0] && !inInstance ? range : undefined;
    const cur = styleAt(t, r?.[0] ?? 0).style;
    const italic = /italic|oblique/i.test(cur.fontStyle);
    const weight = cur.fontWeight ?? 400;
    const style: Partial<TextStyle> =
      kind === "bold" ? { fontWeight: weight >= 600 ? 400 : 700, fontStyle: styleName(weight >= 600 ? 400 : 700, italic) }
      : kind === "italic" ? { fontStyle: styleName(weight, !italic) }
      : { textDecoration: cur.textDecoration === kind ? undefined : kind };
    if (inInstance) { const run = () => onInstanceEditRef.current(textEdit, { text: { ...t, style: { ...t.style, ...style } } }); textQueue.current = textQueue.current.then(run, run); return; }
    void applyText(textEdit, { style, ...(r ? { range: r } : {}) });
  }, [session, textEdit, applyText, runTextCommand]);

  /** Inspektor zeigt bei markiertem Text den Stil und die Füllung am Anfang der Auswahl */
  const rangeView = (n: Node | undefined): Node | undefined => {
    const range = n && textRange(n.id);
    if (!n?.text || !range) return n;
    const at = styleAt(n.text, range[0]);
    return { ...n, text: { ...n.text, style: at.style }, fills: at.fills ?? n.fills };
  };

  /** Eingabe im Feld auf der Fläche: Text in Instanzen wird Override der äußersten Instanz, sonst der Text selbst */
  const textInput = useCallback((id: string, characters: string) => {
    if (!id.includes(";")) { void applyText(id, { characters }); return; }
    const run = () => relayoutTextRef.current(id, characters);
    const p = textQueue.current.then(run, run);
    textQueue.current = p.catch(() => {});
  }, [applyText]);

  const startTextEdit = useCallback((id: string) => {
    if (!session || !fonts) return;
    // Text in einer Instanz (auch verschachtelt): auf der Fläche bearbeiten wie andere Texte, Ergebnis als Override
    const n = id.includes(";") ? sceneRef.current?.byAddress.get(id)?.node : session.mirror.doc.nodes[id];
    if (!n || n.type !== "text" || n.locked) { if (id.includes(";")) focusTextField(); return; }
    textStep.current?.end();
    textStep.current = beginEditStep(session.undo);
    // sofort bearbeiten (sonst gehen die ersten Tasten verloren); die Schrift lädt nebenher, Eingaben warten in applyText darauf
    earlyKeys.current = "";
    setTextEdit(id);
    void fonts.ensure(n.text?.style.fontFamily ?? "Inter", n.text?.style.fontStyle ?? "Regular", n.text?.style.fontWeight).catch((e: Error) => notify(e.message, "error"));
  }, [session, fonts]);

  // Verschieben per Ziehen: Startwerte merken, dann Translation in Elternkoordinaten setzen (ein Undo-Schritt)
  /**
   * Nach dem Verschieben: Ebenen, deren Mitte jetzt in einem anderen Rahmen liegt, dorthin umhängen (Lage bleibt
   * gleich); in Auto Layout (auch im eigenen) an die Stelle im Fluss unter der Mitte.
   */
  const reparentMoved = useCallback((items: { id: string; world: Matrix }[], dx: number, dy: number) => {
    if (!session || !live || !pageId) return;
    const doc = session.mirror.doc;
    const moving = new Set(items.map((i) => i.id));
    const inside = (id: string, anc: string) => { for (let n = doc.nodes[id], k = 0; n && k < 500; n = n.parentId ? doc.nodes[n.parentId] : undefined, k++) if (n.id === anc) return true; return false; };
    const patch: Record<string, Partial<Node>> = {};
    const placed = new Map<string, Node[]>();
    let slotted: SlotTarget | undefined;
    for (const it of items) {
      const n = doc.nodes[it.id];
      const old = n?.parentId ? doc.nodes[n.parentId] : undefined;
      if (!n || !old || old.type === "component-set" || old.grid) continue;
      const W: Matrix = [it.world[0], it.world[1], it.world[2], it.world[3], it.world[4] + dx, it.world[5] + dy];
      const cx = W[4] + (W[0] * n.size.x + W[2] * n.size.y) / 2, cy = W[5] + (W[1] * n.size.x + W[3] * n.size.y) / 2;
      // auf einen Slot-Rahmen einer Instanz gezogen: in den Slot legen (Lage relativ zum Slot, Auto Layout legt der Reflow)
      const slot = scene && n.type !== "component" && n.type !== "component-set" ? slotTargetAt(doc, scene.hits, cx, cy, live.children, moving) : undefined;
      if (slot && ![...moving].some((id) => slotWithin(doc, slot.instanceId, id)) && !(n.type === "instance" && n.component && slotWouldRecurse(doc, slot, n.component.componentId))) {
        if (n.parentId === slot.instanceId && n.slotOf === slot.key) continue;
        const sibs = placed.get(slot.instanceId) ?? childrenOf(doc, slot.instanceId, live.children).filter((c) => !moving.has(c.id));
        const position = between(sibs[sibs.length - 1]?.position ?? null, null);
        const moved = { ...n, parentId: slot.instanceId, position, slotOf: slot.key, transform: slotLocal(slot, W) };
        placed.set(slot.instanceId, [...sibs, moved]);
        patch[n.id] = { parentId: slot.instanceId, position, slotOf: slot.key, transform: moved.transform, layoutChild: undefined };
        slotted = slot;
        continue;
      }
      // innerster Rahmen unter der Mitte (nicht die Ebene selbst oder ihr Inhalt, nichts in Instanzen)
      let target: { id: string; world: Matrix; depth: number } | undefined;
      for (const h of scene?.hits ?? []) {
        const b = h.bounds;
        if (!CONTAINER.has(h.node.type) || h.address.includes(";") || cx < b.x || cy < b.y || cx > b.x + b.w || cy > b.y + b.h) continue;
        if ([...moving].some((id) => inside(h.address, id))) continue;
        if (!target || h.depth >= target.depth) target = { id: h.address, world: h.world, depth: h.depth };
      }
      const parentId = target?.id ?? (old.type === "page" ? old.id : pageId);
      const parent = doc.nodes[parentId];
      if (!parent) continue;
      // Instanz nicht in ihre eigene Komponente legen
      if (n.type === "instance" && n.component && (inside(parentId, n.component.componentId) || inside(parentId, doc.nodes[n.component.componentId]?.parentId ?? ""))) continue;
      const al = parent.autoLayout && !parent.grid && n.visible && !n.layoutChild?.absolute ? parent : undefined;
      if (parentId === old.id && !al) continue;
      const P = target?.world ?? ([1, 0, 0, 1, 0, 0] as Matrix);
      const local = parent.type === "page" ? W : multiply(invert(P), W);
      const lc = parent.type === "page" ? { x: cx, y: cy } : (() => { const I = invert(P); return { x: I[0] * cx + I[2] * cy + I[4], y: I[1] * cx + I[3] * cy + I[5] }; })();
      const sibs = placed.get(parentId) ?? childrenOf(doc, parentId, live.children).filter((c) => !moving.has(c.id));
      let position: string;
      const before = al ? flowInsertBefore(parent, sibs, lc) : undefined;
      if (before) { const i = sibs.indexOf(before); position = between(sibs[i - 1]?.position ?? null, before.position); }
      else position = between(sibs[sibs.length - 1]?.position ?? null, null);
      if (parentId === old.id && position === n.position) continue;
      const moved = { ...n, parentId, position, transform: local };
      const next = [...sibs, moved].sort((a, b) => (a.position < b.position ? -1 : 1));
      placed.set(parentId, next);
      // aus einem Slot herausgezogen: wieder gewöhnliche Ebene
      patch[n.id] = { parentId, position, transform: local, ...(n.slotOf ? { slotOf: undefined } : {}) };
    }
    if (Object.keys(patch).length) updateNodes(session.ydoc, patch, LOCAL);
    if (slotted) notify(`In den Slot „${slotted.name}“ gelegt.`, "success");
  }, [session, live, pageId, scene]);

  /**
   * Ziehen einer Ebene im bzw. ins Auto Layout (wie Figma): Einfügestrich an der Stelle unter der Mitte; im eigenen
   * Auto-Layout-Rahmen rücken die Geschwister live nach (Reihenfolge und Layout ändern sich schon beim Ziehen,
   * die gezogene Ebene folgt dem Zeiger und rastet beim Loslassen ein). Nur für eine einzelne Ebene.
   */
  const liveFlow = useCallback((items: { id: string; world: Matrix }[], dx: number, dy: number) => {
    if (!session || !live || !scene) return;
    const clear = () => { if (flowDrag.current?.line) { flowDrag.current = { key: flowDrag.current.key, line: "" }; setDropLine(undefined); } };
    const it = items.length === 1 ? items[0]! : undefined;
    const doc = session.mirror.doc;
    const n = it ? doc.nodes[it.id] : undefined;
    if (!it || !n || !n.visible || n.layoutChild?.absolute) { clear(); return; }
    const W = it.world;
    const cx = W[4] + dx + (W[0] * n.size.x + W[2] * n.size.y) / 2, cy = W[5] + dy + (W[1] * n.size.x + W[3] * n.size.y) / 2;
    const inside = (id: string) => { for (let x = doc.nodes[id], k = 0; x && k < 500; x = x.parentId ? doc.nodes[x.parentId] : undefined, k++) if (x.id === n.id) return true; return false; };
    let target: { id: string; world: Matrix; depth: number } | undefined;
    for (const h of scene.hits) {
      const b = h.bounds;
      if (!CONTAINER.has(h.node.type) || h.address.includes(";") || cx < b.x || cy < b.y || cx > b.x + b.w || cy > b.y + b.h || inside(h.address)) continue;
      if (!target || h.depth >= target.depth) target = { id: h.address, world: h.world, depth: h.depth };
    }
    const parent = target ? doc.nodes[target.id] : undefined;
    if (!target || !parent?.autoLayout || parent.grid || parent.type === "component-set") { clear(); return; }
    const I = invert(target.world);
    const lc = { x: I[0] * cx + I[2] * cy + I[4], y: I[1] * cx + I[3] * cy + I[5] };
    const all = childrenOf(doc, parent.id, live.children).map((c) => doc.nodes[c.id] ?? c).filter((c) => c.id !== n.id && c.parentId === parent.id).sort((a, b) => (a.position < b.position ? -1 : 1));
    const flow = flowKids(parent, all);
    const before = flowInsertBefore(parent, flow, lc);
    const key = `${parent.id}:${before?.id ?? "end"}`;
    const own = parent.id === n.parentId;
    if (own && flowDrag.current?.key !== key) {
      // im eigenen Rahmen: Platz im Fluss jetzt schon wechseln und die übrigen nachrücken lassen
      const lastFlow = flow[flow.length - 1];
      const position = before ? between(all[all.indexOf(before) - 1]?.position ?? null, before.position)
        : lastFlow ? between(lastFlow.position, all[all.indexOf(lastFlow) + 1]?.position ?? null) : n.position;
      const curNext = flowKids(parent, [...all, n].sort((a, b) => (a.position < b.position ? -1 : 1))).find((c, i, arr) => arr[i - 1]?.id === n.id);
      if (curNext?.id !== before?.id) {
        updateNodes(session.ydoc, { [n.id]: { position } }, LOCAL);
        const changes = reflow(session.mirror.doc, [parent.id]);
        delete changes[n.id];
        if (Object.keys(changes).length) updateNodes(session.ydoc, changes, LOCAL);
      }
    }
    // Strich zwischen den Nachbarn (nach dem Nachrücken neu messen)
    const fresh = session.mirror.doc;
    const kids = flow.map((c) => fresh.nodes[c.id] ?? c);
    const pf = fresh.nodes[parent.id] ?? parent;
    const ln = insertionLine(pf, kids, before?.id);
    const P = target.world;
    const w = ln && { a: { x: P[0] * ln.a.x + P[2] * ln.a.y + P[4], y: P[1] * ln.a.x + P[3] * ln.a.y + P[5] }, b: { x: P[0] * ln.b.x + P[2] * ln.b.y + P[4], y: P[1] * ln.b.x + P[3] * ln.b.y + P[5] } };
    const sig = w ? [w.a.x, w.a.y, w.b.x, w.b.y].map((q) => Math.round(q * 10)).join(",") : "";
    if (flowDrag.current?.key !== key || flowDrag.current.line !== sig) { flowDrag.current = { key, line: sig }; setDropLine(w); }
  }, [session, live, scene]);

  /** Slot unter der Mitte der ersten gezogenen Ebene (gleiche Regel wie beim Loslassen in `reparentMoved`) */
  const dragSlotHint = useCallback((items: { id: string; world: Matrix }[], dx: number, dy: number): DropHint | undefined => {
    const doc = session?.mirror.doc, it = items[0], n = it ? doc?.nodes[it.id] : undefined;
    if (!doc || !scene || !live || !it || !n || n.type === "component" || n.type === "component-set") return undefined;
    const W = it.world;
    const cx = W[4] + dx + (W[0] * n.size.x + W[2] * n.size.y) / 2, cy = W[5] + dy + (W[1] * n.size.x + W[3] * n.size.y) / 2;
    const moving = new Set(items.map((i) => i.id));
    const slot = slotTargetAt(doc, scene.hits, cx, cy, live.children, moving);
    if (!slot || [...moving].some((id) => slotWithin(doc, slot.instanceId, id)) || (n.type === "instance" && n.component && slotWouldRecurse(doc, slot, n.component.componentId))) return undefined;
    return { box: slot.bounds };
  }, [session, scene, live]);

  const onMove = useCallback((address: string, dx: number, dy: number, phase: "start" | "move" | "end", copy?: boolean) => {
    if (!session || !live) return;
    if (phase === "start") {
      // Teil der Mehrfachauswahl: alle gewählten Ebenen bewegen (ohne Instanz-Innenleben und gesperrte)
      const ids = selection.includes(address) ? selection : [address];
      let items = ids.flatMap((id) => {
        const h = scene?.byAddress.get(id);
        const n = session.mirror.doc.nodes[id];
        return h && n && !id.includes(";") && !n.locked ? [{ id, transform: n.transform, world: h.world }] : [];
      });
      if (!items.length) return;
      // ein Ziehvorgang = ein Rückgängig-Schritt, auch mit Pausen (sonst teilt der UndoManager nach captureTimeout)
      moveStep.current?.end();
      moveStep.current = beginEditStep(session.undo);
      // ⌥-Ziehen: Kopien anlegen und diese bewegen; das Original bleibt liegen
      if (copy) {
        const cur = session.mirror.doc;
        const src = items.filter((i) => { let p = cur.nodes[i.id]?.parentId; while (p) { if (items.some((o) => o.id === p)) return false; p = cur.nodes[p]?.parentId ?? null; } return true; });
        // Hauptkomponenten werden wie in Figma zu Instanzen, alles andere wird kopiert
        const instances = new Map(src.flatMap((i) => { const inst = instanceInPlace(cur, i.id, live.children, newId()); return inst ? [[i.id, inst] as const] : []; }));
        const plain = src.filter((i) => !instances.has(i.id));
        const { nodes: copies, roots: copied } = duplicate(cur, plain.map((i) => i.id), live.children);
        insertNodes(session.ydoc, [...copies, ...instances.values()], LOCAL);
        const roots = src.map((i) => instances.get(i.id)?.id ?? copied[plain.indexOf(i)]!);
        items = src.map((i, k) => ({ ...i, id: roots[k]! }));
        lastDup.current = { sources: src.map((i) => i.id), copies: roots };
        selectMany(roots);
      }
      // Die Fläche meldet weiter die Adresse, an der das Ziehen begann
      moveStart.current = { id: address, items };
      flowDrag.current = undefined;
      return;
    }
    const m = moveStart.current;
    if (!m || m.id !== address) return;
    updateNodes(session.ydoc, Object.fromEntries(m.items.map((i) => [i.id, { transform: movedTransform(i.transform, i.world, dx, dy) }])), LOCAL);
    if (phase === "move") liveFlow(m.items, dx, dy);
    // über einem Slot-Rahmen: Hinweisrahmen wie beim Ziehen aus den Assets (dort landet die Ebene beim Loslassen)
    const slotHint = phase === "move" ? dragSlotHint(m.items, dx, dy) : undefined;
    setDropHint((cur) => (JSON.stringify(cur) === JSON.stringify(slotHint) ? cur : slotHint));
    if (phase === "end") {
      flowDrag.current = undefined;
      setDropLine(undefined);
      // In einen anderen Rahmen gezogen (bzw. heraus auf die Seite): umhängen; in Auto Layout an die Stelle unter der Mitte
      reparentMoved(m.items, dx, dy);
      // Im Grid: in die Zelle unter der Mitte; liegt dort schon eine Ebene, tauschen beide die Plätze
      const cur = session.mirror.doc;
      const cells: Record<string, Partial<Node>> = {};
      for (const i of m.items) {
        const n = cur.nodes[i.id], p = n?.parentId ? cur.nodes[n.parentId] : undefined;
        if (!n || !p?.grid || !inFlow(n, p)) continue;
        const kids = childrenOf(cur, p.id, live.children).map((k) => cur.nodes[k.id] ?? k).filter((k) => inFlow(k, p));
        const geo = gridGeometry(p, kids);
        if (!geo) continue;
        const e = gridExtent(n);
        const to = gridCellAt(geo, n.transform[4] + e.ox + e.w / 2, n.transform[5] + e.oy + e.h / 2);
        const from = n.gridChild ?? { row: 0, column: 0 };
        if (to.row === from.row && to.column === from.column) continue;
        cells[n.id] = { gridChild: { ...from, ...to } };
        const other = kids.find((k) => k.id !== n.id && !cells[k.id] && k.gridChild?.row === to.row && k.gridChild?.column === to.column);
        if (other && !m.items.some((x) => x.id === other.id)) cells[other.id] = { gridChild: { ...other.gridChild!, row: from.row, column: from.column } };
      }
      if (Object.keys(cells).length) updateNodes(session.ydoc, cells, LOCAL);
      // Einrasten im Auto Layout gehört zum selben Rückgängig-Schritt wie das Ziehen
      moveStart.current = undefined; reflowNow.current?.();
      if (moveStep.current) { moveStep.current.end(); moveStep.current = undefined; } else session.undo.stopCapturing();
      queueMicrotask(() => reflowNow.current?.()); }
  }, [session, live, scene, selection, reparentMoved, selectMany, liveFlow, dragSlotHint]);

  /** Stand für Skalieren/Drehen der Mehrfachauswahl: echte, nicht gesperrte Ebenen ohne gewählte Vorfahren */
  const startBox = useCallback(() => {
    if (!session || !scene) return undefined;
    const doc = session.mirror.doc;
    const chosen = new Set(selection);
    const underChosen = (id: string) => { for (let p = doc.nodes[id]?.parentId, i = 0; p && i < 64; p = doc.nodes[p]?.parentId, i++) if (chosen.has(p)) return true; return false; };
    const hits = selection.flatMap((a) => { const h = scene.byAddress.get(a); return h && !a.includes(";") && doc.nodes[a] && !doc.nodes[a]!.locked && !underChosen(a) ? [h] : []; });
    const box = union(hits.map((h) => h.bounds));
    if (!hits.length || !box) return undefined;
    return { items: hits.map((h) => ({ id: h.address, world: h.world })), box, doc, children: buildChildIndex(doc), moved: new Set<string>() };
  }, [session, scene, selection]);

  /** Größe eines Stift-Vektors ändern: Pfad mitskalieren und Geometrie neu erzeugen */
  const applyVectorSize = useCallback((n: Node, transform: Matrix, size: { x: number; y: number }) => {
    if (!session) return;
    const v = scaledVector(n, size);
    if (!v) return;
    const r = vectorFields(transform, v, n.derived);
    session.ydoc.transact(() => { addPaths(session.ydoc, r.paths, LOCAL); setNodeFields(session.ydoc, n.id, r.fields, LOCAL); }, LOCAL);
  }, [session]);

  /** Kinder folgen ihren Constraints (gerechnet vom Stand vor der Änderung, damit Gesten nicht aufaddieren) */
  const applyConstraints = useCallback((base: MoqliDocument, id: string, from: { x: number; y: number }, to: { x: number; y: number }, children?: Map<string, Node[]>, prev?: Set<string>) => {
    if (!session) return;
    applyConstraintResult(base, constrain(base, id, from, to, children), prev);
  }, [session]);
  /** Ergebnis von constrain schreiben; `prev`: in dieser Geste schon bewegte Ebenen (zurücksetzen, wenn nicht mehr dabei) */
  const applyConstraintResult = useCallback((base: MoqliDocument, c: ConstraintResult, prev?: Set<string>, children?: Map<string, Node[]>) => {
    if (!session) return;
    const updated = { ...c.updated };
    const paths = { ...c.paths };
    // mitgestreckte Instanzen: ihre Ebenen folgen den Constraints der Komponente
    const texts: string[] = [];
    let index = children;
    for (const [id, u] of Object.entries(c.updated)) {
      if (!u.size || base.nodes[id]?.type !== "instance") continue;
      const ri = resizeInstance(base, id, u.size, index ??= buildChildIndex(base));
      updated[id] = { ...u, ...ri.patch };
      Object.assign(paths, ri.paths);
      texts.push(...ri.texts);
    }
    // Während einer Geste zuvor bewegte Kinder, die jetzt wieder am Ausgangsort liegen, zurücksetzen
    for (const k of prev ?? []) {
      const b = base.nodes[k];
      if (b && !updated[k]) updated[k] = { transform: b.transform, size: b.size, derived: b.derived, ...(b.vector ? { vector: b.vector } : {}) };
    }
    if (prev) { prev.clear(); for (const k of Object.keys(c.updated)) prev.add(k); }
    if (!Object.keys(updated).length) return;
    session.ydoc.transact(() => {
      addPaths(session.ydoc, paths, LOCAL);
      updateNodes(session.ydoc, updated, LOCAL);
    }, LOCAL);
    for (const t of c.texts) { const sz = c.updated[t]?.size; if (sz) void applyTextRef.current?.(t, { size: sz }); }
    for (const t of texts) void relayoutTextRef.current?.(t, undefined);
  }, [session]);

  // Skalieren über Griffe
  const onResize = useCallback((address: string, handle: Handle, dx: number, dy: number, phase: "start" | "move" | "end", mods: { shift: boolean; alt: boolean; scale?: boolean }) => {
    if (!session) return;
    // Skalieren-Werkzeug (K): Inhalt wächst mit, Texte werden am Ende neu gesetzt
    const applyScale = (c: ReturnType<typeof scaleOne>, end: boolean) => {
      updateNodes(session.ydoc, c.updated, LOCAL);
      if (!end) return;
      for (const t of c.texts) void applyText(t.id, { style: t.style, size: t.size });
      void textQueue.current.then(() => session.undo.stopCapturing());
    };
    if (address === SELECTION_BOX) {
      if (phase === "start") { boxStart.current = startBox(); session.undo.stopCapturing(); return; }
      const b = boxStart.current;
      if (!b) return;
      const t: Matrix = [1, 0, 0, 1, b.box.x, b.box.y];
      const next = resized(t, { x: b.box.w, y: b.box.h }, t, handle, dx, dy, mods.shift, mods.alt);
      if (mods.scale) {
        applyScale(scaleGroup(b.doc, b.items, b.box, { x: next.transform[4], y: next.transform[5], w: next.size.x, h: next.size.y }, b.children), phase === "end");
        if (phase === "end") { boxStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
        return;
      }
      const c = resizeGroup(b.doc, b.items, b.box, { x: next.transform[4], y: next.transform[5], w: next.size.x, h: next.size.y }, b.children);
      // Hug/Fill der gewählten Ebenen wird auf geänderten Achsen fest (wie bei einer einzelnen Ebene)
      for (const it of b.items) {
        const n = b.doc.nodes[it.id], sz = c.updated[it.id]?.size;
        if (n && sz) c.updated[it.id] = { ...c.updated[it.id], ...fixedAfterResize(n, sz, n.parentId ? b.doc.nodes[n.parentId] : undefined) };
      }
      applyConstraintResult(b.doc, c, b.moved, b.children);
      if (phase === "end") { boxStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
      return;
    }
    if (phase === "start") {
      const h = scene?.byAddress.get(address);
      const n = session.mirror.doc.nodes[address];
      if (!h || !n) return;
      session.undo.stopCapturing();
      resizeStart.current = { id: address, node: n, world: h.world, doc: session.mirror.doc, children: buildChildIndex(session.mirror.doc), moved: new Set() };
      return;
    }
    const r = resizeStart.current;
    if (!r || r.id !== address) return;
    const next = resized(r.node.transform, r.node.size, r.world, handle, dx, dy, mods.shift || (!!r.node.constrainProportions && r.node.type !== "text"), mods.alt);
    if (mods.scale) {
      applyScale(scaleOne(r.doc, r.id, next, r.children), phase === "end");
      if (phase === "end") { resizeStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
      return;
    }
    if (r.node.type === "text" && r.node.text?.path) {
      // Text auf Pfad: der Pfad wird mitskaliert (vom Stand vor der Geste)
      void applyText(r.id, { transform: next.transform, textPath: scaleTextPath(r.node.text.path, r.node.size, next.size) });
    } else if (r.node.type === "text") {
      // Breite gezogen → feste Breite, Höhe folgt dem Text; nur Höhe → fester Rahmen
      const widthChanged = handle !== "n" && handle !== "s";
      void applyText(r.id, { size: next.size, transform: next.transform, autoResize: widthChanged && (handle === "e" || handle === "w") ? "height" : "none" });
    } else if (r.node.vector) applyVectorSize(r.node, next.transform, next.size);
    else {
      // Instanz: Ebenen der Komponente folgen ihren Constraints, immer vom Stand vor der Geste gerechnet
      const ri = r.node.type === "instance" ? resizeInstance(r.doc, r.id, next.size, r.children) : undefined;
      session.ydoc.transact(() => {
        if (ri) addPaths(session.ydoc, ri.paths, LOCAL);
        setNodeFields(session.ydoc, r.id, { ...editFields(r.node, next), ...fixedAfterResize(r.node, next.size, r.node.parentId ? r.doc.nodes[r.node.parentId] : undefined), ...(ri ? { derived: ri.patch.derived ?? r.node.derived } : {}) }, LOCAL);
      }, LOCAL);
      if (ri && phase === "end") for (const t of ri.texts) void relayoutTextRef.current?.(t, undefined);
    }
    if (r.node.type !== "text") applyConstraints(r.doc, r.id, r.node.size, next.size, r.children, r.moved);
    if (phase === "end") { resizeStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
  }, [session, scene, applyText, applyVectorSize, applyConstraints, applyConstraintResult, startBox]);

  // Drehen um den Mittelpunkt (⇧ in 15°-Schritten)
  const onRotate = useCallback((address: string, deltaDeg: number, phase: "start" | "move" | "end", mods: { shift: boolean }) => {
    if (!session) return;
    if (address === SELECTION_BOX) {
      if (phase === "start") { boxStart.current = startBox(); session.undo.stopCapturing(); return; }
      const b = boxStart.current;
      if (!b) return;
      const deg = mods.shift ? Math.round(deltaDeg / 15) * 15 : Math.round(deltaDeg * 10) / 10;
      updateNodes(session.ydoc, rotateGroup(b.doc, b.items, { x: b.box.x + b.box.w / 2, y: b.box.y + b.box.h / 2 }, deg), LOCAL);
      if (phase === "end") { boxStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
      return;
    }
    if (phase === "start") {
      const h = scene?.byAddress.get(address);
      const n = session.mirror.doc.nodes[address];
      if (!h || !n || n.locked) return;
      session.undo.stopCapturing();
      rotateStart.current = { id: address, node: n, hand: parentHandedness(h.world, n.transform) };
      return;
    }
    const r = rotateStart.current;
    if (!r || r.id !== address) return;
    let deg = rotationOf(r.node.transform) - deltaDeg * r.hand;
    deg = mods.shift ? Math.round(deg / 15) * 15 : Math.round(deg * 10) / 10;
    deg = normalizeDeg(deg);
    setNodeFields(session.ydoc, r.id, { transform: withRotation(r.node.transform, r.node.size, deg) }, LOCAL);
    if (phase === "end") { rotateStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
  }, [session, scene, startBox]);

  // Formwerkzeug: neue Ebene im innersten Frame unter dem Startpunkt (sonst auf der Seite)
  const onCreate = useCallback((kind: DrawTool, rect: { x: number; y: number; w: number; h: number }, dragged: boolean, line?: { a: { x: number; y: number }; b: { x: number; y: number } }) => {
    if (!session || !live || !pageId || !scene) return;
    let parent: { id: string; world: Matrix; depth: number } | undefined;
    for (const h of scene.hits) {
      const b = h.bounds;
      // Sections liegen wie in Figma nur auf der Seite oder in anderen Sections
      if (!CONTAINER.has(h.node.type) || (kind === "section" && h.node.type !== "section") || h.address.includes(";") || rect.x < b.x || rect.y < b.y || rect.x > b.x + b.w || rect.y > b.y + b.h) continue;
      if (!parent || h.depth >= parent.depth) parent = { id: h.address, world: h.world, depth: h.depth };
    }
    const doc = session.mirror.doc;
    const parentId = parent?.id ?? pageId;
    // in Auto Layout: in den Fluss an die Stelle unter dem Startpunkt (wie in Figma), sonst ans Ende
    const flowPos = (): string => {
      const p = doc.nodes[parentId];
      const sibs = childrenOf(doc, parentId, live.children);
      const I = parent ? invert(parent.world) : undefined;
      const lp = I ? { x: I[0] * rect.x + I[2] * rect.y + I[4], y: I[1] * rect.x + I[3] * rect.y + I[5] } : { x: rect.x, y: rect.y };
      const before = p ? flowInsertBefore(p, sibs, lp) : undefined;
      if (!before) return lastPosition(doc, parentId, live.children);
      const i = sibs.indexOf(before);
      return between(sibs[i - 1]?.position ?? null, before.position);
    };
    if (kind === "text") {
      const t = newText(parentId, flowPos(), parent?.world ?? [1, 0, 0, 1, 0, 0], rect.x, rect.y);
      if (dragged) { t.size = { x: Math.max(10, Math.round(rect.w)), y: Math.max(10, Math.round(rect.h)) }; t.text = { ...t.text!, autoResize: rect.h > 40 ? "none" : "height" }; }
      session.undo.stopCapturing();
      insertNodes(session.ydoc, [t], LOCAL);
      setTool("select");
      select(t.id);
      startTextEdit(t.id);
      return;
    }
    const count = Object.values(doc.nodes).filter((n) => n.name.startsWith(SHAPE_NAME[kind] + " ")).length + 1;
    const node = line && isLineTool(kind)
      ? newLine(kind, parentId, flowPos(), parent?.world ?? [1, 0, 0, 1, 0, 0], line.a, line.b, count)
      : newShape(kind, parentId, flowPos(), parent?.world ?? [1, 0, 0, 1, 0, 0], rect, count);
    // Section nimmt auf, was ganz in ihr liegt (ein Rückgängig-Schritt mit dem Anlegen)
    const adopt = kind === "section" && dragged ? adoptIntoSection(doc, node, parent?.world ?? [1, 0, 0, 1, 0, 0], rect, (id) => { const h = scene.byAddress.get(id); return h ? { world: h.world, bounds: h.bounds } : undefined; }, live.children) : {};
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      insertNodes(session.ydoc, [node], LOCAL);
      if (Object.keys(adopt).length) updateNodes(session.ydoc, adopt, LOCAL);
    }, LOCAL);
    session.undo.stopCapturing();
    // Einstellung „Werkzeug aktiv lassen“ (Welle 8.8): weiter zeichnen statt zurück zu „Auswählen“
    if (!editorPrefs().keepTool) setTool("select");
    select(node.id);
  }, [session, live, pageId, scene, select, startTextEdit]);

  // Frame-Werkzeug: Vorlage aus der rechten Leiste → Frame rechts neben dem Inhalt, auswählen und ins Bild holen
  const insertFramePreset = useCallback((p: FramePreset, o: Orientation) => {
    if (!session || !live || !pageId) return;
    const doc = session.mirror.doc;
    const { size, device } = presetFrame(p, o);
    const at = presetPlacement(live.children, pageId);
    const node = newShape("frame", pageId, lastPosition(doc, pageId, live.children), [1, 0, 0, 1, 0, 0], { x: at.x, y: at.y, w: size.x, h: size.y }, 1);
    node.name = presetName(p, childrenOf(doc, pageId, live.children).map((n) => n.name));
    if (device) node.device = device;
    session.undo.stopCapturing();
    insertNodes(session.ydoc, [node], LOCAL);
    session.undo.stopCapturing();
    setTool("select");
    select(node.id);
    pendingZoom.current = node.id;
  }, [session, live, pageId, select]);

  // Stift: fertiger Pfad → neuer Vektor im innersten Frame unter dem ersten Punkt
  const onPen = useCallback((anchors: VectorAnchor[], closed: boolean, continueId?: string) => {
    if (!session || !live || !pageId || !scene) return;
    // weitergezeichneter Pfad: Punkte in den Knotenraum zurück, Lage und Größe neu
    const cont = continueId ? session.mirror.doc.nodes[continueId] : undefined;
    const ch = continueId ? scene.byAddress.get(continueId) : undefined;
    if (cont?.vector && ch) {
      const I = invert(ch.world);
      const local = mapVector({ anchors, closed }, (q) => ({ x: I[0] * q.x + I[2] * q.y + I[4], y: I[1] * q.x + I[3] * q.y + I[5] }));
      const r = vectorFields(cont.transform, local, cont.derived);
      session.undo.stopCapturing();
      session.ydoc.transact(() => { addPaths(session.ydoc, r.paths, LOCAL); setNodeFields(session.ydoc, cont.id, r.fields, LOCAL); }, LOCAL);
      session.undo.stopCapturing();
      setTool("select");
      select(cont.id);
      return;
    }
    const start = anchors[0]!;
    let parent: { id: string; world: Matrix; depth: number } | undefined;
    for (const h of scene.hits) {
      const b = h.bounds;
      if (!CONTAINER.has(h.node.type) || h.address.includes(";") || start.x < b.x || start.y < b.y || start.x > b.x + b.w || start.y > b.y + b.h) continue;
      if (!parent || h.depth >= parent.depth) parent = { id: h.address, world: h.world, depth: h.depth };
    }
    const doc = session.mirror.doc;
    const parentId = parent?.id ?? pageId;
    const count = Object.values(doc.nodes).filter((n) => n.type === "vector" && n.name.startsWith("Vektor")).length + 1;
    const { node, paths } = newVector(parentId, lastPosition(doc, parentId, live.children), parent?.world ?? [1, 0, 0, 1, 0, 0], anchors, closed, count);
    if (doc.nodes[parentId]?.autoLayout) node.layoutChild = { grow: 0, alignSelf: "auto", absolute: true };
    session.undo.stopCapturing();
    session.ydoc.transact(() => { addPaths(session.ydoc, paths, LOCAL); insertNodes(session.ydoc, [node], LOCAL); }, LOCAL);
    session.undo.stopCapturing();
    setTool((t) => (t === "pencil" || editorPrefs().keepTool ? t : "select"));
    select(node.id);
  }, [session, live, pageId, scene, select]);


  // Farbprofil der Datei (Metadaten, nicht rückgängig zu machen – einfach wieder umstellen)
  const writeColorProfile = useCallback((profile: ColorProfile) => {
    if (!session) return;
    setColorProfile(session.ydoc, profile, LOCAL);
    notify(profile === "display-p3"
      ? `Farbprofil Display P3${displaySupportsP3() ? "" : " – dieser Bildschirm zeigt nur sRGB, die Farben wirken hier gleich"}.`
      : "Farbprofil sRGB.", "info");
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  // Inspektor: Felder ändern (veraltete Figma-Geometrie wird dabei verworfen)
  // Variablen und Collections schreiben, danach gebundene Werte nachziehen (im selben Rückgängig-Schritt)
  const writeVariables = useCallback((w: VariableWrite) => {
    if (!session) return;
    const before = session.mirror.doc;
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      if (w.collections) setTableEntries(session.ydoc, "variableCollections", w.collections, LOCAL);
      if (w.variables) setTableEntries(session.ydoc, "variables", w.variables, LOCAL);
    }, LOCAL);
    // an geänderte Variablen gebundene Werte nachziehen (auch in Instanzen), Texte neu setzen (Strang Y)
    void syncBoundNowRef.current({ vars: variableChangeFilter(before, session.mirror.doc, { variables: Object.keys(w.variables ?? {}), collections: Object.keys(w.collections ?? {}) }) });
    session.undo.stopCapturing();
  }, [session]);

  // Text-Variablen für Schrift und Schnitt (Inspektor)
  const fontVariables = useMemo(() => {
    const doc = live?.doc;
    if (!doc) return undefined;
    return bindVariables(doc, "string").map((v) => ({ ...v, value: v.value as string }));
  }, [live?.doc.variables, live?.doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Schrift bzw. Schnitt einer Textebene an eine Text-Variable binden (Wert per Neusatz) oder lösen */
  const bindFontAt = useCallback((id: string, field: FontField, variableId: string | undefined) => {
    if (!session) return;
    const doc = session.mirror.doc, n = doc.nodes[id];
    if (!n || n.type !== "text") return;
    session.undo.stopCapturing();
    setNodeFields(session.ydoc, id, bindFont(n, field, variableId), LOCAL);
    const value = variableId ? resolveVariableString(doc, variableId) : undefined;
    if (value !== undefined) void applyText(id, { style: fontStylePatch({ [field]: value }), keepBindings: true });
  }, [session, applyText]);

  // Werte je Breakpoint: Variablen/Collections und Bindung an der Ebene; Text am Standard-Breakpoint neu setzen
  const writeBreakpoint = useCallback((nodeId: string | undefined, e: BreakpointEdit) => {
    if (!session) return;
    const { text, ...rest } = e.node ?? {};
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      if (e.collections) setTableEntries(session.ydoc, "variableCollections", e.collections, LOCAL);
      if (e.variables) setTableEntries(session.ydoc, "variables", e.variables, LOCAL);
      if (nodeId && Object.keys(rest).length) {
        const n = session.mirror.doc.nodes[nodeId];
        if (n) setNodeFields(session.ydoc, nodeId, editFields(n, rest), LOCAL);
      }
    }, LOCAL);
    if (nodeId && text) void applyText(nodeId, { style: text.style });
  }, [session, applyText]);

  // Daten einsetzen (ein Undo-Schritt): Listen neu aufbauen, Texte neu setzen, Bilder tauschen
  const applyData = useCallback(async (rootId?: string) => {
    if (!session) return;
    const doc = session.mirror.doc;
    const ops = dataOps(doc, rootId ? { rootId } : {}).ops;
    const layoutText = fonts ? await textLayouter(fonts, doc, ops) : undefined;
    session.undo.stopCapturing();
    try {
      const r = writeDataToYDoc(session.ydoc, { newId, ...(layoutText ? { layoutText } : {}), ...(rootId ? { rootId } : {}), origin: LOCAL });
      notify(r.lists || r.bound || r.variables ? `Daten eingesetzt: ${r.bound} Ebene(n)${r.lists ? `, ${r.lists} Liste(n) mit ${r.rows + r.lists} Zeilen` : ""}${r.variables ? `, ${r.variables} Variable(n)` : ""}` : "Keine gebundenen Ebenen", r.lists || r.bound ? "success" : "info");
    } catch (e) { notify(e instanceof OpError ? e.message : `Daten nicht eingesetzt: ${(e as Error).message}`, "error"); }
    session.undo.stopCapturing();
  }, [session, fonts]);
  const bindData = useCallback((nodeId: string, b: DataBinding | null) => {
    if (!session) return;
    const n = session.mirror.doc.nodes[nodeId];
    if (!n) return;
    session.undo.stopCapturing();
    setNodeFields(session.ydoc, nodeId, dataBindingPatch(n, b), LOCAL);
    if (b) void applyData();
    else session.undo.stopCapturing();
  }, [session, applyData]);

  // Sprachen und Übersetzungen schreiben
  const writeL10n = useCallback((w: L10nWrite) => {
    if (!session) return;
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      if (w.languages) setTableEntries(session.ydoc, "languages", w.languages, LOCAL);
      if (w.translations) setTableEntries(session.ydoc, "translations", w.translations, LOCAL);
    }, LOCAL);
    session.undo.stopCapturing();
  }, [session]);
  /** Schlüssel an Texte setzen (in Instanzen an der Komponente bzw. als Override) */
  const assignKeys = useCallback((pairs: [string, string][]) => {
    if (!session || !live) return;
    let doc = session.mirror.doc;
    const changes: Record<string, Partial<Node>> = {};
    for (const [address, key] of pairs) {
      for (const [id, patch] of Object.entries(assignTextKey(doc, address, key, live.children))) {
        changes[id] = { ...changes[id], ...patch };
        doc = { ...doc, nodes: { ...doc.nodes, [id]: { ...doc.nodes[id]!, ...patch } } };
      }
    }
    if (Object.keys(changes).length) updateNodes(session.ydoc, changes, LOCAL);
  }, [session, live]);

  // Stile schreiben; verknüpfte Ebenen in derselben Transaktion nachziehen, Texte danach neu setzen
  const writeStyles = useCallback((w: StyleWrite) => {
    if (!session) return;
    const cur = session.mirror.doc;
    const styles = { ...(cur.styles ?? {}) };
    for (const [k, v] of Object.entries(w)) { if (v) styles[k] = v; else delete styles[k]; }
    const next = { ...cur, styles };
    const texts: { id: string; style: Style }[] = [];
    // Stil und Neusatz verknüpfter Texte sind ein Rückgängig-Schritt, auch wenn das Laden der Schrift dauert
    const step = beginEditStep(session.undo);
    session.ydoc.transact(() => {
      setTableEntries(session.ydoc, "styles", w, LOCAL);
      for (const [k, v] of Object.entries(w)) {
        if (!v) { const u = unlinkStyle(cur, k); if (Object.keys(u).length) updateNodes(session.ydoc, u, LOCAL); continue; }
        // nur Name, Ordner oder Reihenfolge geändert: Ebenen bleiben unberührt
        if (sameStyleValues(cur.styles?.[k], v)) continue;
        const c = styleChanges(next, k);
        if (Object.keys(c.updates).length) updateNodes(session.ydoc, c.updates, LOCAL);
        for (const t of c.texts) texts.push({ id: t, style: v });
      }
    }, LOCAL);
    void Promise.allSettled(texts.flatMap((t) => (t.style.text ? [applyText(t.id, textStyleChange(t.style), { styleRef: t.style.id })] : []))).finally(() => step.end());
  }, [session, applyText]);

  /** Stil an der gewählten Ebene setzen, lösen oder aus ihr anlegen */
  const styleAction = useCallback((address: string, kind: StyleKind, a: { apply: string | undefined } | { create: true }) => {
    if (!session) return;
    const cur = session.mirror.doc;
    const n = cur.nodes[address];
    if (!n) return;
    session.undo.stopCapturing();
    if ("create" in a) {
      const id = `st:${newId()}`;
      const count = Object.values(cur.styles ?? {}).filter((s) => s.type === styleTypeOf(kind)).length + 1;
      const st = styleFromNode(n, kind, id, `${STYLE_KIND_LABEL[kind]}/${n.name || "Stil"} ${count}`);
      if (!st) return;
      session.ydoc.transact(() => {
        setTableEntries(session.ydoc, "styles", { [id]: st }, LOCAL);
        setNodeFields(session.ydoc, n.id, { styleRefs: { ...(n.styleRefs ?? {}), [kind]: id } }, LOCAL);
      }, LOCAL);
      setShowStyles({ focus: id });
      return;
    }
    if (kind === "text" && a.apply) {
      const st = cur.styles?.[a.apply];
      if (st?.text) void applyText(n.id, textStyleChange(st), { styleRef: st.id });
      return;
    }
    const p = applyStyle(cur, n.id, kind, a.apply);
    if (p) setNodeFields(session.ydoc, n.id, editFields(n, p), LOCAL);
    session.undo.stopCapturing();
  }, [session, applyText]);

  // ---- Bibliotheken ----
  /** Übernahme aus einer Bibliothek in einer Transaktion schreiben */

  const applyImport = useCallback((r: LibraryImport & { dropStyles?: string[]; dropVariables?: string[]; dropCollections?: string[] }) => {
    if (!session) return;
    const cur = session.mirror.doc;
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      addPaths(session.ydoc, r.paths, LOCAL);
      if (Object.keys(r.assets).length) setTableEntries(session.ydoc, "assets", r.assets, LOCAL);
      if (Object.keys(r.collections).length) setTableEntries(session.ydoc, "variableCollections", r.collections, LOCAL);
      if (Object.keys(r.variables).length) setTableEntries(session.ydoc, "variables", r.variables, LOCAL);
      if (Object.keys(r.styles).length) setTableEntries(session.ydoc, "styles", r.styles, LOCAL);
      if (r.nodes.length) upsertNodes(session.ydoc, r.nodes, LOCAL);
      if (r.remove.length) deleteNodes(session.ydoc, cur, r.remove, LOCAL);
      if (r.dropStyles?.length) setTableEntries(session.ydoc, "styles", Object.fromEntries(r.dropStyles.map((id) => [id, undefined])), LOCAL);
      if (r.dropVariables?.length) setTableEntries(session.ydoc, "variables", Object.fromEntries(r.dropVariables.map((id) => [id, undefined])), LOCAL);
      if (r.dropCollections?.length) setTableEntries(session.ydoc, "variableCollections", Object.fromEntries(r.dropCollections.map((id) => [id, undefined])), LOCAL);
    }, LOCAL);
    // neue Werte der Bibliothek an gebundenen Ebenen nachziehen (Farben, Zahlen, Sichtbarkeit; Texte per Neusatz) –
    // nur an geänderte Variablen gebundene (Strang Y)
    void syncBoundNowRef.current({ vars: variableChangeFilter(cur, session.mirror.doc, { variables: [...Object.keys(r.variables), ...(r.dropVariables ?? [])], collections: [...Object.keys(r.collections), ...(r.dropCollections ?? [])] }) });
    session.undo.stopCapturing();
  }, [session]);

  /** Verwendungen veralteter Komponenten, Variablen und Stile (nur beim Bearbeiten) */
  const deprecatedUses = useMemo(() => (editing && live ? deprecatedUsage(live.doc) : []), [editing, live]);
  const deprecatedCount = deprecatedUses.reduce((n, u) => n + (u.replacement ? u.nodes.length : 0), 0);
  /** alle Verwendungen auf den Ersatz umstellen; fehlende Ersatz-Einträge vorher aus der Bibliothek übernehmen */
  const replaceAllDeprecated = useCallback(async () => {
    if (!session) return;
    try {
      const first = replaceDeprecated(session.mirror.doc);
      const byLib = new Map<string, typeof first.missing>();
      for (const m of first.missing) if (m.libraryId && m.replacementKey) byLib.set(m.libraryId, [...(byLib.get(m.libraryId) ?? []), m]);
      for (const [libId, list] of byLib) {
        const snap = await api.librarySnapshot(libId);
        const want = { components: [] as string[], variables: [] as string[], styles: [] as string[] };
        for (const m of list) {
          const key = m.replacementKey!;
          if (m.kind === "component") want.components.push(key);
          else if (m.kind === "variable") { const v = snap.variables.find((x) => `${libId}:${x.id}` === key); if (v) want.variables.push(v.id); }
          else { const st = snap.styles.find((x) => (x.key ?? `${libId}:${x.id}`) === key); if (st) want.styles.push(st.id); }
        }
        const { [libId]: _own, ...pinned } = libPins.current;
        const r = importFromLibrary(session.mirror.doc, snap, want, { pinned });
        applyImport(r);
        reportConflicts(r.conflicts);
      }
      const r = replaceDeprecated(session.mirror.doc);
      if (Object.keys(r.updates).length) {
        session.undo.stopCapturing();
        updateNodes(session.ydoc, r.updates, LOCAL);
        session.undo.stopCapturing();
      }
      const rest = r.missing.length ? ` · ${r.missing.length} ohne verfügbaren Ersatz` : "";
      notify(r.replaced ? `${r.replaced} Verwendung${r.replaced === 1 ? "" : "en"} umgestellt${rest}` : `Nichts umzustellen${rest}`, r.missing.length ? "info" : "success");
    } catch (e) { notify((e as Error).message, "error"); }
  }, [session, applyImport]);

  // ---- Assets: Instanzen einfügen ----
  // stabil halten (nur bei geänderter Menge neu), damit das Assets-Panel nicht bei jeder Änderung neu gruppiert
  const internalKey = meta?.pages.filter((p) => p.internal).map((p) => p.id).join("|") ?? "";
  const internalPages = useMemo(() => new Set(internalKey ? internalKey.split("|") : []), [internalKey]);
  /** Ansicht: Komponente auf ihrer Seite zeigen */
  const showComponent = useCallback((id: string, knownPage?: string) => {
    const d = session?.mirror.doc ?? view?.doc;
    const page = (d?.nodes[id] ? pageOf(d, id) : undefined) ?? knownPage;
    if (!page) return;
    // andere (im seitenweisen Modus evtl. noch nicht geladene) Seite: wählen und hinzoomen, sobald die Szene sie kennt
    if (page !== pageId) { setPage(page); pendingSelect.current = id; return; }
    zoomTo(id);
    select(id);
  }, [session, view, pageId, setPage, zoomTo, select]);
  // Spec-Ebenen (Welle 10.1): Markdown-Dokumente auf der Fläche, Verweise springen wie „Komponente zeigen“
  const specLayers = useSpecs({ session, live, pageId, scene, viewStore, editing, select, jump: showComponent, reveal: (id) => { pendingZoom.current = id; } });
  // Neue Überlappung auf oberster Ebene durch eine eigene Änderung: einmal dezent melden, wenn die Fläche ruht
  useOverlapNotice({ live, pageId, selection, enabled: editing, notify: (text) => notify(text, "info") });
  /** Kinder einer Seite bzw. eines Containers in der Ebenenliste nach Lage sortieren (Zeilen, darin links → rechts); Lage bleibt, ein Rückgängig-Schritt */
  const sortLayersByPosition = useCallback((parentId: string) => {
    if (!session || !live) return;
    const cur = session.mirror.doc;
    const kids = (live.children.get(parentId) ?? []).map((n) => cur.nodes[n.id] ?? n);
    const patch = sortPositions(kids, "position");
    if (!Object.keys(patch).length) { notify("Die Ebenen stehen schon nach Position.", "info"); return; }
    session.undo.stopCapturing();
    session.ydoc.transact(() => updateNodes(session.ydoc, patch, LOCAL), LOCAL);
    session.undo.stopCapturing();
    notify(`${kids.length} Ebenen nach Position sortiert. ⌘Z macht es rückgängig.`, "success");
  }, [session, live]);

  /** Aktuellen Ausschnitt als Lesezeichen merken */
  const addBookmarkHere = useCallback(async () => {
    const rect = canvas.current?.visible();
    if (!rect || !pageId) return;
    const name = (await askText({ title: "Ausschnitt merken", label: "Name", value: nextBookmarkName(bookmarks.filter((b) => b.pageId === pageId)), confirm: "Merken" }))?.trim();
    if (!name) return;
    writeBookmarks(addBookmark(bookmarks, { name: name.slice(0, 60), pageId, rect }));
    notify(`Lesezeichen „${name.slice(0, 60)}“ gemerkt`, "success");
  }, [bookmarks, pageId, writeBookmarks]);
  /** Zu einem Lesezeichen springen (auch auf eine andere Seite) */
  const goBookmark = useCallback((b: Bookmark) => {
    if (!pages.some((p) => p.id === b.pageId)) { notify("Die Seite des Lesezeichens gibt es nicht mehr", "error"); return; }
    if (b.pageId !== pageId) { setPage(b.pageId); setTimeout(() => canvas.current?.show(b.rect), 350); } else canvas.current?.show(b.rect);
  }, [pages, pageId, setPage]);
  const dragAsset = useRef<DragPayload>(undefined);
  const [dropHint, setDropHint] = useState<DropHint>();
  /** innerster Rahmen unter einem Weltpunkt (nicht im Inneren von Instanzen) */
  const containerAt = useCallback((x: number, y: number) => {
    let parent: { id: string; world: Matrix; depth: number; bounds: { x: number; y: number; w: number; h: number } } | undefined;
    for (const h of scene?.hits ?? []) {
      const b = h.bounds;
      if (!CONTAINER.has(h.node.type) || h.address.includes(";") || x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) continue;
      if (!parent || h.depth >= parent.depth) parent = { id: h.address, world: h.world, depth: h.depth, bounds: b };
    }
    return parent;
  }, [scene]);
  /** Weltpunkt unter dem Mauszeiger */
  const worldAt = useCallback((clientX: number, clientY: number) => {
    const r = document.querySelector(".canvas-wrap")?.getBoundingClientRect();
    const v = viewStore.get();
    return r ? { x: v.x + (clientX - r.left) / v.zoom, y: v.y + (clientY - r.top) / v.zoom } : undefined;
  }, [viewStore]);
  /** Einfügemarke: Zielrahmen und in Auto Layout die Lücke, in die die Instanz käme */
  const hintAt = useCallback((x: number, y: number): DropHint | undefined => {
    const t = containerAt(x, y);
    const doc = session?.mirror.doc;
    // Slot-Rahmen einer Instanz: die Komponente kommt in den Slot
    const slot = doc && scene && live ? slotTargetAt(doc, scene.hits, x, y, live.children) : undefined;
    if (slot) return { box: slot.bounds };
    if (!t || !doc || !scene || !live) return undefined;
    const n = doc.nodes[t.id];
    if (!n?.autoLayout || n.grid) return { box: t.bounds };
    const m = t.world, det = m[0] * m[3] - m[1] * m[2] || 1, dx = x - m[4], dy = y - m[5];
    const local = { x: (m[3] * dx - m[2] * dy) / det, y: (m[0] * dy - m[1] * dx) / det };
    const kids = childrenOf(doc, n.id, live.children);
    const flow = kids.filter((c) => c.visible && !c.layoutChild?.absolute);
    const before = flowInsertBefore(n, kids, local);
    const ref = before ?? flow[flow.length - 1];
    const b = ref && scene.byAddress.get(ref.id)?.bounds;
    if (!b) return { box: t.bounds };
    const gap = (n.autoLayout.spacing || 0) / 2;
    if (n.autoLayout.direction === "horizontal") {
      const lx = before ? b.x - gap : b.x + b.w + gap;
      return { box: t.bounds, line: { x1: lx, y1: b.y, x2: lx, y2: b.y + b.h } };
    }
    const ly = before ? b.y - gap : b.y + b.h + gap;
    return { box: t.bounds, line: { x1: b.x, y1: ly, x2: b.x + b.w, y2: ly } };
  }, [containerAt, session, scene, live]);
  /**
   * Instanz eines Assets einfügen: am Weltpunkt `at` (Ziehen) oder – per Klick – in den gewählten Rahmen
   * bzw. mittig in die Ansicht. Bibliothekskomponenten werden zuerst übernommen.
   */
  const placeAsset = useCallback((ref: AssetRef, at?: { x: number; y: number }) => {
    if (!session || !pageId) return;
    let componentId: string | undefined;
    if (ref.kind === "library") {
      const { [ref.snap.libraryId]: _own, ...pinned } = libPins.current;
      const r = importFromLibrary(session.mirror.doc, ref.snap, { components: [ref.key] }, { pinned });
      applyImport(r);
      reportConflicts(r.conflicts);
      componentId = r.components[ref.key];
    } else componentId = ref.id;
    const doc = session.mirror.doc;
    // seitenweise: Komponente liegt auf einer noch nicht geladenen Seite – nur sie (samt Abhängigkeiten) schreibgeschützt
    // nachladen, nicht ihre ganze Seite (Strang F: die interne Bibliotheksseite bliebe sonst als Y.Doc im Speicher)
    if (componentId && !doc.nodes[componentId] && session.paged) {
      const cid = componentId;
      const homePage = componentIdx?.groups.flatMap((g) => g.items).find((it) => it.id === cid)?.pageId;
      void session.loadNodes(pageId, [cid], homePage).then(() => { if (session.mirror.doc.nodes[cid]) placeAssetRef.current?.(ref, at); else notify(`„${ref.name}“ wurde nicht gefunden.`, "error"); }, (e: Error) => notify(e.message, "error"));
      return;
    }
    if (!componentId || !doc.nodes[componentId]) { notify(`„${ref.name}“ wurde nicht gefunden.`, "error"); return; }
    const kids = childIndexOf(doc);
    const v = viewStore.get();
    const wrap = document.querySelector(".canvas-wrap");
    const center = { x: v.x + (wrap?.clientWidth ?? 800) / v.zoom / 2, y: v.y + (wrap?.clientHeight ?? 600) / v.zoom / 2 };
    let target: { parentId: string; x: number; y: number } = { parentId: pageId, ...center };
    // auf einen Slot-Rahmen gezogen: Instanz in den Slot legen (ein Rückgängig-Schritt)
    const slot = at && scene ? slotTargetAt(doc, scene.hits, at.x, at.y, kids) : undefined;
    if (slot && at && !slotWouldRecurse(doc, slot, componentId)) {
      const made = instanceAt(doc, componentId, kids, newId, { parentId: pageId, ...at });
      if (typeof made === "string") { notify(made, "error"); return; }
      const r = fillSlot(doc, slot.instanceId, slot.key, made.created, { children: kids });
      if (typeof r === "string") { notify(r, "info"); return; }
      // ohne Auto Layout im Slot: dort ablegen, wo losgelassen wurde (sonst legt das Layout)
      const slotNode = findSlotFrame(doc, slot.instanceId, slot.key, kids)?.node;
      const insert = slotNode?.autoLayout || slotNode?.grid ? r.insert : r.insert.map((n) => {
        if (n.parentId !== slot.instanceId) return n;
        const local = slotLocal(slot, [1, 0, 0, 1, at.x - n.size.x / 2, at.y - n.size.y / 2]);
        return { ...n, transform: [n.transform[0], n.transform[1], n.transform[2], n.transform[3], local[4], local[5]] as Matrix };
      });
      session.undo.stopCapturing();
      session.ydoc.transact(() => {
        insertNodes(session.ydoc, insert, LOCAL);
        if (Object.keys(r.update).length) updateNodes(session.ydoc, r.update, LOCAL);
      }, LOCAL);
      session.undo.stopCapturing();
      selectMany(insert.filter((n) => n.parentId === slot.instanceId).map((n) => n.id));
      notify(`„${ref.name}“ in den Slot „${slot.name}“ gelegt.`, "success");
      return;
    }
    if (at) target = { parentId: containerAt(at.x, at.y)?.id ?? pageId, ...at };
    else {
      const one = selection.length === 1 && !selection[0]!.includes(";") ? doc.nodes[selection[0]!] : undefined;
      const h = one && CONTAINER.has(one.type) ? scene?.byAddress.get(one.id) : undefined;
      if (one && h) target = { parentId: one.id, x: h.bounds.x + h.bounds.w / 2, y: h.bounds.y + h.bounds.h / 2 };
      else if (one?.parentId) {
        // gewählte Ebene in Auto Layout: gleich dahinter in denselben Fluss (Liste mit mehreren Instanzen füllen)
        const p = doc.nodes[one.parentId], b = scene?.byAddress.get(one.id)?.bounds;
        if (p?.autoLayout && b) target = p.autoLayout.direction === "horizontal"
          ? { parentId: p.id, x: b.x + b.w + 1, y: b.y + b.h / 2 }
          : { parentId: p.id, x: b.x + b.w / 2, y: b.y + b.h + 1 };
      }
    }
    let e = instanceAt(doc, componentId, kids, newId, target);
    // Klick bei gewählter Komponente selbst: dann eben mittig auf die Seite
    if (typeof e === "string" && !at && target.parentId !== pageId) e = instanceAt(doc, componentId, kids, newId, { parentId: pageId, ...center });
    if (typeof e === "string") { notify(e, "error"); return; }
    session.undo.stopCapturing();
    insertNodes(session.ydoc, e.created, LOCAL);
    session.undo.stopCapturing();
    selectMany(e.select);
    if (ref.kind === "library") notify(`„${ref.name}“ aus „${ref.snap.name}“ eingefügt.`, "success");
  }, [session, pageId, applyImport, viewStore, containerAt, selection, scene, selectMany, componentIdx]);
  const placeAssetRef = useRef(placeAsset);
  placeAssetRef.current = placeAsset;
  /** Komponente aus dem Assets-Panel als lokale ID (Bibliothek: erst übernehmen; Set: Standardvariante) */
  const assetComponent = useCallback((ref: AssetRef, variant: boolean): string | undefined => {
    if (!session) return undefined;
    let id: string | undefined = ref.kind === "local" ? ref.id : undefined;
    if (ref.kind === "library") {
      const { [ref.snap.libraryId]: _own, ...pinned } = libPins.current;
      const r = importFromLibrary(session.mirror.doc, ref.snap, { components: [ref.key] }, { pinned });
      applyImport(r);
      reportConflicts(r.conflicts);
      id = r.components[ref.key];
    }
    const doc = session.mirror.doc;
    const n = id ? doc.nodes[id] : undefined;
    if (variant && n?.type === "component-set") return childrenOf(doc, n.id, childIndexOf(doc)).find((c) => c.type === "component")?.id;
    return n ? id : undefined;
  }, [session, applyImport]);
  /** Instanz unter einem Weltpunkt (auch verschachtelt) – Ziel für ⌥-Ziehen einer Komponente */
  const instanceAtPoint = useCallback((x: number, y: number) => deepestHitAt(scene?.hits ?? [], x, y, (h) => h.node.type === "instance"), [scene]);
  /** Ebene unter einem Weltpunkt, die einen Stil bekommen kann (nicht in Instanzen) */
  const styleTargetAt = useCallback((x: number, y: number) => deepestHitAt(scene?.hits ?? [], x, y, (h) => !h.address.includes(";") && h.node.type !== "page"), [scene]);
  /** ⌥-Ziehen: Instanz durch die Komponente ersetzen (Overrides bleiben, soweit die neue Komponente sie hat) */
  const swapAt = useCallback((ref: AssetRef, address: string) => {
    if (!session || !live) return;
    // Übernahme aus der Bibliothek und Tausch sind ein Rückgängig-Schritt
    const step = beginEditStep(session.undo, { hold: true });
    const comp = assetComponent(ref, true);
    const r = comp ? swapInstance(session.mirror.doc, address, comp, childIndexOf(session.mirror.doc)) : `„${ref.name}“ wurde nicht gefunden.`;
    if (typeof r === "string") { step.end(); notify(r, "error"); return; }
    setNodeFields(session.ydoc, r.id, r.patch, LOCAL);
    step.end();
    selectMany([address]);
    notify(`Instanz durch „${ref.name}“ ersetzt.`, "success");
  }, [session, live, assetComponent, selectMany]);
  /** Stil aus dem Assets-Panel: ID in dieser Datei (Bibliothek: erst übernehmen) */
  const adoptStyle = useCallback((pick: StylePick): string | undefined => {
    if (!session) return undefined;
    if (pick.kind === "local") return pick.style.id;
    const { [pick.snap.libraryId]: _own, ...pinned } = libPins.current;
    const r = importFromLibrary(session.mirror.doc, pick.snap, { styles: [pick.style.id] }, { pinned });
    applyImport(r);
    reportConflicts(r.conflicts);
    const want = `${libraryPrefix(pick.snap.libraryId)}${pick.style.id}`;
    return r.styles[want] ? want : Object.keys(r.styles)[0];
  }, [session, applyImport]);
  /** Stil auf Ebenen anwenden (Klick im Panel: Auswahl; Ziehen: Ebene am Ziel) – ein Rückgängig-Schritt */
  const applyStyleTo = useCallback((pick: StylePick, addresses: string[]) => {
    if (!session) return;
    const nodes = addresses.filter((a) => !a.includes(";")).flatMap((a) => { const n = session.mirror.doc.nodes[a]; return n && styleKindFor(n, pick.style.type) ? [n] : []; });
    if (!nodes.length) { notify(addresses.length ? `„${pick.style.name}“ passt nicht zur Auswahl${pick.style.type === "text" ? " (Textstile nur an Textebenen)" : pick.style.type === "grid" ? " (Raster nur an Rahmen)" : ""}.` : "Erst eine Ebene auswählen, dann den Stil anklicken.", "info"); return; }
    const step = beginEditStep(session.undo, { hold: true });
    const id = adoptStyle(pick);
    const doc = session.mirror.doc;
    const st = id ? doc.styles?.[id] : undefined;
    if (!st) { step.end(); notify(`„${pick.style.name}“ wurde nicht gefunden.`, "error"); return; }
    const texts: Promise<void>[] = [];
    session.ydoc.transact(() => {
      for (const n of nodes) {
        const kind = styleKindFor(n, st.type)!;
        if (kind === "text") { texts.push(applyText(n.id, textStyleChange(st), { styleRef: st.id })); continue; }
        const p = applyStyle(doc, n.id, kind, st.id);
        if (p) setNodeFields(session.ydoc, n.id, editFields(n, p), LOCAL);
      }
    }, LOCAL);
    void Promise.allSettled(texts).finally(() => step.end());
  }, [session, adoptStyle, applyText]);
  /** Füllung der Auswahl an eine Farbvariable binden (Bibliothek: erst übernehmen) – ein Rückgängig-Schritt */
  const bindVariableTo = useCallback((pick: VariablePick, addresses: string[]) => {
    if (!session) return;
    const ids = addresses.filter((a) => !a.includes(";") && session.mirror.doc.nodes[a]);
    if (!ids.length) { notify("Erst eine Ebene auswählen, dann die Farbvariable anklicken.", "info"); return; }
    const step = beginEditStep(session.undo, { hold: true });
    let id: string | undefined = pick.variable.id;
    if (pick.kind === "library") {
      const { [pick.snap.libraryId]: _own, ...pinned } = libPins.current;
      const r = importFromLibrary(session.mirror.doc, pick.snap, { variables: [pick.variable.id] }, { pinned });
      applyImport(r);
      const want = `${libraryPrefix(pick.snap.libraryId)}${pick.variable.id}`;
      id = r.variables[want] ? want : Object.entries(r.variables).find(([, v]) => v.name === pick.variable.name)?.[0];
    }
    const doc = session.mirror.doc;
    const color = id ? resolveVariableColor(doc, id, defaultModes(doc)) : undefined;
    if (!id || !color) { step.end(); notify(`„${pick.variable.name}“ lässt sich nicht auflösen.`, "error"); return; }
    session.ydoc.transact(() => {
      for (const a of ids) { const n = doc.nodes[a]!; setNodeFields(session.ydoc, a, editFields(n, detachEditedStyles(n, fillWithVariable(n, id, color))), LOCAL); }
    }, LOCAL);
    step.end();
  }, [session, applyImport]);
  /**
   * Bilddateien einfügen (Ziehen aus dem Finder, Zwischenablage): hochladen und je Bild ein Rechteck mit Bildfüllung in
   * Originalgröße anlegen – höchstens so groß wie der Zielrahmen – am Weltpunkt `at` bzw. mittig in der Ansicht.
   */
  const insertImages = useCallback(async (files: File[], at?: { x: number; y: number }) => {
    if (!session || !pageId || !loaded || !live) return;
    const imgs = files.filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type) || isMediaFile(f));
    if (!imgs.length) { if (files.length) notify("Einfügen lassen sich PNG, JPEG, GIF, WebP, MP4, WebM und Lottie (JSON).", "info"); return; }
    const v = viewStore.get();
    const wrap = document.querySelector(".canvas-wrap");
    let x0 = at?.x ?? v.x + (wrap?.clientWidth ?? 800) / v.zoom / 2, y0 = at?.y ?? v.y + (wrap?.clientHeight ?? 600) / v.zoom / 2;
    // ohne Zielpunkt: in den gewählten Rahmen
    const one = !at && selection.length === 1 && !selection[0]!.includes(";") ? session.mirror.doc.nodes[selection[0]!] : undefined;
    const sel = one && CONTAINER.has(one.type) ? scene?.byAddress.get(one.id) : undefined;
    if (sel) { x0 = sel.bounds.x + sel.bounds.w / 2; y0 = sel.bounds.y + sel.bounds.h / 2; }
    const created: Node[] = [];
    for (const f of imgs) {
      const up = await uploadAsset(f);
      if (!up) continue;
      const { w, h } = up;
      const doc = session.mirror.doc;
      const target = sel ? { id: one!.id, world: sel.world, bounds: sel.bounds } : containerAt(x0, y0);
      const k = Math.min(1, (target?.bounds.w ?? 1600) / w, (target?.bounds.h ?? 1600) / h);
      const iw = Math.max(1, Math.round(w * k)), ih = Math.max(1, Math.round(h * k));
      const parentId = target?.id ?? pageId;
      const node = newShape("rectangle", parentId, lastPosition(doc, parentId, live.children), target?.world ?? [1, 0, 0, 1, 0, 0], { x: x0 - iw / 2, y: y0 - ih / 2, w: iw, h: ih }, 0);
      node.name = f.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80) || (up.media ? (up.media.kind === "video" ? "Video" : "Animation") : "Bild");
      node.fills = [{ type: "image", imageHash: up.imageHash, scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal", ...(up.media ? { media: up.media } : {}) }];
      created.push(node);
      x0 += 24; y0 += 24;
    }
    if (!created.length) return;
    session.undo.stopCapturing();
    insertNodes(session.ydoc, created, LOCAL);
    session.undo.stopCapturing();
    selectMany(created.map((n) => n.id));
    setImgRev((x) => x + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, pageId, loaded, live, viewStore, selection, scene, fileId, containerAt, selectMany]);

  /** Bilddateien wählen und einfügen (Formmenü) */
  const pickImages = useCallback((motion = false) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = motion ? MEDIA_ACCEPT : "image/png,image/jpeg,image/gif,image/webp";
    input.onchange = () => { if (input.files?.length) void insertImages([...input.files]); };
    input.click();
  }, [insertImages]);

  /**
   * Datei für eine Bildfüllung hochladen: Bilder direkt; Videos und Lottie mit Standbild (das zeigen Editor, Vorschauen
   * und Exporte, der Prototyp spielt das Bewegtbild). Bytes des Bilds gleich in den Bildspeicher.
   */
  const uploadAsset = async (f: File): Promise<UploadedFill | undefined> => {
    if (!loaded) return undefined;
    try {
      if (isMediaFile(f)) {
        const m = await prepareMedia(loaded.ck, f);
        const poster = new File([m.poster], `${f.name}.png`, { type: "image/png" });
        const [p, r] = await Promise.all([api.uploadImage(fileId, poster), api.uploadImage(fileId, m.file)]);
        loaded.ctx.images.set(p.hash, new Uint8Array(await m.poster.arrayBuffer()));
        loaded.ctx.imageCache.delete(p.hash);
        return { imageHash: p.hash, media: { kind: m.kind, hash: r.hash }, w: m.width, h: m.height };
      }
      let w = 200, h = 200;
      try { const b = await createImageBitmap(f); w = b.width; h = b.height; b.close(); } catch { /* Größe unbekannt */ }
      const r = await api.uploadImage(fileId, f);
      // gleich zeigen, ohne auf den Abruf zu warten
      loaded.ctx.images.set(r.hash, new Uint8Array(await f.arrayBuffer()));
      loaded.ctx.imageCache.delete(r.hash);
      return { imageHash: r.hash, w, h };
    } catch (e) { notify(`„${f.name}“: ${(e as Error).message}`, "error"); return undefined; }
  };

  /** Vorschaubild der Datei (Übersicht): Seite oder Frame */
  const setCover = async (cover: { pageId: string; nodeId?: string }) => {
    try {
      const meta = await api.updateFile(fileId, { cover });
      setLoaded((l) => l && { ...l, meta: { ...l.meta, cover: meta.cover } });
      notify(cover.nodeId ? "Frame ist jetzt das Vorschaubild der Datei" : "Seite ist jetzt das Vorschaubild der Datei");
    } catch (e) { notify((e as Error).message, "error"); }
  };

  /** Bild, Video oder Lottie für eine Bildfüllung hochladen (Inspektor) */
  const uploadImageFill = useCallback(async (f: File): Promise<UploadedFill | undefined> => {
    const r = await uploadAsset(f);
    if (r) setImgRev((x) => x + 1);
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, fileId]);

  const stageDrag = editing ? {
    onDragOver(e: React.DragEvent) {
      if (!dragAsset.current && e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; return; }
      const ref = dragAsset.current;
      if (!ref) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const w = worldAt(e.clientX, e.clientY);
      // Farbstil: Ebene unter dem Zeiger; Komponente mit ⌥: Instanz unter dem Zeiger; sonst Einfügemarke
      const box = (h: { bounds: DropHint["box"] } | undefined): DropHint | undefined => (h ? { box: h.bounds } : undefined);
      const next = !w ? undefined : ref.kind === "style" ? box(styleTargetAt(w.x, w.y)) : e.altKey ? box(instanceAtPoint(w.x, w.y)) : hintAt(w.x, w.y);
      setDropHint((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    },
    onDragLeave(e: React.DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDropHint(undefined);
    },
    onDrop(e: React.DragEvent) {
      const ref = dragAsset.current;
      if (!ref && e.dataTransfer.files.length) {
        e.preventDefault();
        const w = worldAt(e.clientX, e.clientY);
        // .md-Dateien werden Specs, der Rest Bilder bzw. Medien
        void specLayers.importFiles([...e.dataTransfer.files], w ?? undefined).then((rest) => { if (rest.length) void insertImages(rest, w ?? undefined); });
        return;
      }
      if (!ref) return;
      e.preventDefault();
      dragAsset.current = undefined;
      setDropHint(undefined);
      const w = worldAt(e.clientX, e.clientY);
      if (!w) return;
      if (ref.kind === "style") { const h = styleTargetAt(w.x, w.y); if (h) applyStyleTo(ref.pick, [h.address]); else notify("Den Farbstil auf eine Ebene ziehen.", "info"); return; }
      const inst = e.altKey ? instanceAtPoint(w.x, w.y) : undefined;
      if (inst) swapAt(ref, inst.address); else placeAsset(ref, w);
    },
  } : {};

  const libraryActions = useMemo(() => ({
    insert(snap: LibrarySnapshot, key: string) {
      placeAsset({ kind: "library", snap, key, name: snap.components.find((c) => c.key === key)?.name ?? key });
    },
    adopt(snap: LibrarySnapshot, what: "styles" | "variables") {
      if (!session) return;
      const cur = session.mirror.doc;
      const r = what === "styles"
        ? importFromLibrary(cur, snap, { styles: snap.styles.map((s) => s.id) })
        : importFromLibrary(cur, snap, { variables: snap.variables.filter((v) => !v.hiddenFromPublishing).map((v) => v.id) });
      applyImport(r);
      notify(what === "styles" ? `${Object.keys(r.styles).length} Stile aus „${snap.name}“ übernommen.` : `${Object.keys(r.variables).length} Variablen aus „${snap.name}“ übernommen.`, "success");
    },
    update(snap: LibrarySnapshot) {
      if (!session) return;
      const { [snap.libraryId]: _own, ...pinned } = libPins.current;
      const r = refreshFromLibrary(session.mirror.doc, snap, { pinned });
      applyImport(r);
      setLibUpdates((l) => l.filter((x) => x.id !== snap.libraryId));
      notify(`„${snap.name}“ auf v${snap.version} gebracht (${Object.keys(r.components).length} Komponenten, ${Object.keys(r.styles).length} Stile, ${Object.keys(r.variables).length} Variablen). ⌘Z macht es rückgängig.`, "success");
      reportConflicts(r.conflicts);
    },
    /** gezielt übernehmen (Review mit Häkchen): ausgelassene Einträge bleiben auf ihrer Version – ein Rückgängig-Schritt */
    updateSelected(snap: LibrarySnapshot, skip: LibraryRefreshSkip, count: number) {
      if (!session) return;
      const { [snap.libraryId]: _own, ...pinned } = libPins.current;
      applyImport(refreshFromLibrary(session.mirror.doc, snap, { pinned, skip }));
      setLibRev((r) => r + 1);
      notify(`${count} ${count === 1 ? "Eintrag" : "Einträge"} aus „${snap.name}“ auf v${snap.version} gebracht; die übrigen bleiben. ⌘Z macht es rückgängig.`, "success");
    },
    link(snap: LibrarySnapshot) {
      if (!session) return;
      const r = linkFigmaLibrary(session.mirror.doc, snap);
      applyImport(r);
      const { components, styles, variables, references } = r.stats;
      notify(`Mit „${snap.name}“ verknüpft: ${components} Komponenten, ${styles} Stile, ${variables} Variablen (${references} Ebenen angepasst). ⌘Z macht es rückgängig.`, "success");
    },
    swap(fromId: string, snap: LibrarySnapshot) {
      if (!session) return;
      const r = swapLibrary(session.mirror.doc, fromId, snap);
      applyImport(r);
      const { components, styles, variables, references } = r.stats;
      notify(`Getauscht gegen „${snap.name}“: ${components} Komponenten, ${styles} Stile, ${variables} Variablen (${references} Ebenen angepasst). ⌘Z macht es rückgängig.`, "success");
    },
  }), [session, pageId, applyImport, selectMany, placeAsset]); // eslint-disable-line react-hooks/exhaustive-deps

  // Beim Öffnen (auch für Lesende) und beim Bearbeiten: neuere Versionen verwendeter Bibliotheken melden;
  // „Später“ stellt eine Version je Nutzer und Datei zurück (Hinweis erst bei einer noch neueren wieder)
  const libDoc = session?.mirror.doc ?? loaded?.doc;
  reviewNodes.current = async (lib: string) => {
    if (!partialView || !libraryIdx) return;
    await paged.ensureNodes(libraryIdx.libraries.find((l) => l.id === lib)?.localIds ?? []);
  };
  useEffect(() => {
    if (!libDoc) { setLibUpdates([]); return; }
    // seitenweise: Nutzung aller Seiten vom Server (sobald da; ohne Server nur die geladenen Seiten)
    if (partialView && libraryIdx === undefined) return;
    const usage: Map<string, { version: number }> = partialView && libraryIdx ? new Map(libraryIdx.libraries.map((l) => [l.id, l])) : libraryUsage(libDoc);
    if (!usage.size) { setLibUpdates([]); return; }
    api.libraries(fileId).then((list) => {
      libPins.current = Object.fromEntries(list.filter((l) => l.enabled && l.pinned).map((l) => [l.fileId, l.pinned!]));
      // festgehaltene Bibliotheken melden keine Updates
      // festgehaltene Bibliotheken melden die neuere Version auch (ohne Übernahme per Klick – der Stand ist bewusst fest)
      setLibUpdates(list.filter((l) => l.enabled && (usage.get(l.fileId)?.version ?? Infinity) < l.version && (!l.pinned || l.pinned < l.version) && showUpdateHint(l.version, laterVersion(user?.id, fileId, l.fileId)))
        .map((l) => ({ id: l.fileId, name: l.name, version: l.version, ...(l.pinned ? { pinned: l.pinned } : {}) })));
    }).catch(() => {});
  }, [session, libRev, fileId, !!libDoc, partialView, libraryIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text in Instanzen neu setzen: Override für den Inhalt, Glyphen und Größe als abgeleitete Werte der Instanz
  const relayoutInstanceText = useCallback(async (address: string, characters: string | undefined) => {
    const sp = splitAddress(address);
    if (!session || !fonts || !sp) return;
    const r0 = findByAddress(session.mirror.doc, address);
    const style = r0?.node.text?.style;
    if (!r0 || !style) return;
    try { await fonts.ensure(style.fontFamily, style.fontStyle ?? "Regular", style.fontWeight); }
    catch (e) { notify((e as Error).message, "error"); return; }
    const doc = session.mirror.doc;
    const inst = doc.nodes[sp.instanceId];
    const r = findByAddress(doc, address);
    if (!inst?.component || !r?.node.text) return;
    const t = textFields(fonts.lib, r.node, characters !== undefined ? { characters } : {}, doc.paths);
    const derived = setOverride(inst.derived?.instance, sp.path, { derived: { ...(overridesAt(inst.derived?.instance, sp.path).derived ?? {}), text: t.fields.derived!.text! }, size: t.fields.size! });
    session.ydoc.transact(() => {
      addPaths(session.ydoc, t.paths, LOCAL);
      setNodeFields(session.ydoc, inst.id, {
        ...(characters !== undefined ? { component: { ...inst.component!, overrides: setOverride(inst.component!.overrides, sp.path, { text: t.fields.text! }) } } : {}),
        derived: { ...inst.derived, instance: derived },
      }, LOCAL);
    }, LOCAL);
  }, [session, fonts]);
  const relayoutTextRef = useRef(relayoutInstanceText);
  relayoutTextRef.current = relayoutInstanceText;

  // Änderungen an Ebenen in Instanzen werden zu Overrides der äußersten Instanz
  const onInstanceEdit = useCallback((address: string, patch: Partial<Node>) => {
    const sp = splitAddress(address);
    if (!session || !sp) return;
    const inst = session.mirror.doc.nodes[sp.instanceId];
    if (!inst?.component) return;
    const resolved = sceneRef.current?.byAddress.get(address)?.node;
    const existing = overridesAt(inst.component.overrides, sp.path);
    const { text, ...props } = resolved ? instancePatch(resolved, patch, existing) : overridablePatch(patch);
    // von Hand geänderte Werte lösen die Bindung der Instanz an die Variable
    if (resolved && (existing.bindings || existing.visibleVariable)) {
      const probe = { ...resolved, bindings: existing.bindings, visibleVariable: existing.visibleVariable } as Node;
      const d = detachEditedBindings(probe, patch);
      if ("bindings" in d && d.bindings !== existing.bindings) (props as Record<string, unknown>)["bindings"] = d.bindings;
      if ("visibleVariable" in d && d.visibleVariable !== existing.visibleVariable) (props as Record<string, unknown>)["visibleVariable"] = d.visibleVariable;
    }
    if (Object.keys(props).length) {
      setNodeFields(session.ydoc, inst.id, { component: { ...inst.component, overrides: setOverride(inst.component.overrides, sp.path, props) } }, LOCAL);
      // Größe, Abstände oder Kontur ändern das Layout der Instanz
      if (props.size || props.autoLayout || props.layoutChild || props.strokeProps) queueMicrotask(() => reflowNow.current?.());
    }
    // neuer Inhalt oder geänderter Textstil: Glyphen und Größe neu setzen (nach dem Schreiben des Overrides)
    if (text) void relayoutInstanceText(address, text.characters);
    else if (props.textStyle || props.textProps) void relayoutInstanceText(address, undefined);
  }, [session, relayoutInstanceText]);

  /**
   * Zahl an einer Ebene in einer Instanz binden bzw. lösen (Inspektor): Override mit dem Wert der Variable und der
   * eigenen Bindung; Texte werden neu gesetzt, Größen und Abstände fließen neu. Den Rückgängig-Schritt setzt der Aufrufer.
   */
  const bindInstanceNumber = useCallback(async (address: string, field: NumberField, variableId: string | undefined) => {
    const sp = splitAddress(address);
    if (!session || !sp) return;
    const doc = session.mirror.doc;
    const inst = doc.nodes[sp.instanceId];
    const resolved = sceneRef.current?.byAddress.get(address)?.node;
    if (!inst?.component || !resolved) return;
    const props = bindOverrideNumber(doc, resolved, overridesAt(inst.component.overrides, sp.path), field, variableId);
    setNodeFields(session.ydoc, inst.id, { component: { ...inst.component, overrides: setOverride(inst.component.overrides, sp.path, props) } }, LOCAL);
    if (props.size || props.autoLayout || props.strokeProps) queueMicrotask(() => reflowNow.current?.());
    if (props.textStyle || props.textProps) await relayoutInstanceText(address, undefined);
  }, [session, relayoutInstanceText]);

  /** Binden bzw. Lösen als eigener Rückgängig-Schritt (bei einem Neusatz bis zu dessen Ende) */
  const undoStep = useCallback<UndoStepFn>((fn) => {
    session?.undo.stopCapturing();
    const r = fn();
    if (r instanceof Promise) void r.finally(() => session?.undo.stopCapturing());
    else session?.undo.stopCapturing();
  }, [session]);

  /** Textänderung an einer Ebene in einer Instanz (Inspektor): Stil, Größenverhalten und Absatzfelder als Overrides */
  const instanceText = useCallback((address: string, node: Node, c: TextChange) => {
    if (!node.text) return;
    const text = { ...node.text, ...(c.characters !== undefined ? { characters: c.characters } : {}), style: { ...node.text.style, ...c.style }, ...(c.autoResize ? { autoResize: c.autoResize } : {}), ...c.block };
    // während der Bearbeitung auf der Fläche gehört die Änderung zu deren Rückgängig-Schritt
    if (!textStep.current) session?.undo.stopCapturing();
    onInstanceEdit(address, { text });
  }, [session, onInstanceEdit]);

  const onInstanceEditRef = useRef(onInstanceEdit);
  onInstanceEditRef.current = onInstanceEdit;

  // Overrides zurücksetzen (ganze Instanz oder eine Ebene darin samt Unterebenen); gesetzte Texte neu setzen
  const resetOverrides = useCallback((address: string) => {
    if (!session) return;
    const sp = splitAddress(address) ?? { instanceId: address, path: undefined };
    const inst = session.mirror.doc.nodes[sp.instanceId];
    if (!inst?.component) return;
    const before = inst.component.overrides;
    const after = clearOverrides(before, sp.path);
    const texts = before.filter((o) => (o.props.text || o.props.textStyle || o.props.textProps) && !after.includes(o)).map((o) => `${inst.id};${o.path.join("/")}`);
    // ganze Instanz: auch die eigenen Wurzelfelder (Füllung, Radius …) wieder von der Hauptkomponente
    const root = sp.path ? {} : resetRootOverrideGroups(session.mirror.doc, inst, rootOverrideGroups(session.mirror.doc, inst).map((g) => g.id));
    session.undo.stopCapturing();
    setNodeFields(session.ydoc, inst.id, { ...root, component: { ...inst.component, overrides: after } }, LOCAL);
    for (const a of texts) void relayoutInstanceText(a, undefined);
  }, [session, relayoutInstanceText]);

  // Overrides einzelner Eigenschaften an einer Ebene in einer Instanz zurücksetzen (Füllung, Kontur, Effekte …)
  const resetOverrideGroups = useCallback((address: string, groups: OverrideGroupId[]) => {
    const sp = splitAddress(address);
    const inst = session ? session.mirror.doc.nodes[sp?.instanceId ?? address] : undefined;
    if (!session || !inst?.component) return;
    if (!sp) {
      // Instanz-Wurzel: Felder wieder von der Hauptkomponente übernehmen
      const patch = resetRootOverrideGroups(session.mirror.doc, inst, groups);
      if (!Object.keys(patch).length) return;
      session.undo.stopCapturing();
      setNodeFields(session.ydoc, inst.id, patch, LOCAL);
      session.undo.stopCapturing();
      if (groups.includes("layout") || groups.includes("stroke")) queueMicrotask(() => reflowNow.current?.());
      return;
    }
    let after = inst.component.overrides;
    for (const g of groups) after = resetOverrideGroup(after, sp.path, g);
    session.undo.stopCapturing();
    setNodeFields(session.ydoc, inst.id, { component: { ...inst.component, overrides: after } }, LOCAL);
    session.undo.stopCapturing();
    if (groups.includes("text") || groups.includes("textStyle")) void relayoutInstanceText(address, undefined);
    if (groups.includes("layout") || groups.includes("stroke")) queueMicrotask(() => reflowNow.current?.());
  }, [session, relayoutInstanceText]);

  const onEdit = useCallback((id: string, patch: Partial<Node>) => {
    if (!session) return;
    if (id.includes(";")) { onInstanceEdit(id, patch); return; }
    const n = session.mirror.doc.nodes[id];
    if (!n) return;
    if (n.vector && patch.size) { applyVectorSize(n, patch.transform ?? n.transform, patch.size); return; }
    const base = session.mirror.doc;
    const sized = patch.size && !patch.autoLayout && !patch.layoutChild ? fixedAfterResize(n, patch.size, n.parentId ? base.nodes[n.parentId] : undefined) : {};
    // Instanz: Ebenen der Komponente folgen der neuen Größe
    const ri = patch.size && n.type === "instance" ? resizeInstance(base, id, patch.size) : undefined;
    session.ydoc.transact(() => {
      if (ri) addPaths(session.ydoc, ri.paths, LOCAL);
      setNodeFields(session.ydoc, id, { ...editFields(n, detachEditedBindings(n, detachEditedStyles(n, patch))), ...sized, ...ri?.patch }, LOCAL);
    }, LOCAL);
    for (const t of ri?.texts ?? []) void relayoutTextRef.current?.(t, undefined);
    if (patch.visible !== undefined && n.propRefs?.visible) syncPropDefault(base, n, n.propRefs.visible, patch.visible);
    if (patch.size && n.type !== "text") applyConstraints(base, id, n.size, patch.size);
  }, [session, applyVectorSize, applyConstraints]);
  /** Gerätefassung eines Bildschirms: Kopie rechts neben den Fassungen, auf das Gerät gebracht (Constraints), Inhalte verknüpft */
  const createVersion = useCallback((id: string, profile: string) => {
    if (!session) return;
    const cur = session.mirror.doc;
    const n = cur.nodes[id];
    const p = deviceProfile(profile);
    if (!n || !p) return;
    const group = n.versionGroup ?? `vg:${newId()}`;
    // rechts von allem, was auf der Seite in dieser Höhe liegt (die neue Fassung kann höher sein als das Original)
    const size = deviceSize({ profile: p.id });
    const top = n.transform[5], bottom = top + Math.max(n.size.y, size?.y ?? 0);
    const band = Object.values(cur.nodes).filter((v) => v.parentId === n.parentId && v.transform[5] < bottom && v.transform[5] + v.size.y > top);
    const right = Math.max(...band.map((v) => v.transform[4] + v.size.x), n.transform[4] + n.size.x);
    const { nodes, roots } = duplicate(cur, [id], buildChildIndex(cur), { x: right + 100 - n.transform[4], y: 0 });
    const root = nodes.find((x) => x.id === roots[0])!;
    const base = n.name.replace(/\s*·\s*[^·]+$/, "");
    root.name = `${base} · ${p.name}`;
    root.versionGroup = group;
    const device = { ...(n.device ?? {}), profile: p.id };
    if (!canRotate(p)) delete device.landscape;
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      insertNodes(session.ydoc, nodes, LOCAL);
      if (!n.versionGroup) setNodeFields(session.ydoc, id, { versionGroup: group }, LOCAL);
    }, LOCAL);
    // ohne stopCapturing danach: Auto Layout und Textsatz der Kopie gehören zum selben Rückgängig-Schritt
    onEdit(root.id, { device, size: deviceSize(device) });
    select(root.id);
    zoomTo(root.id);
    notify(`Fassung „${root.name}“ angelegt – Texte und Bilder bleiben mit „${n.name}“ verknüpft.`, "success");
  }, [session, onEdit, select, zoomTo]);
  /** Korrekturvorschläge des Linters in einem Schritt umsetzen (Textstile mit Neusatz einzeln) */
  const lintFix = useCallback((items: { address: string; fix: LintFix }[]) => {
    if (!session) return;
    const cur = session.mirror.doc;
    const work: MoqliDocument = { ...cur, nodes: { ...cur.nodes } };
    const updates: Record<string, Partial<Node>> = {}, remove: string[] = [], insert: Node[] = [];
    const texts: { address: string; styleId: string }[] = [];
    // gebundene Werte abgleichen: wie nach einer Variablenänderung, aber für alle Bindungen dieser Ebenen (mit Textsatz)
    const sync = new Set<string>();
    let done = 0;
    for (const { address, fix } of items) {
      if (address.includes(";") || !work.nodes[address]) continue;
      if (fix.kind === "apply-style" && fix.styleKind === "text") { texts.push({ address, styleId: fix.styleId }); continue; }
      if (fix.kind === "sync-bindings") { sync.add(address); done++; continue; }
      const p = lintFixPatch(work, address, fix, newId);
      if (!p) continue;
      for (const [id, patch] of Object.entries(p.update)) { updates[id] = { ...updates[id], ...patch }; work.nodes[id] = { ...work.nodes[id]!, ...patch }; }
      for (const id of p.remove) { remove.push(id); delete work.nodes[id]; }
      for (const n of p.insert) { insert.push(n); work.nodes[n.id] = n; }
      done++;
    }
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      for (const [id, patch] of Object.entries(updates)) { const n = cur.nodes[id]; if (n && !remove.includes(id)) setNodeFields(session.ydoc, id, editFields(n, patch), LOCAL); }
      if (remove.length) deleteNodes(session.ydoc, cur, remove, LOCAL);
      if (insert.length) insertNodes(session.ydoc, insert, LOCAL);
    }, LOCAL);
    for (const t of texts) { styleAction(t.address, "text", { apply: t.styleId }); done++; }
    const finish = () => {
      session.undo.stopCapturing();
      if (insert.length === 1 && items.length === 1) selectMany([insert[0]!.id]);
      notify(done === 1 ? "Korrektur übernommen." : `${done} Korrekturen übernommen. ⌘Z macht sie rückgängig.`, "success");
    };
    if (sync.size) void syncBoundNowRef.current({ nodes: sync }).then(finish, (e: Error) => notify(`Gebundene Werte ließen sich nicht abgleichen: ${e.message}`, "error"));
    else finish();
  }, [session, styleAction, selectMany]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Code-Ebenen (Welle 10.4): Chat-Verlauf an der Ebene – eigener Ursprung, damit er nicht im Rückgängig landet */
  const onCodeChat = useCallback((id: string, msgs: NonNullable<Node["codeChat"]>) => {
    if (session?.mirror.doc.nodes[id]) setNodeFields(session.ydoc, id, { codeChat: msgs.length ? msgs : undefined }, "code-chat");
  }, [session]);
  /** „Designs extrahieren“: bearbeitbare Ebenen rechts neben der Code-Ebene, ein Rückgängig-Schritt */
  const onCodeExtract = useCallback(async (address: string) => {
    const bounds = scene?.byAddress.get(address)?.bounds;
    if (!session || !fonts || !bounds) return;
    try {
      const r = await extractCodeDesign({ session, fonts, address, bounds });
      pendingReveal.current = r.rootId;
      select(r.rootId);
      notify(`Design extrahiert: ${r.count} Ebene${r.count === 1 ? "" : "n"}${r.truncated ? " (gekürzt)" : ""}. ⌘Z macht es rückgängig.`, "success");
    } catch (e) { notify(`Designs extrahieren: ${(e as Error).message}`, "error"); }
  }, [session, fonts, scene, select]);

  /** Inspektor: Füllung bei markiertem Text gilt nur für die Auswahl */
  const onEditInspector = useCallback((id: string, patch: Partial<Node>) => {
    const range = textRange(id);
    if (range && patch.fills && Object.keys(patch).length === 1) { void applyText(id, { fills: patch.fills, range }); return; }
    // Mehrfachauswahl: die Änderung gilt für alle gewählten Ebenen (wie in Figma), in einem Rückgängig-Schritt
    const others = session && !id.includes(";") && selection.includes(id) ? selection.filter((a) => a !== id && !a.includes(";")) : [];
    const before = session?.mirror.doc.nodes[id];
    if (!others.length || !before || !session) { onEdit(id, patch); return; }
    session.undo.stopCapturing();
    onEdit(id, patch);
    for (const a of others) {
      const o = session.mirror.doc.nodes[a];
      const p = o && multiEditPatch(before, patch, o);
      if (p) onEdit(a, p);
    }
    session.undo.stopCapturing();
  }, [onEdit, applyText, textEdit, textSel, session, selection]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mehrfachauswahl: welche Werte sich unterscheiden, und Setzen je Ebene (gemischte Werte, „Für alle übernehmen“)
  const multiNodes = useMemo(() => {
    const d = live?.doc;
    if (!d || selection.length < 2) return [];
    return selection.filter((a) => !a.includes(";")).map((a) => d.nodes[a]).filter((n): n is Node => !!n);
  }, [live?.doc, selection]);
  const mixed = useMemo(() => (multiNodes.length > 1 ? mixedKeys(multiNodes) : undefined), [multiNodes]);
  const applyAll = useCallback((fn: (m: Node) => Partial<Node>) => {
    if (!session) return;
    session.undo.stopCapturing();
    for (const a of selection.filter((x) => !x.includes(";"))) { const m = session.mirror.doc.nodes[a]; if (m) onEdit(a, fn(m)); }
    session.undo.stopCapturing();
  }, [session, selection, onEdit]);

  // Ziehen am Feldnamen im Inspektor: alle Zwischenwerte (auch je Ebene) ergeben einen Rückgängig-Schritt
  const beginScrubStep = useCallback(() => {
    if (!session) return () => {};
    const step = beginEditStep(session.undo, { hold: true });
    return () => step.end();
  }, [session]);

  // Farben der Auswahl ersetzen: alle Fundstellen in einem Undo-Schritt (Instanzen als Overrides). Nicht in einer
  // gemeinsamen Transaktion: Overrides derselben Instanz bauen aufeinander auf und lesen den jeweils neuen Stand.
  const recolor = useCallback((changes: { address: string; patch: Partial<Node> }[]) => {
    if (!session || !changes.length) return;
    session.undo.stopCapturing();
    for (const c of changes) onEdit(c.address, c.patch);
    session.undo.stopCapturing();
  }, [session, onEdit]);

  // Intelligente Auswahl: Ebenen, die frei liegen (nicht im Auto-Layout-Fluss, nicht gesperrt, keine Instanz-Inhalte)
  const freeItems = useCallback(() => {
    if (!session || !scene) return [];
    const cur = session.mirror.doc;
    return selection.filter((a) => !a.includes(";")).flatMap((id) => {
      const n = cur.nodes[id], h = scene.byAddress.get(id);
      if (!n || !h || n.locked) return [];
      const p = n.parentId ? cur.nodes[n.parentId] : undefined;
      return inFlow(n, p) ? [] : [{ n, h }];
    });
  }, [session, scene, selection]);
  // Abstandsgriffe, wenn mindestens zwei freie Ebenen aufgeräumt liegen (alle mit demselben Elternknoten)
  const spacingEditProp = useMemo(() => {
    if (!editing || tool !== "select" || selection.length < 2 || textEdit || vecEdit) return undefined;
    const items = freeItems();
    if (items.length !== selection.length || new Set(items.map((i) => i.n.parentId)).size !== 1) return undefined;
    return smartSpacing(items.map((i) => i.h.bounds));
  }, [editing, tool, selection, textEdit, vecEdit, freeItems]);
  const spacingStart = useRef<{ items: { id: string; transform: Matrix; world: Matrix; box: { x: number; y: number; w: number; h: number } }[]; gap: { x: number; y: number } } | undefined>(undefined);
  const onSpacing = useCallback((axis: "x" | "y", gap: number, phase: "start" | "move" | "end") => {
    if (!session) return;
    if (phase === "start") {
      spacingStart.current = { items: freeItems().map((i) => ({ id: i.n.id, transform: i.n.transform, world: i.h.world, box: i.h.bounds })), gap: spacingEditProp?.gap ?? { x: 0, y: 0 } };
      session.undo.stopCapturing();
      return;
    }
    const st = spacingStart.current;
    if (!st) return;
    if (phase === "end") { spacingStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); return; }
    // immer vom Ausgangsstand aus rechnen, damit Rundungen sich nicht aufsummieren
    const plan = tidyDeltas(st.items.map((i) => i.box), axis === "x" ? { x: gap, y: st.gap.y } : { x: st.gap.x, y: gap });
    if (!plan) return;
    const changes: Record<string, Partial<Node>> = {};
    st.items.forEach((i, k) => { const d = plan.deltas[k]!; changes[i.id] = { transform: movedTransform(i.transform, i.world, d.dx, d.dy) }; });
    updateNodes(session.ydoc, changes, LOCAL);
  }, [session, freeItems, spacingEditProp]);

  // Umsortieren am Mittelpunkt: die übrigen rücken live nach, die gezogene Ebene folgt dem Zeiger und rastet beim Loslassen ein
  const reorderStart = useRef<{ items: { id: string; transform: Matrix; world: Matrix; box: { x: number; y: number; w: number; h: number } }[]; gap: { x: number; y: number }; box: number } | undefined>(undefined);
  const onReorder = useCallback((from: number, to: number, offset: { x: number; y: number }, phase: "start" | "move" | "end", moved?: boolean) => {
    if (!session) return;
    if (phase === "start") {
      const slot = spacingEditProp?.slots[from];
      if (!spacingEditProp || !slot) return;
      reorderStart.current = { items: freeItems().map((i) => ({ id: i.n.id, transform: i.n.transform, world: i.h.world, box: i.h.bounds })), gap: spacingEditProp.gap, box: slot.box };
      session.undo.stopCapturing();
      return;
    }
    const st = reorderStart.current;
    if (!st) return;
    if (phase === "end" && !moved) {
      // Klick ohne Ziehen: nur diese Ebene wählen (wie ein Klick auf eine Ebene der Mehrfachauswahl)
      reorderStart.current = undefined;
      const id = st.items[st.box]?.id;
      if (id) selectMany([id]);
      return;
    }
    const deltas = reorderDeltas(st.items.map((i) => i.box), st.gap, from, to);
    if (!deltas) return;
    const changes: Record<string, Partial<Node>> = {};
    st.items.forEach((i, k) => {
      const d = phase === "move" && k === st.box ? { dx: offset.x, dy: offset.y } : deltas[k]!;
      changes[i.id] = { transform: movedTransform(i.transform, i.world, d.dx, d.dy) };
    });
    updateNodes(session.ydoc, changes, LOCAL);
    if (phase === "end") { reorderStart.current = undefined; session.undo.stopCapturing(); queueMicrotask(() => reflowNow.current?.()); }
  }, [session, freeItems, spacingEditProp, selectMany]);

  // Auto-Layout-Griffe auf der Fläche (Welle 8.1): gewählter Rahmen mit Auto Layout (kein Grid, keine Instanz)
  const alEditProp = useMemo(() => {
    if (!editing || !live || tool !== "select" || selection.length !== 1 || textEdit || vecEdit) return undefined;
    const id = selection[0]!;
    const n = live.doc.nodes[id], h = scene?.byAddress.get(id);
    if (!n || !h || id.includes(";") || !n.autoLayout || n.grid || n.locked || n.type === "instance") return undefined;
    const kids = flowKids(n, childrenOf(live.doc, id, live.children).map((c) => live.doc.nodes[c.id] ?? c));
    return { id, world: h.world, al: n.autoLayout, handles: autoLayoutHandles(n, kids) };
  }, [editing, live, tool, selection, textEdit, vecEdit, scene]);
  const alStep = useRef<{ id: string; al: AutoLayout; step: EditStep } | undefined>(undefined);
  const onAlEdit = useCallback((patch: Partial<AutoLayout>, phase: "start" | "move" | "end") => {
    if (!session) return;
    if (phase === "start") {
      if (!alEditProp) return;
      alStep.current?.step.end();
      // ein Ziehvorgang = ein Rückgängig-Schritt, auch mit Pausen
      alStep.current = { id: alEditProp.id, al: alEditProp.al, step: beginEditStep(session.undo) };
      return;
    }
    const st = alStep.current;
    if (!st) return;
    if (phase === "move") updateNodes(session.ydoc, { [st.id]: { autoLayout: { ...st.al, ...patch } } }, LOCAL);
    if (phase === "end") { alStep.current = undefined; reflowNow.current?.(); st.step.end(); }
  }, [session, alEditProp]);

  // Ausrichten und Verteilen: eine Ebene am Elternrahmen, mehrere an der gemeinsamen Box (Ebenen im Auto-Layout-Fluss bleiben)
  const arrange = useCallback((op: ArrangeOp) => {
    if (!session || !live || !scene) return;
    const items = freeItems();
    if (!items.length) return;
    const boxes = items.map((i) => i.h.bounds);
    let deltas;
    if (op === "tidy") {
      // Aufräumen: Reihe, Spalte oder Raster mit gleichen Abständen
      const plan = tidyDeltas(boxes);
      if (!plan) { notify("Zum Aufräumen mindestens zwei Ebenen auswählen.", "info"); return; }
      deltas = plan.deltas;
      const what = plan.kind === "row" ? "Reihe" : plan.kind === "column" ? "Spalte" : `Raster ${plan.rows} × ${plan.cols}`;
      const gap = plan.kind === "row" ? `${plan.gap.x}` : plan.kind === "column" ? `${plan.gap.y}` : `${plan.gap.x} / ${plan.gap.y}`;
      notify(`Aufgeräumt als ${what}, Abstand ${gap} px.`, "success");
    } else if (op === "horizontal" || op === "vertical") deltas = distributeDeltas(boxes, op);
    else if (items.length === 1) {
      const ph = items[0]!.n.parentId ? scene.byAddress.get(items[0]!.n.parentId) : undefined;
      if (!ph) return;
      deltas = alignDeltas(boxes, op, ph.bounds);
    } else deltas = alignDeltas(boxes, op);
    const changes: Record<string, Partial<Node>> = {};
    items.forEach((i, k) => {
      const d = deltas[k]!;
      if (Math.abs(d.dx) > 1e-3 || Math.abs(d.dy) > 1e-3) changes[i.n.id] = { transform: movedTransform(i.n.transform, i.h.world, d.dx, d.dy) };
    });
    if (!Object.keys(changes).length) return;
    session.undo.stopCapturing();
    updateNodes(session.ydoc, changes, LOCAL);
    session.undo.stopCapturing();
    queueMicrotask(() => reflowNow.current?.());
  }, [session, live, scene, freeItems]);

  // Formoperationen: boolesch verknüpfen, verflachen, Kontur umwandeln (ein Undo-Schritt)
  const shapeAction = useCallback((op: ShapeAction) => {
    if (!session || !live || !view) return;
    const cur = session.mirror.doc;
    const ids = selection.filter((a) => !a.includes(";") && cur.nodes[a] && !cur.nodes[a]!.locked);
    if (!ids.length) return;
    let edit: ShapeEdit;
    if (op === "mask") {
      const r = toggleMask(cur, ids, live.children);
      if (typeof r === "string") { notify(r, "info"); return; }
      edit = { created: r.created, updated: r.updated, deleted: [], paths: {}, select: r.select };
      notify(`${r.message} ⌘Z macht es rückgängig.`, "success");
    } else if (op === "flatten" || op === "outline") {
      const ctx = { ...view.ctx, doc: cur, children: live.children };
      edit = op === "flatten" ? flatten(ctx, ids) : outlineStrokes(ctx, ids);
      if (!edit.select.length) { notify(op === "flatten" ? "Nichts zu verflachen." : "Keine sichtbare Kontur in der Auswahl.", "info"); return; }
    } else {
      const r = makeBoolean(cur, ids, op, live.children);
      if (typeof r === "string") { notify(r, "info"); return; }
      fitBoolean({ ...view.ctx, doc: cur, children: live.children }, r);
      edit = { created: [r.node], updated: r.updates, deleted: [], paths: {}, select: [r.node.id] };
    }
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      if (Object.keys(edit.paths).length) addPaths(session.ydoc, edit.paths, LOCAL);
      if (edit.created.length) insertNodes(session.ydoc, edit.created, LOCAL);
      if (Object.keys(edit.updated).length) updateNodes(session.ydoc, edit.updated, LOCAL);
      if (edit.deleted.length) deleteNodes(session.ydoc, cur, edit.deleted, LOCAL);
    }, LOCAL);
    session.undo.stopCapturing();
    selectMany(edit.select);
  }, [session, live, view, selection, selectMany]);

  // ---------- Komponenten: anlegen, Varianten, Instanz erstellen, ablösen, tauschen ----------
  const pendingFocus = useRef<string>(undefined);
  /** zuletzt gewählte Variante je Komponentenset (Vorlage für den „+“-Griff) */
  const lastVariant = useRef(new Map<string, string>());
  /** Neu angelegte Ebene: ins Bild holen, sobald die Szene sie kennt (nur verschieben, Zoom bleibt) */
  const pendingReveal = useRef<string>(undefined);
  const componentAction = useCallback((a: ComponentAction | { kind: "create" } | { kind: "create-multiple" }) => {
    if (!session || !live) return;
    const cur = session.mirror.doc;
    const ids = selection.filter((x) => !x.includes(";") && cur.nodes[x] && !cur.nodes[x]!.locked);
    const write = (edit: ComponentEdit, message?: string) => {
      session.undo.stopCapturing();
      session.ydoc.transact(() => {
        if (edit.created.length) insertNodes(session.ydoc, edit.created, LOCAL);
        if (Object.keys(edit.updated).length) updateNodes(session.ydoc, edit.updated, LOCAL);
        if (edit.deleted.length) deleteNodes(session.ydoc, cur, edit.deleted, LOCAL);
      }, LOCAL);
      session.undo.stopCapturing();
      selectMany(edit.select);
      if (message) notify(`${message} ⌘Z macht es rückgängig.`, "success");
    };
    const fail = (r: unknown): r is string => { if (typeof r === "string") { notify(r, "info"); return true; } return false; };
    switch (a.kind) {
      case "create": { const r = createComponent(cur, ids, live.children, newId); if (!fail(r)) write(r, "Komponente erstellt."); return; }
      case "create-multiple": {
        const r = createMultipleComponents(cur, ids, live.children, newId);
        if (!fail(r)) write(r, `${r.select.length} Komponente${r.select.length === 1 ? "" : "n"} erstellt${r.skipped ? ` (${r.skipped} Ebene${r.skipped === 1 ? "" : "n"} übersprungen)` : ""}.`);
        return;
      }
      case "variants": { const r = combineAsVariants(cur, ids, live.children, newId); if (!fail(r)) write(r, "Als Varianten kombiniert."); return; }
      case "variant-menu": {
        if (!selected) return;
        const r = addVariantFromMenu(cur, selected, live.children, newId);
        if (!fail(r)) write(r, r.created.length ? "Komponentenset angelegt." : "Varianteneigenschaft hinzugefügt.");
        return;
      }
      case "instance": { if (!selected) return; const r = createInstance(cur, selected, live.children, newId); if (!fail(r)) { write(r); pendingReveal.current = r.select[0]; } return; }
      case "detach": {
        const targets = (ids.length ? ids : selected ? [selected] : []).filter((id) => cur.nodes[id]?.type === "instance");
        if (!targets.length) { notify("Bitte eine Instanz auswählen.", "info"); return; }
        const all: ComponentEdit = { created: [], updated: {}, deleted: [], select: [] };
        for (const id of targets) {
          const r = detachInstance(cur, id, live.children, newId);
          if (fail(r)) return;
          all.created.push(...r.created); Object.assign(all.updated, r.updated); all.select.push(...r.select);
        }
        write(all, targets.length > 1 ? `${targets.length} Instanzen abgelöst.` : "Instanz abgelöst.");
        return;
      }
      case "push": {
        if (!selected) return;
        const r = pushOverridesToMain(cur, selected, live.children);
        if (fail(r)) return;
        // eigener Rückgängig-Schritt: nicht mit einer eben noch laufenden Änderung der Instanz zusammenfassen
        session?.undo.stopCapturing();
        session?.pinFields([selected]);
        write({ created: [], updated: r.updated, deleted: [], select: [selected] },
          `${r.pushed} Änderung${r.pushed === 1 ? "" : "en"} in die Hauptkomponente übertragen${r.kept ? ` (${r.kept} in verschachtelten Instanzen bleiben an der Instanz)` : ""}.`);
        return;
      }
      case "docs": {
        if (!selected) return;
        session.undo.stopCapturing();
        setNodeFields(session.ydoc, selected, { docs: a.docs }, LOCAL);
        session.undo.stopCapturing();
        return;
      }
      case "deprecate": {
        session.undo.stopCapturing();
        setNodeFields(session.ydoc, a.holderId, { deprecated: a.deprecated }, LOCAL);
        session.undo.stopCapturing();
        return;
      }
      case "variant-prop":
      case "variant-prop-add": {
        if (!selected) return;
        const r = a.kind === "variant-prop" ? renameVariantProp(cur, selected, a.prop, { name: a.name, value: a.value }, live.children) : addVariantProp(cur, selected, a.name, a.value, live.children);
        if (fail(r)) return;
        if (!Object.keys(r).length) return;
        write({ created: [], updated: r, deleted: [], select: [selected] });
        return;
      }
      case "variant-add": {
        const set = selected && cur.nodes[selected]?.type === "component-set" ? cur.nodes[selected]! : selected ? cur.nodes[cur.nodes[selected]?.parentId ?? ""] : undefined;
        if (set?.type !== "component-set") return;
        const kids = childrenOf(cur, set.id, live.children).filter((k) => k.type === "component");
        // Kopie der gewählten bzw. der zuletzt gewählten Variante dieses Sets (wie Figmas „+“ am Set)
        const last = lastVariant.current.get(set.id);
        const base = cur.nodes[selected!]?.type === "component" && cur.nodes[selected!]!.parentId === set.id ? cur.nodes[selected!]!
          : last && cur.nodes[last]?.parentId === set.id ? cur.nodes[last]! : kids[kids.length - 1];
        if (!base) return;
        const name = nextVariantName(cur, base.id, live.children);
        if (!name) { notify("Für die neue Variante fehlt ein freier Name.", "info"); return; }
        const { nodes: copies, roots } = duplicate(cur, [base.id], live.children, set.autoLayout ? { x: 0, y: 0 } : { x: 0, y: base.size.y + 20 });
        const root = copies.find((c) => c.id === roots[0]);
        if (root) root.name = name;
        const next: MoqliDocument = { ...cur, nodes: { ...cur.nodes, ...Object.fromEntries(copies.map((c) => [c.id, c])) } };
        const fit = fitVariantSet(next, set.id, buildChildIndex(next));
        write({ created: copies, updated: fit, deleted: [], select: roots }, `Variante „${name}“ hinzugefügt.`);
        return;
      }
      case "adaptive": {
        if (!selected || cur.nodes[selected]?.type !== "instance") return;
        session.undo.stopCapturing();
        setNodeFields(session.ydoc, selected, { adaptive: a.value }, LOCAL);
        session.undo.stopCapturing();
        return;
      }
      case "expose": {
        if (!selected || cur.nodes[selected]?.type !== "instance") return;
        session.undo.stopCapturing();
        setNodeFields(session.ydoc, selected, { exposed: a.value || undefined }, LOCAL);
        session.undo.stopCapturing();
        return;
      }
      case "swap": {
        const target = a.address ?? selected;
        if (!target) return;
        // Variante aus einer Teil-Übernahme, die noch nicht in der Datei liegt: erst aus der Bibliothek holen
        const pending = pendingVariant(cur, a.componentId);
        if (pending) {
          const { [pending.libraryId]: _own, ...pinned } = libPins.current;
          // große Bibliotheken brauchen einen Moment: dann Bescheid geben
          const slow = window.setTimeout(() => notify("Variante wird aus der Bibliothek geholt …", "info"), 500);
          void api.librarySnapshot(pending.libraryId, libPins.current[pending.libraryId] ?? pending.version).then((snap) => {
            const r = importFromLibrary(session.mirror.doc, snap, { components: [pending.key], variants: { [pending.key]: [pending.variant] } }, { pinned });
            applyImport(r);
            reportConflicts(r.conflicts);
            if (!session.mirror.doc.nodes[a.componentId]) { notify("Die Variante ist in der Bibliothek nicht mehr vorhanden.", "error"); return; }
            componentAction({ ...a, address: target });
          }).catch((e: Error) => notify(e.message, "error")).finally(() => window.clearTimeout(slow));
          return;
        }
        const r = swapInstance(cur, target, a.componentId, live.children);
        if (fail(r)) return;
        // adaptive Instanz: Tausch innerhalb des Sets gilt für die Größenklasse des Bildschirms
        const inst = cur.nodes[r.id];
        if (inst?.adaptive && r.id === target) {
          const screen = screenOf(cur, r.id);
          const same = adaptiveOptions(cur, r.id).some((o) => o.id === a.componentId);
          r.patch = { ...r.patch, adaptive: same && screen ? { ...inst.adaptive, [sizeClassFor(screen.size.x)]: a.componentId } : undefined };
        }
        session.undo.stopCapturing();
        setNodeFields(session.ydoc, r.id, r.patch, LOCAL);
        session.undo.stopCapturing();
        return;
      }
      case "prop-value": {
        const target = a.address ?? selected;
        if (!target) return;
        const r = setInstanceProp(cur, target, a.def.id, a.value);
        if (!r) return;
        session.undo.stopCapturing();
        setNodeFields(session.ydoc, r.id, r.patch, LOCAL);
        // gebundene Texte neu setzen (Größe und Glyphen gehören zur Instanz)
        if (a.def.type === "text") for (const t of boundTextAddresses(session.mirror.doc, target, a.def.id, live.children)) void relayoutInstanceText(t, undefined);
        return;
      }
      case "prop-defs": {
        session.undo.stopCapturing();
        session.ydoc.transact(() => {
          setNodeFields(session.ydoc, a.holderId, { componentProps: a.defs.length ? a.defs : undefined }, LOCAL);
          // Standard von Boolean/Text gilt auch für die gebundenen Ebenen der Hauptkomponente
          const d = a.changed;
          if (d && d.type === "boolean") for (const n of Object.values(cur.nodes)) if (n.propRefs?.visible === d.id && propHolder(cur, n.id)?.holder.id === a.holderId) setNodeFields(session.ydoc, n.id, { visible: d.default as boolean }, LOCAL);
          if (a.bind) for (const id of a.bind.nodeIds) setNodeFields(session.ydoc, id, { propRefs: { ...(cur.nodes[id]?.propRefs ?? {}), [a.bind.field]: a.bind.propId } }, LOCAL);
        }, LOCAL);
        if (a.bind) notify(`Eigenschaft an „${cur.nodes[a.bind.nodeIds[0]!]?.name ?? "Text"}“ gebunden${a.bind.nodeIds.length > 1 ? ` (in allen ${a.bind.nodeIds.length} Varianten)` : ""}.`, "success");
        const d = a.changed;
        if (d && d.type === "text") {
          for (const n of Object.values(cur.nodes)) if (n.text && n.propRefs?.characters === d.id && propHolder(cur, n.id)?.holder.id === a.holderId) void applyText(n.id, { characters: String(d.default) });
          // Instanzen ohne eigenen Wert zeigen den neuen Standard: gebundene Texte dort neu setzen
          const comps = new Set([a.holderId, ...(live.children.get(a.holderId) ?? []).filter((c) => c.type === "component").map((c) => c.id)]);
          const doc = session.mirror.doc;
          for (const n of Object.values(doc.nodes)) {
            if (n.type !== "instance" || !n.component || !comps.has(n.component.componentId) || n.component.props?.[d.id] !== undefined) continue;
            for (const t of boundTextAddresses(doc, n.id, d.id, live.children)) void relayoutInstanceText(t, undefined);
          }
        }
        return;
      }
      case "prop-remove": {
        session.undo.stopCapturing();
        updateNodes(session.ydoc, removePropDef(cur, a.holderId, a.propId, live.children), LOCAL);
        return;
      }
      case "slot-clear": case "slot-select": {
        const inst = selected && !selected.includes(";") ? cur.nodes[selected] : undefined;
        if (inst?.type !== "instance") return;
        const content = slotContent(cur, inst.id, a.propId, live.children);
        if (a.kind === "slot-select") { selectMany(content.map((n) => n.id)); return; }
        session.undo.stopCapturing();
        deleteNodes(session.ydoc, cur, content.map((n) => n.id), LOCAL);
        session.undo.stopCapturing();
        return;
      }
      case "prop-bind": {
        const n = selected ? cur.nodes[selected] : undefined;
        const h = n ? propHolder(cur, n.id) : undefined;
        if (!n || !h) return;
        let propId = a.propId;
        session.undo.stopCapturing();
        session.ydoc.transact(() => {
          if (a.create) {
            const def = newPropDef(h.holder, a.create, newId(), n);
            propId = def.id;
            setNodeFields(session.ydoc, h.holder.id, { componentProps: [...(h.holder.componentProps ?? []), def] }, LOCAL);
          }
          const before = n.propRefs?.[a.field];
          const bindAt = (m: Node) => {
            const refs = { ...(m.propRefs ?? {}) };
            if (propId) refs[a.field] = propId; else delete refs[a.field];
            setNodeFields(session.ydoc, m.id, { propRefs: Object.keys(refs).length ? refs : undefined }, LOCAL);
          };
          bindAt(n);
          // im Set gilt die Eigenschaft für alle Varianten: entsprechende Ebenen mitbinden (nur freie bzw. gleich gebundene)
          for (const m of variantCounterparts(cur, n.id, live.children)) { const r = m.propRefs?.[a.field]; if (r === before || (propId && !r)) bindAt(m); }
        }, LOCAL);
        session.undo.stopCapturing();
        if (a.create) notify("Eigenschaft angelegt und gebunden – Name und Standard an der Komponente.", "success");
        return;
      }
      case "swap-library": {
        const target = selected;
        if (!target) return;
        const o = a.option;
        void api.libraries(fileId).then(async (list) => {
          const l = list.find((x) => x.fileId === o.libraryId);
          if (!l) return;
          const snap = await librarySnap(l.fileId, l.pinned ?? l.version);
          swapAt({ kind: "library", snap, key: o.key, name: o.name }, target);
        }).catch((e: Error) => notify(e.message, "error"));
        return;
      }
      case "library-review": {
        const u = libUpdates.find((x) => x.id === a.libraryId);
        if (u) void openLibraryReview({ id: u.id, name: u.name, version: u.version });
        return;
      }
      case "main": {
        // Kopie aus einer Bibliothek: Hauptkomponente liegt in der Bibliotheksdatei
        const lib = componentLibrary(cur, cur.nodes[a.componentId]);
        if (lib) {
          const pre = libraryPrefix(lib.id);
          // im selben Tab (Browser-Zurück geht), mit Rückweg zur Ausgangsebene
          const back = selected ? returnQuery({ fileId, node: selected, earlier: mainReturn ? [...mainReturn.earlier, { fileId: mainReturn.fileId, node: mainReturn.node }] : [] }) : "";
          navigate(`/file/${lib.id}?node=${encodeURIComponent(a.componentId.startsWith(pre) ? a.componentId.slice(pre.length) : a.componentId)}${back}`);
          return;
        }
        const page = pageOf(cur, a.componentId);
        if (!page) return;
        if (selected) setMainReturn({ fileId, node: selected, earlier: mainReturn ? [...mainReturn.earlier, { fileId: mainReturn.fileId, node: mainReturn.node }] : [] });
        if (page === pageId) { zoomTo(a.componentId); return; }
        pendingFocus.current = a.componentId;
        setPageRef.current(page);
        return;
      }
    }
  }, [session, live, selection, selected, selectMany, pageId, zoomTo, relayoutInstanceText, applyText, fileId, mainReturn, libUpdates, openLibraryReview, swapAt, librarySnap]);
  // nach Seitenwechsel zur Hauptkomponente: sobald die Szene sie kennt, wählen und einpassen
  useEffect(() => {
    const id = pendingFocus.current;
    const hit = id ? scene?.byAddress.get(id) : undefined;
    if (!id || !hit) return;
    pendingFocus.current = undefined;
    select(id);
    requestAnimationFrame(() => canvas.current?.fit(hit.bounds));
  }, [scene, select]);
  useEffect(() => {
    const id = pendingReveal.current;
    const hit = id ? scene?.byAddress.get(id) : undefined;
    if (!id || !hit) return;
    pendingReveal.current = undefined;
    const v = canvas.current?.visible();
    const b = hit.bounds;
    if (v && (b.x < v.x || b.y < v.y || b.x + b.w > v.x + v.w || b.y + b.h > v.y + v.h)) canvas.current?.centerOn(b.x + b.w / 2, b.y + b.h / 2);
  }, [scene]);

  // Tastatur im Bearbeitungsmodus: Pfeile verschieben, Entf löscht, ⌘Z/⌘⇧Z
  // ---------- KI im Editor ----------
  useEffect(() => { if (editing) api.aiStatus(fileId).then(setAiStatus).catch(() => {}); else { setAiPreview(undefined); setPalette(false); } }, [editing, fileId]);
  useEffect(() => { if (editing) api.agents(fileId).then(setAgents).catch(() => setAgents([])); }, [editing, fileId]);
  const aiTargets = useMemo(() => selection.filter((a) => !a.includes(";")), [selection]);
  /** eigens für die KI angelegten, leeren Frame wieder entfernen (Fehler, nichts vorgeschlagen, verworfen) */
  const dropScratch = useCallback((id: string | undefined) => {
    if (!id || !session || !fonts || !session.mirror.doc.nodes[id]) return;
    void planLocal(fonts, session.mirror.doc, [{ op: "delete", id }]).then((p) => { writePlan(session, p); select(undefined); }, () => {});
  }, [session, fonts, select]);
  const discardAi = useCallback(() => {
    dropScratch(aiPreview?.scratch);
    const id = aiPreview?.chatId;
    if (id) setChatOutcomes((o) => ({ ...o, [id]: "discarded" }));
    setAiPreview(undefined);
  }, [aiPreview, dropScratch]);
  /** Vorschlag aus dem KI-Chat als Vorschau zeigen */
  const showChatProposal = useCallback(async (m: AiChatMessage) => {
    if (!session || !fonts || !m.ops?.length) return;
    const plan = await planLocal(fonts, session.mirror.doc, m.ops);
    setChatOutcomes((o) => { const { [m.id]: _, ...rest } = o; return rest; });
    setAiPreview({ title: "KI-Chat", summary: m.summary || m.text.slice(0, 160), ops: m.ops, plan: previewPlan(plan), counts: { created: plan.created.length, updated: Object.keys(plan.updated).length, deleted: plan.deleted.length }, chatId: m.id });
  }, [session, fonts]);
  const runPalette = useCallback(async (a: PaletteAction) => {
    if (a.kind === "command") { setPalette(false); commandRef.current[a.id]?.(); return; }
    if (!session || !live || !fonts) return;
    const targets = [...aiTargets];
    if (a.kind === "pattern") { setPalette(false); setShowPatterns(true); return; }
    if (a.kind === "autolayout") {
      const { ops, skipped } = autoLayoutOps(session.mirror.doc, live.children, targets);
      setPalette(false);
      if (!ops.length) { notify("Auto Layout geht nur für Frames und Komponenten.", "info"); return; }
      try {
        writePlan(session, await planLocal(fonts, session.mirror.doc, ops));
        notify(`Auto Layout angewendet${skipped ? ` (${skipped} übersprungen)` : ""} – ⌘Z macht es rückgängig.`, "success");
      } catch (e) { notify((e as Error).message, "error"); }
      return;
    }
    if (aiAbort.current) { notify("Es läuft schon ein KI-Auftrag.", "info"); return; }
    const ctl = new AbortController();
    aiAbort.current = ctl;
    setAiBusy(runLabel(a));
    let scratch: string | undefined;
    try {
      // „Oberfläche bauen“ ohne Auswahl: erst einen leeren Frame neben den Inhalt legen und ihn befüllen lassen
      if (a.task === "generate" && !targets.length && pageId) {
        const plan = await planLocal(fonts, session.mirror.doc, generateFrameOps(live.children, pageId, a.prompt ?? ""));
        writePlan(session, plan);
        scratch = plan.refs["frame"];
        if (scratch) { targets.push(scratch); select(scratch); pendingZoom.current = scratch; }
      }
      if (session.pending) await session.flush();
      // als Strom, damit „Abbrechen“ die Anfrage bis zum Anbieter beendet
      const r = await api.aiStream(fileId, { task: a.task, targets, ...(a.prompt ? { prompt: a.prompt } : {}), ...(a.language ? { language: a.language } : {}) }, { onDelta: () => {}, signal: ctl.signal });
      if (!r.ops.length) { dropScratch(scratch); notify(r.summary || "Die KI hat keine Änderungen vorgeschlagen.", "info"); return; }
      const plan = await planLocal(fonts, session.mirror.doc, r.ops);
      setAiPreview({ title: a.title, summary: r.summary, ops: r.ops, plan: previewPlan(plan), counts: { created: plan.created.length, updated: Object.keys(plan.updated).length, deleted: plan.deleted.length }, ...(scratch ? { scratch } : {}) });
      setPalette(false);
    } catch (e) { dropScratch(scratch); if (ctl.signal.aborted) notify("KI-Auftrag abgebrochen.", "info"); else notify((e as Error).message, "error"); } finally { setAiBusy(undefined); aiAbort.current = undefined; }
  }, [session, live, fonts, aiTargets, fileId, pageId, select, dropScratch]);
  const cancelAi = useCallback(() => aiAbort.current?.abort(), []);
  /** Welle 10.3: Interaktionen der aktuellen Seite von der KI vorschlagen lassen (Durchsicht, dann ein Schritt) */
  const suggestInteractions = useCallback(async () => {
    if (!session || !pageId) return;
    if (!aiStatus.enabled) { notify(aiStatus.disabled ? "KI ist in dieser Organisation abgeschaltet." : "KI ist auf diesem Server nicht eingerichtet.", "info"); return; }
    if (aiAbort.current) { notify("Es läuft schon ein KI-Auftrag.", "info"); return; }
    const ctl = new AbortController();
    aiAbort.current = ctl;
    setMode("prototype");
    setProtoSuggest(undefined);
    setAiBusy("Suche passende Interaktionen …");
    try {
      if (session.pending) await session.flush();
      const r = await api.aiStream(fileId, { task: "interactions", targets: [], pageId }, { onDelta: () => {}, onStatus: (t) => setAiBusy(t), signal: ctl.signal });
      const links = r.links ?? [];
      if (!links.length) { notify(r.summary || "Keine passenden Verbindungen gefunden.", "info"); return; }
      setProtoSuggest({ links, accepted: new Set(links.map((l) => l.from)), summary: r.summary });
    } catch (e) { if (ctl.signal.aborted) notify("KI-Auftrag abgebrochen.", "info"); else notify((e as Error).message, "error"); } finally { setAiBusy(undefined); aiAbort.current = undefined; }
  }, [session, pageId, fileId, aiStatus]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyProtoSuggest = useCallback(() => {
    if (!session || !protoSuggest) return;
    const { patch, applied, skipped } = interactionPatch(session.mirror.doc, protoSuggest.links, protoSuggest.accepted);
    setProtoSuggest(undefined);
    if (!applied) { notify("Nichts übernommen – die Ebenen haben inzwischen schon Verbindungen oder fehlen.", "info"); return; }
    session.undo.stopCapturing();
    session.ydoc.transact(() => updateNodes(session.ydoc, patch, LOCAL), LOCAL);
    session.undo.stopCapturing();
    notify(`${applied === 1 ? "1 Verbindung" : `${applied} Verbindungen`} übernommen${skipped ? ` (${skipped} übersprungen)` : ""} – ⌘Z macht es rückgängig.`, "success");
  }, [session, protoSuggest]);
  /** Muster-Bildschirm vom Server holen und als ein Rückgängig-Schritt einfügen */
  const insertPattern = useCallback(async (pattern: string, platform: string) => {
    if (!session || !fonts || !pageId) return;
    const r = await api.patternOps(fileId, { pattern, platform, pageId });
    const plan = await planLocal(fonts, session.mirror.doc, r.ops);
    writePlan(session, plan);
    const id = plan.refs[r.screen];
    if (id) pendingZoom.current = id;
    notify("Muster eingefügt – ⌘Z macht es rückgängig.", "success");
  }, [session, fonts, pageId, fileId]);
  const applyAi = useCallback(async () => {
    if (!session || !fonts || !aiPreview) return;
    try {
      // gegen den aktuellen Stand neu durchrechnen (andere können inzwischen geändert haben)
      const plan = await planLocal(fonts, session.mirror.doc, aiPreview.ops);
      writePlan(session, plan);
      if (aiPreview.chatId) {
        const id = aiPreview.chatId;
        setChatOutcomes((o) => ({ ...o, [id]: "applied" }));
        // neu angelegte Bildschirme direkt auf der Seite ins Bild holen
        const top = plan.created.find((n) => n.parentId === pageId);
        if (top) { pendingZoom.current = top.id; select(top.id); }
      }
      setAiPreview(undefined);
      notify("KI-Vorschlag angewendet – ⌘Z macht ihn rückgängig.", "success");
    } catch (e) { notify(`Passt nicht mehr zum aktuellen Stand – ${(e as Error).message}`, "error"); }
  }, [session, fonts, aiPreview, pageId, select]);

  useEffect(() => {
    if (!session || !live) return;
    const onKey = (e: KeyboardEvent) => {
      if (typingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (aiPreview) { if (e.key === "Escape") discardAi(); else if (e.key === "Enter") void applyAi(); else return; e.preventDefault(); return; }
      if (e.key === "Escape" && aiAbort.current) { e.preventDefault(); aiAbort.current.abort(); return; }
      if (e.key === "Escape" && protoSuggest) { e.preventDefault(); setProtoSuggest(undefined); return; }
      if (e.key === "Escape" && tool !== "select" && tool !== "comment") { setTool("select"); return; }
      // Pfeiltasten verschieben (⇧ = 10 px); alle übrigen Kürzel laufen über das Befehlsverzeichnis (siehe unten)
      if (mod || e.altKey) return;
      const cur = session.mirror.doc;
      const nodes = selection.filter((a) => !a.includes(";")).map((a) => cur.nodes[a]).filter((n): n is Node => !!n && !n.locked);
      if (!nodes.length) return;
      // Schrittweite aus den Einstellungen (Welle 8.8, Standard 1 bzw. ⇧ 10 px)
      const np = editorPrefs();
      const step = e.shiftKey ? np.bigNudge : np.nudge;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      e.preventDefault();
      // Im Auto Layout (wie Figma): Pfeiltasten entlang der Hauptachse sortieren um, quer dazu passiert nichts
      const parents = new Set(nodes.map((n) => n.parentId));
      const p0 = nodes[0]!.parentId ? cur.nodes[nodes[0]!.parentId] : undefined;
      if (parents.size === 1 && p0?.autoLayout && !p0.grid && nodes.every((n) => inFlow(n, p0))) {
        const horiz = p0.autoLayout.direction === "horizontal";
        const dir = (horiz ? d[0]! : d[1]!);
        if (!dir) return;
        const sibs = childrenOf(cur, p0.id, live.children).map((c) => cur.nodes[c.id] ?? c).sort((a, b) => (a.position < b.position ? -1 : 1));
        const pos = flowStep(p0, sibs, new Set(nodes.map((n) => n.id)), dir > 0 ? 1 : -1);
        if (!Object.keys(pos).length) return;
        session.undo.stopCapturing();
        updateNodes(session.ydoc, Object.fromEntries(Object.entries(pos).map(([id, position]) => [id, { position }])), LOCAL);
        reflowNow.current?.();
        session.undo.stopCapturing();
        return;
      }
      const changes: Record<string, Partial<Node>> = {};
      for (const n of nodes) {
        const h = scene?.byAddress.get(n.id);
        if (h) changes[n.id] = { transform: movedTransform(n.transform, h.world, d[0]!, d[1]!) };
      }
      updateNodes(session.ydoc, changes, LOCAL);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, live, selection, scene, select, selectMany, tool, startTextEdit, arrange, shapeAction, aiPreview, applyAi, discardAi, runPalette, componentAction, protoSuggest]);
  useEffect(() => {
    if (!textEdit) return;
    const onKey = (e: KeyboardEvent) => {
      if (typingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length === 1) earlyKeys.current += e.key;
      else if (e.key === "Backspace") earlyKeys.current = earlyKeys.current.slice(0, -1);
      else if (e.key === "Escape") { earlyKeys.current = ""; finishTextEdit(e.shiftKey); }
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [textEdit, finishTextEdit]);
  // Auswahllisten im Inspektor geben den Fokus nach der Änderung ab, damit Kürzel wie R/T/F gleich wieder greifen;
  // ebenso einzeilige Felder nach Enter (der Wert wird zuerst von ihrem eigenen Handler übernommen)
  useEffect(() => {
    const onChange = (e: Event) => { if (e.target instanceof HTMLSelectElement) e.target.blur(); };
    const onEnter = (e: KeyboardEvent) => {
      const t = e.target;
      if (e.key !== "Enter" || e.isComposing || !(t instanceof HTMLInputElement) || t.type !== "text" || !t.closest(".panel.right")) return;
      setTimeout(() => { if (document.activeElement === t) t.blur(); });
    };
    document.addEventListener("change", onChange);
    document.addEventListener("keydown", onEnter);
    return () => { document.removeEventListener("change", onChange); document.removeEventListener("keydown", onEnter); };
  }, []);

  // Kopieren, Ausschneiden, Einfügen (⌘C/⌘X/⌘V) über die System-Zwischenablage; zuletzt Kopiertes auch im Speicher
  const clip = useRef<ClipData | undefined>(undefined);
  /** Einfügen aus einer anderen Datei: fehlende Bibliothekskomponenten nachladen, statt die Instanzen abzulösen (wie Figma) */
  const pullLibraries = useCallback(async (data: ClipData) => {
    if (!session || !data.fileId || data.fileId === fileId) return;
    const needs = libraryNeeds(data, session.mirror.doc);
    let enabled: Set<string> | undefined;
    for (const [libId, keys] of needs) {
      if (libId === fileId) continue;
      try {
        const used = libPins.current[libId] ?? libraryUsage(session.mirror.doc).get(libId)?.version;
        const snap = await api.librarySnapshot(libId, used);
        const want = keys.filter((k) => snap.components.some((c) => c.key === k));
        if (!want.length) continue;
        const { [libId]: _own, ...pinned } = libPins.current;
        const r = importFromLibrary(session.mirror.doc, snap, { components: want }, { pinned });
        applyImport(r);
        reportConflicts(r.conflicts);
        enabled ??= new Set((await api.libraries(fileId)).filter((l) => l.enabled).map((l) => l.fileId));
        if (!enabled.has(libId)) {
          await api.enableLibrary(fileId, libId, true);
          enabled.add(libId);
          setLibRev((n) => n + 1);
          notify(`Bibliothek „${snap.name}“ eingebunden – die eingefügten Instanzen bleiben mit ihr verknüpft.`, "info");
        }
      } catch { /* keine (sichtbare) Bibliothek: die Instanzen werden wie bisher abgelöst */ }
    }
  }, [session, fileId, applyImport]);
  /** Einfügen ohne Tastatur bzw. ⇧⌘V; `over`: an der ursprünglichen Stelle über der Auswahl (Welle 8.7) */
  const pasteFromMenu = useRef<((opts?: { over?: boolean }) => Promise<void>) | undefined>(undefined);
  useEffect(() => {
    if (!session || !live || !pageId) return;
    const inField = (e: Event) => e.target instanceof Element && !!e.target.closest("input, textarea, select, [contenteditable]");
    const copy = (e: ClipboardEvent, cut: boolean) => {
      if (inField(e) || textEdit) return;
      const doc = session.mirror.doc;
      const roots = selection.filter((a) => !a.includes(";")).flatMap((id) => { const h = scene?.byAddress.get(id); return h && doc.nodes[id] ? [{ id, world: h.world, bounds: h.bounds }] : []; });
      if (!roots.length) return;
      const data = copyNodes(doc, fileId, roots, live.children);
      clip.current = data;
      e.clipboardData?.setData("text/html", toHtml(data));
      e.clipboardData?.setData("text/plain", data.roots.map((r) => doc.nodes[r.id]?.name ?? "").join("\n"));
      e.preventDefault();
      if (cut) {
        session.undo.stopCapturing();
        deleteNodes(session.ydoc, doc, data.roots.map((r) => r.id).filter((id) => !doc.nodes[id]?.locked), LOCAL);
        session.undo.stopCapturing();
        select(undefined);
      }
    };
    const paste = (e: ClipboardEvent) => {
      if (inField(e) || textEdit) return;
      const html = e.clipboardData?.getData("text/html") ?? "";
      // Bilddateien (Screenshot, aus dem Browser kopiertes Bild) – sofern nicht Moqli- oder Figma-Ebenen dabei sind
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (files.length && !(html && (figmaClipboardBytes(html) || fromHtml(html)))) { e.preventDefault(); void insertImages(files); return; }
      pasteHtml(html, e);
    };
    const pasteHtml = (html: string, e?: { preventDefault(): void }, over = false) => {
      const figma = html ? figmaClipboardBytes(html) : undefined;
      if (figma) {
        e?.preventDefault();
        // Figma-Inhalt mit dem vorhandenen Importer lesen (erst bei Bedarf geladen)
        void import("@moqli/io-figma").then(({ importFig }) => {
          const r = importFig(figma);
          const data = clipFromDocument(r.document, new Set(r.report.pages.filter((p) => p.internal).map((p) => p.id)));
          if (!data.roots.length) { notify("In der Figma-Zwischenablage wurden keine Ebenen gefunden.", "info"); return; }
          insert(data, over);
        }).catch((err: Error) => notify(`Figma-Inhalt nicht lesbar: ${err.message}`, "error"));
        return;
      }
      const data = (html ? fromHtml(html) : undefined) ?? (html ? undefined : clip.current);
      if (!data) return;
      e?.preventDefault();
      insert(data, over);
    };
    // Kontextmenü: Einfügen ohne Tastatur (Zwischenablage lesen, sonst zuletzt Kopiertes)
    pasteFromMenu.current = async (opts) => {
      let html = "";
      try {
        for (const item of await navigator.clipboard.read()) if (item.types.includes("text/html")) { html = await (await item.getType("text/html")).text(); break; }
      } catch { /* kein Lesezugriff: zuletzt in Moqli Kopiertes */ }
      if (!html && !clip.current) { notify("Die Zwischenablage ist leer oder nicht lesbar – ⌘V geht immer.", "info"); return; }
      pasteHtml(html, undefined, !!opts?.over);
    };
    const insert = async (raw: ClipData, over = false) => {
      await pullLibraries(raw);
      const doc = session.mirror.doc;
      const miss = raw.fileId !== fileId ? missingRefs(raw, doc) : { images: 0, components: 0 };
      const data = detachMissing(raw, doc);
      // Slot als Ziel: gewählter Slot-Rahmen in einer Instanz oder Instanz mit genau einem Slot
      if (selection.length === 1 && !over) {
        const sel = selection[0]!;
        const anchor = sel.split(";")[0]!;
        const defs = doc.nodes[anchor]?.type === "instance" ? slotDefs(doc, anchor) : [];
        let prop: string | undefined;
        if (sel.includes(";")) {
          const r = findByAddress(doc, sel, live.children);
          const p = r?.node.propRefs?.slot;
          if (p && defs.some((d) => d.id === p) && findSlotFrame(doc, anchor, p, live.children)?.address === sel) prop = p;
        } else if (defs.length === 1) prop = defs[0]!.id;
        const frame = prop ? findSlotFrame(doc, anchor, prop, live.children) : undefined;
        const fh = frame ? scene?.byAddress.get(frame.address) : undefined;
        if (prop && fh) {
          const { nodes } = pasteNodes(data, doc, anchor, fh.world, live.children);
          const r = fillSlot(doc, anchor, prop, nodes, { children: live.children });
          if (typeof r === "string") { notify(r, "info"); return; }
          session.undo.stopCapturing();
          session.ydoc.transact(() => {
            addPaths(session.ydoc, data.paths, LOCAL);
            insertNodes(session.ydoc, r.insert, LOCAL);
            if (Object.keys(r.update).length) updateNodes(session.ydoc, r.update, LOCAL);
          }, LOCAL);
          session.undo.stopCapturing();
          notify(`In den Slot „${defs.find((d) => d.id === prop)!.name}“ eingefügt.`, "success");
          return;
        }
      }
      // Ziel: gewählter Container (nicht selbst kopiert), sonst Elternknoten der Auswahl, sonst die Seite
      const copied = new Set(data.roots.map((r) => r.id));
      const first = selection.find((a) => !a.includes(";") && doc.nodes[a]);
      const fn = first ? doc.nodes[first] : undefined;
      let parentId = pageId;
      // ⇧⌘V: neben die Auswahl (gleiche Elternebene), nie hinein
      if (fn && CONTAINER.has(fn.type) && !copied.has(fn.id) && selection.length === 1 && !over) parentId = fn.id;
      else if (fn?.parentId && doc.nodes[fn.parentId]) parentId = fn.parentId;
      const ph = parentId !== pageId ? scene?.byAddress.get(parentId) : undefined;
      if (parentId !== pageId && !ph) parentId = pageId;
      const box = union(data.roots.map((r) => r.bounds))!;
      // Passt die Kopie nicht in den Zielrahmen bzw. Sichtbereich, wird sie dort mittig eingefügt
      const v = viewStore.get();
      const wrap = document.querySelector(".canvas-wrap");
      const area = ph ? ph.bounds : { x: v.x, y: v.y, w: (wrap?.clientWidth ?? 800) / v.zoom, h: (wrap?.clientHeight ?? 600) / v.zoom };
      const inside = box.x >= area.x && box.y >= area.y && box.x + box.w <= area.x + area.w && box.y + box.h <= area.y + area.h;
      const offset = inside || over ? { x: 0, y: 0 } : { x: Math.round(area.x + area.w / 2 - (box.x + box.w / 2)), y: Math.round(area.y + area.h / 2 - (box.y + box.h / 2)) };
      const { nodes, roots } = pasteNodes(data, doc, parentId, ph?.world ?? [1, 0, 0, 1, 0, 0], live.children, offset);
      session.undo.stopCapturing();
      session.ydoc.transact(() => {
        addPaths(session.ydoc, data.paths, LOCAL);
        insertNodes(session.ydoc, nodes, LOCAL);
      }, LOCAL);
      session.undo.stopCapturing();
      selectMany(roots);
      if (miss.images || miss.components) notify(`Eingefügt – ${[miss.images ? `${miss.images} Bildfüllung(en) fehlen hier` : "", miss.components ? `${miss.components} Instanz(en) abgelöst, weil ihre Komponente hier fehlt und aus keiner Bibliothek kommt` : ""].filter(Boolean).join("; ")}.`, "info");
    };
    const onCopy = (e: ClipboardEvent) => copy(e, false);
    const onCut = (e: ClipboardEvent) => copy(e, true);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", paste);
    return () => { document.removeEventListener("copy", onCopy); document.removeEventListener("cut", onCut); document.removeEventListener("paste", paste); };
  }, [session, live, pageId, selection, scene, fileId, textEdit, select, selectMany, viewStore, insertImages, pullLibraries]);

  // Eigenschaften kopieren/einfügen (⌥⌘C/⌥⌘V)
  const propsClip = useRef<PropsClip | undefined>(undefined);
  const copyProperties = useCallback(() => {
    if (!session) return;
    const id = selection.find((a) => !a.includes(";") && session.mirror.doc.nodes[a]);
    if (!id) return;
    propsClip.current = copyProps(session.mirror.doc.nodes[id]!);
    notify("Eigenschaften kopiert.", "info");
  }, [session, selection]);
  const pasteProperties = useCallback(() => {
    if (!session) return;
    const p = propsClip.current;
    if (!p) { notify("Zuerst Eigenschaften kopieren (⌥⌘C).", "info"); return; }
    const doc = session.mirror.doc;
    const targets = selection.filter((a) => a.includes(";") || (doc.nodes[a] && !doc.nodes[a]!.locked));
    if (!targets.length) return;
    session.undo.stopCapturing();
    for (const id of targets) {
      const n = id.includes(";") ? scene?.byAddress.get(id)?.node : doc.nodes[id];
      if (!n) continue;
      onEdit(id, propsPatch(n, p));
      if (p.text && n.type === "text" && !id.includes(";")) void applyText(id, { style: p.text });
    }
    session.undo.stopCapturing();
  }, [session, selection, scene, onEdit, applyText]);

  // Durch Zwischenablage ersetzen (⇧⌘R): Kopiertes an Lage und Ebenenposition der Auswahl, Auswahl entfällt
  const pasteReplace = useCallback(async () => {
    if (!session || !live || !scene) return;
    let data = clip.current;
    try {
      const items = await Promise.race([navigator.clipboard.read(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 1500))]);
      for (const it of items) if (it.types.includes("text/html")) { data = fromHtml(await (await it.getType("text/html")).text()) ?? data; break; }
    } catch { /* ohne Leserecht: zuletzt in Moqli Kopiertes */ }
    if (!data?.roots.length) { notify("Zum Ersetzen zuerst Ebenen kopieren.", "info"); return; }
    await pullLibraries(data);
    const doc = session.mirror.doc;
    const d = detachMissing(data, doc);
    const copied = new Set(d.roots.map((r) => r.id));
    const targets = selection.filter((a) => !a.includes(";")).map((id) => doc.nodes[id]).filter((n): n is Node => !!n && !n.locked && !!n.parentId && !copied.has(n.id));
    if (!targets.length) return;
    const box = union(d.roots.map((r) => r.bounds))!;
    const all: Node[] = [], sel: string[] = [];
    for (const t of targets) {
      const h = scene.byAddress.get(t.id);
      if (!h) continue;
      const parentWorld = scene.byAddress.get(t.parentId!)?.world ?? [1, 0, 0, 1, 0, 0];
      const { nodes, roots } = pasteNodes(d, doc, t.parentId!, parentWorld, live.children, { x: h.bounds.x - box.x, y: h.bounds.y - box.y });
      const sibs = live.children.get(t.parentId!) ?? [];
      const next = sibs[sibs.findIndex((s) => s.id === t.id) + 1]?.position ?? null;
      const pos = betweenN(t.position, next, roots.length);
      roots.forEach((rid, i) => {
        const n = nodes.find((x) => x.id === rid)!;
        n.position = pos[i]!;
        if (t.layoutChild) n.layoutChild = t.layoutChild; else delete n.layoutChild;
        if (t.constraints) n.constraints = t.constraints;
      });
      all.push(...nodes);
      sel.push(...roots);
    }
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      addPaths(session.ydoc, d.paths, LOCAL);
      insertNodes(session.ydoc, all, LOCAL);
      deleteNodes(session.ydoc, doc, targets.map((t) => t.id), LOCAL);
    }, LOCAL);
    session.undo.stopCapturing();
    selectMany(sel);
    queueMicrotask(() => reflowNow.current?.());
  }, [session, live, scene, selection, selectMany, pullLibraries]);

  // ---------- Befehle (Tastatur und Kontextmenüs) ----------

  /** Auswahl ohne Instanz-Inneres und Gelöschtes */
  const editTargets = useCallback(() => {
    const cur = session?.mirror.doc;
    return cur ? selection.filter((a) => !a.includes(";") && cur.nodes[a]) : [];
  }, [session, selection]);
  /** Ebenenänderung als ein Rückgängig-Schritt */
  /** Punktbearbeitung starten; importierte Vektoren (ein Teilpfad) werden dabei bearbeitbar gemacht */
  const startVectorEdit = useCallback((id: string) => {
    if (!session) return;
    const n = session.mirror.doc.nodes[id];
    if (!n || n.locked) return;
    // Rechteck, Ellipse, Polygon, Stern, Linie: ohne Rückfrage in einen Pfad wandeln (wie Figma), ein Rückgängig-Schritt
    const shape = n.type !== "vector" ? shapeToVector(n) : undefined;
    if (n.type !== "vector" && !shape) return;
    if (shape) {
      const r = vectorFields(n.transform, shape, undefined);
      session.undo.stopCapturing();
      session.ydoc.transact(() => {
        addPaths(session.ydoc, r.paths, LOCAL);
        setNodeFields(session.ydoc, id, { ...r.fields, type: "vector", cornerRadius: undefined, cornerSmoothing: undefined, polygon: undefined, arc: undefined }, LOCAL);
      }, LOCAL);
      session.undo.stopCapturing();
    } else if (!n.vector) {
      const geo = [...(n.derived?.fillGeometry ?? []), ...(n.fills.length ? [] : n.derived?.strokeGeometry ?? [])];
      // mehrere Geometrien (z. B. Symbol mit Loch) werden zu Teilpfaden eines Pfads, solange sie dieselbe Füllregel haben
      const ds = geo.map((g) => session.mirror.doc.paths[g.pathId]);
      const sameRule = geo.every((g) => g.windingRule === geo[0]!.windingRule);
      const v = geo.length && sameRule && ds.every((d) => !!d) ? svgToVector(ds.join(" ")) : undefined;
      if (!v) { notify(sameRule ? "Dieser Vektor enthält Bögen – erst „Verflachen“ oder mit dem Stift neu zeichnen." : "Dieser Vektor kombiniert Teilpfade mit unterschiedlichen Füllregeln – erst „Verflachen“ oder mit dem Stift neu zeichnen.", "info"); return; }
      const r = vectorFields(n.transform, v, n.derived);
      session.undo.stopCapturing();
      session.ydoc.transact(() => { addPaths(session.ydoc, r.paths, LOCAL); setNodeFields(session.ydoc, id, r.fields, LOCAL); }, LOCAL);
    }
    setTool("select");
    setVecEdit(id);
    notify("Punktbearbeitung: Punkte ziehen, ⇧-Klick oder Rahmen wählt mehrere, Pfeiltasten verschieben, ⌘ biegt, Klick auf den Pfad fügt einen Punkt ein, ⌥-Klick wechselt glatt/Ecke, Entf löscht (⇧ heilt), Esc beendet.", "info");
  }, [session]);
  const onVectorEdit = useCallback((path: VectorPath | undefined, transform?: Matrix) => {
    if (!session || !vecEdit) return;
    if (!path) { setVecEdit(undefined); return; }
    const n = session.mirror.doc.nodes[vecEdit];
    if (!n) return;
    const r = vectorFields(transform ?? n.transform, path, n.derived);
    session.undo.stopCapturing();
    session.ydoc.transact(() => { addPaths(session.ydoc, r.paths, LOCAL); setNodeFields(session.ydoc, vecEdit, r.fields, LOCAL); }, LOCAL);
    session.undo.stopCapturing();
  }, [session, vecEdit]);
  /** Befehl der Vektor-Leiste auf den bearbeiteten Pfad (ein Rückgängig-Schritt) */
  const vectorOp = async (op: VectorOp) => {
    if (!session || !vecEdit) return;
    const n = session.mirror.doc.nodes[vecEdit];
    if (!n?.vector) return;
    let arg: number | undefined;
    if (op === "offset") {
      const v = await askText({ title: "Pfad versetzen", label: "Abstand in px (positiv nach außen, negativ nach innen)", value: "10", confirm: "Versetzen" });
      arg = v ? parseFloat(v.replace(",", ".")) : NaN;
      if (!Number.isFinite(arg)) return;
    }
    const cur = session.mirror.doc.nodes[vecEdit];
    if (!cur?.vector) return;
    const r = runVectorOp(cur.vector, canvas.current?.vectorPoints() ?? [], op, arg);
    if (typeof r === "string") { notify(r, "info"); return; }
    onVectorEdit(r.path, cur.transform);
    canvas.current?.setVectorPoints(r.select);
    if (r.message) notify(r.message, "success");
  };
  const vectorEditProp = useMemo(() => {
    if (!vecEdit || !view) return undefined;
    const n = view.doc.nodes[vecEdit], h = scene?.byAddress.get(vecEdit);
    return n?.vector && h ? { id: vecEdit, transform: n.transform, world: h.world, path: n.vector } : undefined;
  }, [vecEdit, view, scene]);
  useEffect(() => { if (vecEdit && (!editing || (selected && selected !== vecEdit))) setVecEdit(undefined); }, [vecEdit, editing, selected]);

  // Verlauf auf der Fläche: Griffe schreiben die Verlaufsmatrix der gewählten Farbe
  const startGradientEdit = useCallback((kind: "fills" | "stroke", index: number, quiet = false) => {
    if (!selected || !session?.mirror.doc.nodes[selected]) { if (!quiet) notify("Verläufe lassen sich nur an direkt gewählten Ebenen auf der Fläche bearbeiten.", "info"); return; }
    session.undo.stopCapturing();
    setTool("select");
    setGradEdit({ id: selected, kind, index });
  }, [selected, session]);
  const onGradientEdit = useCallback((t: Matrix | undefined) => {
    if (!session || !gradEdit) return;
    if (!t) { setGradEdit(undefined); session.undo.stopCapturing(); return; }
    const n = session.mirror.doc.nodes[gradEdit.id];
    const list = gradEdit.kind === "fills" ? n?.fills : n?.stroke?.paints;
    const p = list?.[gradEdit.index];
    if (!n || !list || !p || !("stops" in p)) return;
    const next = list.map((q, i) => (i === gradEdit.index ? { ...p, transform: t } : q));
    setNodeFields(session.ydoc, gradEdit.id, gradEdit.kind === "fills" ? { fills: next } : { stroke: { ...n.stroke!, paints: next } }, LOCAL);
  }, [session, gradEdit]);
  const gradientEditProp = useMemo(() => {
    if (!gradEdit || !view) return undefined;
    const n = view.doc.nodes[gradEdit.id], h = scene?.byAddress.get(gradEdit.id);
    const p = (gradEdit.kind === "fills" ? n?.fills : n?.stroke?.paints)?.[gradEdit.index];
    return n && h && p && "stops" in p ? { world: h.world, size: n.size, type: p.type, transform: p.transform, stops: p.stops } : undefined;
  }, [gradEdit, view, scene]);
  useEffect(() => { if (gradEdit && (!editing || selected !== gradEdit.id || (view && !gradientEditProp))) setGradEdit(undefined); }, [gradEdit, editing, selected, view, gradientEditProp]);
  // Für den Verlaufseditor im Inspektor: er schaltet die Griffe beim Bedienen ein und beim Schließen aus
  const gradientCanvas = useMemo<GradientCanvas>(() => ({
    active: gradEdit && gradEdit.id === selected ? { kind: gradEdit.kind, index: gradEdit.index } : undefined,
    start: startGradientEdit,
    stop: () => { setGradEdit(undefined); session?.undo.stopCapturing(); },
  }), [gradEdit, selected, startGradientEdit, session]);
  // Ziehen im Inspektor (Verlaufsleiste) ist ein Rückgängig-Schritt
  const editGesture = useCallback(() => (session ? beginEditStep(session.undo) : { end() {} }), [session]);

  // Bild zuschneiden auf der Fläche: das Bildrechteck schreibt die Bildmatrix der gewählten Füllung
  // Quellen für Musterfüllungen: Komponenten (ohne Sets) und kleinere Ebenen direkt auf den Seiten (keine Bildschirme)
  // seitenweises Bearbeiten: Quellen und Verwendungen nicht geladener Seiten vom Server (Strang Q)
  const patternIdx = useWholeFilePatterns(editing && !!session?.paged, fileId);
  const patternSources = useCallback((): PatternSource[] => {
    const d = session?.mirror.doc;
    if (!d) return [];
    return mergedPatternSources(d, session.paged ? { index: patternIdx.index, isLoaded: (p) => session.hasPage(p) } : undefined);
  }, [session, patternIdx.index]);
  /** Nach dem Löschen: Hinweis, wenn gelöschte Ebenen Quelle von Musterfüllungen sind (auch auf nicht geladenen Seiten) */
  const warnDeletedSources = async (before: MoqliDocument, children: Map<string, Node[]>, ids: string[]) => {
    let remote: Parameters<typeof deletedPatternSources>[3];
    if (session?.paged && mayBePatternSource(before, children, ids)) {
      const index = await api.fileIndex.patterns(fileId, true).catch(() => null);
      if (index) remote = { index, isLoaded: (p) => session.hasPage(p) };
    }
    const list = deletedPatternSources(before, children, ids, remote);
    if (list.length) notify(deletedSourcesText(list), "info", { label: "Rückgängig", onClick: () => commandRef.current["edit.undo"]?.() });
  };
  const warnDeletedSourcesRef = useRef(warnDeletedSources);
  warnDeletedSourcesRef.current = warnDeletedSources;

  const startCropEdit = useCallback((index: number) => {
    const n = selected ? session?.mirror.doc.nodes[selected] : undefined;
    const p = n?.fills[index];
    if (!session || !n || p?.type !== "image" || !loaded) { notify("Bilder lassen sich nur an direkt gewählten Ebenen auf der Fläche zuschneiden.", "info"); return; }
    const img = imageSize(loaded.ctx, p.imageHash);
    if (!img) { notify("Das Bild ist nicht geladen.", "error"); return; }
    session.undo.stopCapturing();
    // Aus „Füllen“, „Einpassen“ oder „Kacheln“: mit dem Füllen-Ausschnitt beginnen
    if (p.scaleMode !== "crop" || !p.transform) {
      const t = cropTransform(fillRect(n.size, img), n.size);
      setNodeFields(session.ydoc, n.id, { fills: n.fills.map((q, i) => (i === index ? { ...p, scaleMode: "crop" as const, transform: t } : q)) }, LOCAL);
    }
    setTool("select");
    setCropEdit({ id: n.id, index });
  }, [selected, session, loaded]);
  const onCropEdit = useCallback((r: CropRect | undefined) => {
    if (!session || !cropEdit) return;
    if (!r) { setCropEdit(undefined); session.undo.stopCapturing(); return; }
    const n = session.mirror.doc.nodes[cropEdit.id];
    const p = n?.fills[cropEdit.index];
    if (!n || p?.type !== "image") return;
    setNodeFields(session.ydoc, n.id, { fills: n.fills.map((q, i) => (i === cropEdit.index ? { ...p, scaleMode: "crop" as const, transform: cropTransform(r, n.size) } : q)) }, LOCAL);
  }, [session, cropEdit]);
  const cropEditProp = useMemo(() => {
    if (!cropEdit || !view || !loaded) return undefined;
    const n = view.doc.nodes[cropEdit.id], h = scene?.byAddress.get(cropEdit.id);
    const p = n?.fills[cropEdit.index];
    const img = p?.type === "image" ? imageSize(loaded.ctx, p.imageHash) : undefined;
    return n && h && p?.type === "image" && img ? { world: h.world, size: n.size, rect: cropRect(p.transform, n.size, img) } : undefined;
  }, [cropEdit, view, scene, loaded]);
  useEffect(() => { if (cropEdit && (!editing || selected !== cropEdit.id || (view && !cropEditProp))) setCropEdit(undefined); }, [cropEdit, editing, selected, view, cropEditProp]);

  // Bogengriffe: genau eine Ellipse (nicht in einer Instanz) beim Bearbeiten ausgewählt
  const arcEditProp = useMemo(() => {
    if (!editing || !selected || selected.includes(";") || selection.length > 1 || !view) return undefined;
    const n = view.doc.nodes[selected], h = scene?.byAddress.get(selected);
    return n?.type === "ellipse" && h && !n.locked ? { world: h.world, size: n.size, arc: n.arc ?? FULL_ARC } : undefined;
  }, [editing, selected, selection.length, view, scene]);
  const onArcEdit = useCallback((arc: Arc) => {
    if (!session || !selected) return;
    const n = session.mirror.doc.nodes[selected];
    if (n?.type !== "ellipse") return;
    setNodeFields(session.ydoc, n.id, editFields(n, { arc: arcField(arc) }), LOCAL);
  }, [session, selected]);

  // Text auf Pfad (Welle 17.4): Textwerkzeug auf einer Form, Startpunkt-Griff
  const textOnPath = useTextOnPath({
    session, doc: view?.doc, scene, children: live?.children, selected, multi: selection.length > 1, active: editing && !textEdit,
    applyText, created: (id) => { setTool("select"); select(id); startTextEdit(id); },
  });

  // Radiusgriffe (Welle 8.4): genau ein Rechteck/Frame/Komponente beim Bearbeiten gewählt, nicht in einer Instanz
  const radiusEditProp = useMemo(() => {
    if (!editing || !selected || selected.includes(";") || selection.length > 1 || !view || vecEdit || textEdit) return undefined;
    const n = view.doc.nodes[selected], h = scene?.byAddress.get(selected);
    return n && h && !n.locked && RADIUS_TYPES.has(n.type) ? { world: h.world, size: n.size, radius: n.cornerRadius } : undefined;
  }, [editing, selected, selection.length, view, scene, vecEdit, textEdit]);
  const onRadius = useCallback((radius: Node["cornerRadius"], phase: "start" | "move" | "end") => {
    if (!session || !selected || !session.mirror.doc.nodes[selected]) return;
    if (phase === "start") { radiusStep.current?.end(); radiusStep.current = beginEditStep(session.undo); return; }
    if (phase === "move") setNodeFields(session.ydoc, selected, { cornerRadius: radius }, LOCAL);
    else { radiusStep.current?.end(); radiusStep.current = undefined; }
  }, [session, selected]);
  const radiusStep = useRef<EditStep>(undefined);
  /** Proportional skalieren (Figma K): Faktor abfragen, Texte neu setzen */
  const scaleSelection = async (ids: string[]) => {
    if (!session || !live) return;
    const v = await askText({ title: "Proportional skalieren", label: "Faktor in % (Konturen, Radien, Effekte und Schrift wachsen mit)", value: "200", confirm: "Skalieren" });
    const f = v ? parseFloat(v.replace(",", ".")) / 100 : NaN;
    if (!(f > 0.01 && f < 100)) return;
    const r = scaleNodes(session.mirror.doc, ids, f, live.children);
    session.undo.stopCapturing();
    updateNodes(session.ydoc, r.updated, LOCAL);
    for (const t of r.texts) void applyText(t.id, { style: t.style, size: t.size });
    void textQueue.current.then(() => session.undo.stopCapturing());
    notify(`Auf ${Math.round(f * 100)} % skaliert. ⌘Z macht es rückgängig.`, "success");
  };
  /** Pipette (Chromium: EyeDropper): Farbe vom Bildschirm als Füllung der Auswahl */
  const eyedropper = async (ids: string[]) => {
    if (!session) return;
    try {
      const r = await new (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper().open();
      const h = r.sRGBHex.replace("#", "");
      const color = { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: 1 };
      const cur = session.mirror.doc;
      const patch: Record<string, Partial<Node>> = {};
      for (const id of ids) {
        const n = cur.nodes[id];
        if (!n || n.locked) continue;
        const i = n.fills.findIndex((p) => p.type === "solid");
        const solid = { type: "solid" as const, color, opacity: 1, visible: true, blendMode: "normal" as const };
        patch[id] = detachEditedStyles(n, { fills: i < 0 ? [...n.fills, solid] : n.fills.map((p, j) => (j === i ? { ...solid, opacity: p.opacity } : p)) });
      }
      session.undo.stopCapturing();
      updateNodes(session.ydoc, patch, LOCAL);
      session.undo.stopCapturing();
    } catch { /* abgebrochen */ }
  };
  const writeLayers = useCallback((e: LayerEdit | Record<string, Partial<Node>> | string, message?: string) => {
    if (!session) return;
    if (typeof e === "string") { notify(e, "info"); return; }
    const edit: LayerEdit = "created" in e && Array.isArray(e.created) ? e as LayerEdit : { created: [], updated: e as Record<string, Partial<Node>>, deleted: [], select: [] };
    if (!edit.created.length && !Object.keys(edit.updated).length && !edit.deleted.length) return;
    const cur = session.mirror.doc;
    // Löschen gegen den Stand nach dem Umhängen: Kinder einer aufgelösten Gruppe bleiben erhalten
    const after = edit.deleted.length ? { ...cur, nodes: { ...cur.nodes, ...Object.fromEntries(Object.entries(edit.updated).flatMap(([id, p]) => (cur.nodes[id] ? [[id, { ...cur.nodes[id]!, ...p }]] : []))) } } : cur;
    session.undo.stopCapturing();
    session.ydoc.transact(() => {
      if (edit.created.length) insertNodes(session.ydoc, edit.created, LOCAL);
      if (Object.keys(edit.updated).length) updateNodes(session.ydoc, edit.updated, LOCAL);
      if (edit.deleted.length) deleteNodes(session.ydoc, after, edit.deleted, LOCAL);
    }, LOCAL);
    session.undo.stopCapturing();
    if (edit.select.length) selectMany(edit.select);
    queueMicrotask(() => reflowNow.current?.());
    if (message) notify(message, "success");
  }, [session, selectMany]);

  /** Auge bzw. Schloss an einer Ebene in einer Instanz (Ebenenliste): Override der äußersten Instanz, wie in Figma */
  const toggleInnerFlag = useCallback((address: string, field: "visible" | "locked") => {
    if (!session) return;
    const r = toggleInstanceFlag(session.mirror.doc, address, field, live?.children);
    const inst = r && session.mirror.doc.nodes[r.instanceId];
    if (!r || !inst?.component) return;
    session.undo.stopCapturing();
    setNodeFields(session.ydoc, inst.id, { component: { ...inst.component, overrides: r.overrides } }, LOCAL);
    // ein Klick = ein Rückgängig-Schritt; das Auto Layout der Instanz legt der Reflow nach der Änderung neu
    session.undo.stopCapturing();
  }, [session, live]);
  // Ebenenliste im Bearbeiten-Modus: Mehrfachauswahl, Umbenennen, Auge/Schloss, Ziehen
  const layerEditing = useMemo<LayerEditing | undefined>(() => (editing && session && !proposalPreview && !aiPreview ? {
    selection: selection.filter((a) => !a.includes(";")),
    onSelectMany: selectMany,
    onRename: (id, name) => writeLayers({ [id]: { name } }),
    onToggleVisible: (id) => (id.includes(";") ? toggleInnerFlag(id, "visible") : writeLayers(toggleVisible(session.mirror.doc, [id]))),
    onToggleLock: (id) => (id.includes(";") ? toggleInnerFlag(id, "locked") : writeLayers(toggleLocked(session.mirror.doc, [id]))),
    onDrop: (ids, target, where) => writeLayers(moveInTree(session.mirror.doc, ids, target, where, live?.children, (id) => scene?.byAddress.get(id)?.world)),
  } : undefined), [editing, session, proposalPreview, aiPreview, selection, selectMany, writeLayers, live, scene, toggleInnerFlag]);
  const worldOf = useCallback((id: string) => scene?.byAddress.get(id)?.world, [scene]);
  const boundsOf = useCallback((id: string) => scene?.byAddress.get(id)?.bounds, [scene]);
  const [showShortcuts, setShowShortcuts] = useState(false);

  /** Gerät des gewählten Bildschirms drehen */
  const rotateDevice = useCallback(() => {
    const id = editTargets()[0];
    const n = id ? session?.mirror.doc.nodes[id] : undefined;
    const prof = n?.device ? deviceProfile(n.device.profile) : undefined;
    if (!n?.device || !prof || !canRotate(prof)) { notify("Wähle einen Bildschirm mit drehbarem Gerät.", "info"); return; }
    const next = { ...n.device, landscape: n.device.landscape ? undefined : true };
    onEdit(n.id, { device: next, size: deviceSize(next) });
  }, [editTargets, session, onEdit]);

  const selectAll = useCallback(() => {
    const cur = live?.doc ?? loaded?.doc;
    if (!cur || !pageId) return;
    // Geschwister der Auswahl, sonst alle obersten Ebenen der Seite
    const first = selection[0]?.split(";")[0];
    const parent = first && cur.nodes[first]?.parentId ? cur.nodes[first]!.parentId! : pageId;
    const list = (live?.children.get(parent) ?? loaded?.children.get(parent) ?? []).filter((n) => n.visible).map((n) => n.id);
    if (editing) selectMany(list); else if (list.length) select(list[list.length - 1]);
  }, [live, loaded, pageId, selection, editing, selectMany, select]);

  /**
   * Verbindung auf der Fläche gezogen: Klick → Navigieren zum Ziel (vorhandene Klick-Navigation bekommt das neue Ziel).
   * Ebene in einer Instanz: vom aufgelösten Prototyp (geerbt oder überschrieben) ausgehen, Ergebnis als Override dieser Instanz.
   */
  const onLink = (from: string, to: string | undefined) => {
    if (!to || !session || to === from) return;
    const inInstance = from.includes(";");
    const proto = inInstance ? scene?.hits.find((h) => h.address === from)?.node.prototype : session.mirror.doc.nodes[from]?.prototype;
    if (!inInstance && !session.mirror.doc.nodes[from]) return;
    if (inInstance && !scene?.hits.some((h) => h.address === from)) return;
    const list = [...(proto?.interactions ?? [])];
    const k = list.findIndex((i) => i.trigger === "click" && i.actions.some((a) => a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay"));
    if (k >= 0) {
      const i = list[k]!;
      const j = i.actions.findIndex((a) => a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay");
      list[k] = { ...i, actions: i.actions.map((a, x) => (x === j ? { ...a, target: to } : a)) };
    } else list.push({ trigger: "click", actions: [{ type: "navigate", target: to, transition: { type: "dissolve", duration: 0.3, easing: [0, 0, 0.58, 1] } }] });
    const next = { ...(proto ?? {}), interactions: list };
    if (inInstance) protoInstanceEdit(from, { prototype: next });
    else writeLayers({ [from]: { prototype: next } });
    setPanel("inspect");
  };
  // Welle 12.1/12.2: Pfeile wählen, umhängen, löschen; Startfähnchen; Gerät aus dem Browser ins Dokument übernehmen
  const openInspector = useCallback(() => setPanel("inspect"), []);
  // Verbindung an einer Ebene in einer Instanz umhängen/löschen: Prototyp-Override als eigener Rückgängig-Schritt
  const protoInstanceEdit = useCallback((address: string, patch: Partial<Node>) => { session?.undo.stopCapturing(); onInstanceEdit(address, patch); session?.undo.stopCapturing(); }, [session, onInstanceEdit]);
  const protoCanvas = useProtoCanvas({ active: mode === "prototype" && !!scene, editing: editing && !textEdit && !proposalPreview && !aiPreview, doc: live?.doc, hits: scene?.hits, selected, select, write: writeLayers, ...(editing ? { editInstance: protoInstanceEdit } : {}), showInspector: openInspector });
  const allLinks = useMemo(() => (protoCanvas.links || protoLinks ? [...(protoCanvas.links ?? []), ...(protoLinks ?? [])] : undefined), [protoCanvas.links, protoLinks]);
  useLegacyDeviceMigration(fileId, live?.doc, editing, (patch) => {
    if (!session) return;
    session.ydoc.transact(() => { for (const [id, p] of Object.entries(patch)) setNodeFields(session.ydoc, id, p, "migration"); }, "migration");
  });

  /**
   * Auswahl als PNG (2x, Bild in der Zwischenablage) bzw. SVG (Text) kopieren; bei mehreren der gemeinsame Bereich.
   * Verweigert der Browser die Zwischenablage, kommt die Datei als Download.
   */
  const flow = useMemo(() => (showFlow && view && pageId ? flowMap(view.doc, pageId) : undefined), [showFlow, view, pageId]);
  /** kleine Vorschau eines Bildschirms für die Ablaufkarte (Data-URL) */
  const flowThumb = useCallback((id: string): string | undefined => {
    const n = view?.doc.nodes[id];
    if (!view || !pageId || !n) return undefined;
    try {
      const scale = Math.min(1, 300 / Math.max(n.size.x, n.size.y, 1));
      const png = renderToPng({ ...view.ctx, outline: false }, { pageId, nodeId: id, region: { x: 0, y: 0, width: n.size.x, height: n.size.y }, scale, background: null });
      let bin = "";
      for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
      return `data:image/png;base64,${btoa(bin)}`;
    } catch { return undefined; }
  }, [view, pageId]);
  /** Auswahl als PNG für den KI-Chat (Seitenhintergrund, höchstens 1600 px an der längsten Seite) */
  const captureForAi = (): Blob | undefined => {
    if (!view || !pageId || !scene) return undefined;
    const hits = selection.map((a) => scene.byAddress.get(a)).filter((h): h is NonNullable<typeof h> => !!h);
    if (!hits.length) return undefined;
    const ctx: RenderContext = { ...view.ctx, outline: false };
    const x0 = Math.min(...hits.map((h) => h.bounds.x)), y0 = Math.min(...hits.map((h) => h.bounds.y));
    const x1 = Math.max(...hits.map((h) => h.bounds.x + h.bounds.w)), y1 = Math.max(...hits.map((h) => h.bounds.y + h.bounds.h));
    const w = x1 - x0, h = y1 - y0;
    try {
      const png = renderToPng(ctx, { pageId, region: { x: x0, y: y0, width: w, height: h }, scale: Math.min(2, 1600 / Math.max(w, h, 1)) });
      return new Blob([new Uint8Array(png)], { type: "image/png" });
    } catch (e) { notify(`Auswahl lässt sich nicht als Bild aufnehmen: ${(e as Error).message}`, "error"); return undefined; }
  };
  const copyAs = async (fmt: "png" | "svg") => {
    if (!view || !pageId || !scene) return;
    const hits = selection.map((a) => scene.byAddress.get(a)).filter((h): h is NonNullable<typeof h> => !!h);
    if (!hits.length) return;
    const ctx: RenderContext = { ...view.ctx, outline: false };
    const n = hits[0]!.node;
    const name = (n.name || "Ebene").replace(/[\\/:*?"<>|]+/g, "-");
    let blob: Blob, note = "";
    try {
      if (fmt === "svg") {
        const x = exportSvg(view.doc, hits[0]!.resolved, { images: ctx.images, ...svgTransformOf(hits[0]!.world, n.size.x, n.size.y) });
        blob = new Blob([x.svg], { type: "image/svg+xml" });
        note = hits.length > 1 ? " (erste Ebene)" : x.warnings.length ? ` (${x.warnings[0]})` : "";
      } else {
        const single = hits.length === 1 && !hits[0]!.address.includes(";");
        const x0 = Math.min(...hits.map((h) => h.bounds.x)), y0 = Math.min(...hits.map((h) => h.bounds.y));
        const x1 = Math.max(...hits.map((h) => h.bounds.x + h.bounds.w)), y1 = Math.max(...hits.map((h) => h.bounds.y + h.bounds.h));
        const w = single ? n.size.x : x1 - x0, h = single ? n.size.y : y1 - y0;
        const scale = Math.min(2, 8192 / Math.max(w, h, 1));
        const png = single
          ? renderToPng(ctx, { pageId, nodeId: n.id, region: { x: 0, y: 0, width: w, height: h }, scale, background: null })
          : renderToPng(ctx, { pageId, region: { x: x0, y: y0, width: w, height: h }, scale, background: null });
        blob = new Blob([new Uint8Array(png)], { type: "image/png" });
      }
    } catch (e) { notify(`Kopieren nicht möglich: ${(e as Error).message}`, "error"); return; }
    try {
      if (fmt === "svg") await navigator.clipboard.writeText(await blob.text());
      else await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      notify(`Als ${fmt.toUpperCase()} kopiert${note}.`, "success");
    } catch {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `${name}.${fmt}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`Die Zwischenablage ist hier nicht freigegeben – ${fmt.toUpperCase()} als Datei heruntergeladen${note}.`, "info");
    }
  };
  /** „Als CSS kopieren“ (Welle 14.3): CSS der ausgewählten Ebenen wie im Bereich Code */
  const copyCss = async () => {
    if (!view || !scene) return;
    const hits = selection.map((a) => scene.byAddress.get(a)).filter((h): h is NonNullable<typeof h> => !!h);
    if (!hits.length) return;
    const text = selectionCss(view.doc, hits);
    try { await navigator.clipboard.writeText(text); notify(hits.length > 1 ? `CSS von ${hits.length} Ebenen kopiert.` : "Als CSS kopiert.", "success"); }
    catch { notify("Die Zwischenablage ist hier nicht freigegeben.", "error"); }
  };
  // ---------- Plugins ----------
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [pluginsRev, setPluginsRev] = useState(0);
  const [showPlugins, setShowPlugins] = useState(false);
  const [pluginRun, setPluginRun] = useState<{ run: PluginRun; key: string; ui: PluginUiState }>();
  useEffect(() => {
    let off = false;
    const local = localPlugins();
    setPlugins(local);
    if (orgId) api.plugins(orgId).then((list) => { if (!off) setPlugins([...list.map(fromOrg), ...local]); }, () => {});
    return () => { off = true; };
  }, [orgId, pluginsRev]);
  // jüngster Stand für die Plugin-Verbindung (die Verbindung selbst bleibt dieselbe)
  const pluginEnv = useRef({ doc: undefined as MoqliDocument | undefined, children: undefined as Map<string, Node[]> | undefined, pageId, selection, editing, session, scene, view, fonts, selectMany, writeLayers, setPage });
  pluginEnv.current = { doc: live?.doc ?? loaded?.doc, children: live?.children, pageId, selection, editing, session, scene, view, fonts, selectMany, writeLayers, setPage };
  const childCache = useRef(new WeakMap<MoqliDocument, Map<string, Node[]>>());
  const pluginBridge = useMemo<PluginBridge>(() => {
    const env = () => pluginEnv.current;
    const doc = () => { const d = env().doc; if (!d) throw new Error("Datei nicht geladen"); return d; };
    return {
      doc,
      children: () => {
        const e = env(), d = doc();
        if (e.children && e.doc === d && live?.doc === d) return e.children;
        let c = childCache.current.get(d);
        if (!c) { c = buildChildIndex(d); childCache.current.set(d, c); }
        return c;
      },
      pageId: () => env().pageId,
      selection: () => env().selection.map((a) => a.split(";")[0]!).filter((id, i, all) => all.indexOf(id) === i),
      editable: () => env().editing,
      apply: async (ops) => {
        const e = env();
        if (!e.session || !e.fonts) throw new Error("Die Datei ist nicht im Bearbeitungsmodus");
        const plan = await planLocal(e.fonts, e.session.mirror.doc, ops);
        writePlan(e.session, plan);
        return plan.refs;
      },
      writeNodes: (changes) => env().writeLayers(changes),
      select: (ids) => env().selectMany(ids),
      focus: (ids) => {
        const hits = ids.map((id) => env().scene?.byAddress.get(id)).filter((h): h is NonNullable<typeof h> => !!h);
        if (!hits.length) return;
        const x0 = Math.min(...hits.map((h) => h.bounds.x)), y0 = Math.min(...hits.map((h) => h.bounds.y));
        const x1 = Math.max(...hits.map((h) => h.bounds.x + h.bounds.w)), y1 = Math.max(...hits.map((h) => h.bounds.y + h.bounds.h));
        canvas.current?.fit({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      },
      setPage: (id) => env().setPage(id),
      notify: (message, error) => notify(message, error ? "error" : "info"),
      exportNode: async (id, format, scale) => {
        const e = env(), d = doc();
        const n = d.nodes[id];
        const page = n?.type === "page" ? n.id : pageOf(d, id);
        if (!n || !page || !e.view) throw new Error("Ebene nicht gefunden");
        const ctx: RenderContext = { ...e.view.ctx, doc: d, children: pluginBridge.children(), outline: false };
        if (format === "svg" || format === "pdf") {
          const r = resolveTree(d, id, { children: ctx.children! });
          if (!r) throw new Error("Ebene nicht gefunden");
          return new TextEncoder().encode(exportSvg(d, r, { images: ctx.images }).svg);
        }
        return new Uint8Array(renderToPng(ctx, { pageId: page, nodeId: id, region: { x: 0, y: 0, width: n.size.x, height: n.size.y }, scale, background: null, format }));
      },
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const runRef = useRef<PluginRun | undefined>(undefined);
  runRef.current = pluginRun?.run;
  const stopPlugin = useCallback(() => { runRef.current?.stop(); }, []);
  useEffect(() => () => runRef.current?.stop(), []);
  const startPlugin = useCallback(async (p: InstalledPlugin, command?: string) => {
    setShowPlugins(false);
    runRef.current?.stop();
    let src;
    try { src = await pluginSource(p, orgId); } catch (e) { notify(`${p.manifest.name}: ${(e as Error).message}`, "error"); return; }
    rememberLast(p.key, command);
    const run: PluginRun = new PluginRun(src, command, pluginBridge, {
      onUi: (ui) => setPluginRun((r) => (r?.run === run ? { ...r, ui } : r)),
      onClose: (message, error) => {
        setPluginRun((r) => (r?.run === run ? undefined : r));
        if (error) { notify(`${p.manifest.name}: ${error.split("\n")[0]}`, "error"); console.error(`[Plugin ${p.manifest.id}]`, error); }
        else if (message) notify(`${p.manifest.name}: ${message}`, "info");
      },
    });
    setPluginRun({ run, key: p.key, ui: run.ui });
  }, [orgId, pluginBridge]);
  const rerunPlugin = useCallback(() => {
    const last = lastPlugin();
    const p = last && plugins.find((x) => x.key === last.key);
    if (p) void startPlugin(p, last.command); else notify("Noch kein Plugin gestartet", "info");
  }, [plugins, startPlugin]);
  // Ereignisse für das laufende Plugin
  useEffect(() => { pluginRun?.run.emit("selectionchange", pluginBridge.selection()); }, [selection]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { pluginRun?.run.emit("pagechange", pageId); }, [pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const r = pluginRun?.run;
    if (!r) return;
    const t = setTimeout(() => r.emit("documentchange"), 150);
    return () => clearTimeout(t);
  }, [live?.doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const pluginMenu = (): MenuEntry => ({
    label: "Plugins", items: [
      ...plugins.map((p): MenuEntry => (p.manifest.menu?.length
        ? { label: p.manifest.name, items: p.manifest.menu.map((m) => ({ label: m.name, onClick: () => void startPlugin(p, m.command) })) }
        : { label: p.manifest.name, onClick: () => void startPlugin(p) })),
      plugins.length > 0 && "-",
      item("plugins.rerun"),
      pluginRun && { label: `„${pluginRun.run.manifest.name}“ beenden`, onClick: stopPlugin },
      item("plugins.manage", "Plugins verwalten …"),
    ],
  });
  const pluginMenuRef = useRef(pluginMenu);
  pluginMenuRef.current = pluginMenu;

  const commandRef = useRef<Record<string, (() => void) | undefined>>({});
  /** letzte Deckkraft-Ziffer (zwei Ziffern kurz nacheinander = genauer Wert) */
  const opacityDigit = useRef<{ digit: number; at: number } | undefined>(undefined);
  const lastFrame = useRef<{ id: string; view: PageView } | undefined>(undefined);
  /** N/⇧N: oberste Frames der Seite in Leserichtung, ins Bild holen (Auswahl bleibt) */
  const stepFrame = (dir: 1 | -1) => {
    const tops = (scene?.hits ?? []).filter((h) => h.depth === 0 && h.node.visible && ["frame", "component", "component-set", "section", "instance"].includes(h.node.type));
    if (!tops.length) return;
    const items = tops.map((h) => ({ id: h.address, bounds: h.bounds }));
    const order = frameOrder(items);
    const selTop = selected ? scene?.byAddress.get(selected)?.topAddress : undefined;
    // zuletzt angesprungener Frame zählt, solange der Ausschnitt seitdem unverändert ist (kleine Frames neben großen)
    const vis = canvas.current?.visible();
    const v = viewStore.get(), lf = lastFrame.current;
    const same = lf && lf.view.x === v.x && lf.view.y === v.y && lf.view.zoom === v.zoom && items.some((i) => i.id === lf.id);
    const cur = !selTop && same ? lf.id : currentFrame(items, vis, selTop, 0.25);
    const next = stepIn(order, cur, dir);
    const h = next ? scene?.byAddress.get(next) : undefined;
    if (!h) return;
    canvas.current?.fit(h.bounds);
    lastFrame.current = { id: next!, view: { ...viewStore.get() } };
  };
  /** Seite ↑/↓ (Trenner werden übersprungen) */
  const stepPageBy = (dir: 1 | -1) => { const next = stepPage(pages, pageId, dir); if (next && next !== pageId) setPage(next); };
  /** Ebenen gleicher Ebene wie die Auswahl (Reihenfolge = Stapel, unten zuerst) */
  const siblingIds = () => {
    const cur = live?.doc ?? loaded?.doc;
    if (!cur || !pageId) return [];
    const first = selection[0]?.split(";")[0];
    const parent = first && cur.nodes[first]?.parentId ? cur.nodes[first]!.parentId! : pageId;
    return (live?.children.get(parent) ?? loaded?.children.get(parent) ?? []).filter((n) => n.visible).map((n) => n.id);
  };
  {
    const cur = session?.mirror.doc;
    const ids = editTargets();
    const single = ids.length === 1 && cur ? cur.nodes[ids[0]!] : undefined;
    const has = ids.length > 0;
    const anySel = !!selected;
    // auch für Instanzen in Instanzen (Auswahl als Adresse „Instanz;Pfad“), wie Figma
    const selNode = single ?? (cur && selected?.includes(";") && selection.length <= 1 ? findByAddress(cur, selected)?.node : undefined);
    const instMain = selNode?.type === "instance" && selNode.component ? selNode.component.componentId : undefined;
    const textIds = ids.filter((id) => cur?.nodes[id]?.type === "text");
    const e = editing;
    /** sichtbare, nicht gesperrte Kinder der gewählten Ebenen (auch Ebenen in Instanzen) */
    const childAddresses = (list: string[]) => list.flatMap((a) => scene?.byAddress.get(a)?.resolved.children.map((c) => c.address) ?? [])
      .filter((a) => { const h = scene?.byAddress.get(a); return !!h && !h.node.locked; });
    commandRef.current = {
      "edit.undo": e ? () => session!.undo.undo() : undefined,
      "edit.redo": e ? () => session!.undo.redo() : undefined,
      "edit.pasteReplace": e ? () => void pasteReplace() : undefined,
      "edit.copyProps": e && has ? copyProperties : undefined,
      "edit.pasteProps": e && has ? pasteProperties : undefined,
      "edit.duplicate": e && has ? () => {
        const nodes = ids.filter((id) => !cur!.nodes[id]!.locked);
        const ld = lastDup.current;
        const repeat = ld && ld.copies.length === nodes.length && ld.copies.every((c) => nodes.includes(c)) ? ld : undefined;
        const src = repeat && cur!.nodes[repeat.sources[0]!], cp = repeat && cur!.nodes[repeat.copies[0]!];
        const offset = src && cp && src.parentId === cp.parentId ? { x: cp.transform[4] - src.transform[4], y: cp.transform[5] - src.transform[5] }
          // oberste Frames: wie in Figma rechts daneben an die nächste freie Stelle, nicht deckungsgleich darüber
          : beside(cur!, nodes, live!.children) ?? { x: 0, y: 0 };
        const { nodes: copies, roots } = duplicate(cur!, nodes, live!.children, offset);
        session!.undo.stopCapturing(); insertNodes(session!.ydoc, copies, LOCAL); session!.undo.stopCapturing();
        lastDup.current = { sources: nodes, copies: roots };
        selectMany(roots);
      } : undefined,
      "edit.delete": protoCanvas.deleteLink ?? (e && has ? () => {
        session!.undo.stopCapturing();
        const gone = ids.filter((id) => !cur!.nodes[id]!.locked);
        const before = cur!, kids = live!.children;
        deleteNodes(session!.ydoc, cur!, gone, LOCAL);
        select(undefined);
        void warnDeletedSourcesRef.current(before, kids, gone);
      } : undefined),
      "edit.rename": e && single ? () => {
        setPanel("inspect");
        requestAnimationFrame(() => { const el = document.querySelector<HTMLInputElement>(".panel.right .namefield-row input"); el?.focus(); el?.select(); });
      } : undefined,
      "edit.find": pageId && (live || loaded) ? () => setShowFind(true) : undefined,
      "edit.copyPng": canExport && anySel && view && pageId ? () => void copyAs("png") : undefined,
      "edit.copySvg": canExport && anySel && view && pageId ? () => void copyAs("svg") : undefined,
      "edit.copyCss": (canInspect || canExport) && anySel && view ? () => void copyCss() : undefined,
      // Welle 8.7: Text (gewählte Textebenen), vor den übrigen Befehlen
      ...Object.fromEntries(TEXT_COMMANDS.map((k) => [k, e && textIds.length ? () => runTextCommand(k, textIds) : undefined])),
      "edit.pasteOver": e ? () => void pasteFromMenu.current?.({ over: true }) : undefined,
      "select.next": e && pageId ? () => { const next = siblingStep(siblingIds(), selected?.split(";")[0], 1); if (next) select(next); } : undefined,
      "select.prev": e && pageId ? () => { const next = siblingStep(siblingIds(), selected?.split(";")[0], -1); if (next) select(next); } : undefined,
      "select.invert": e && pageId ? () => selectMany(invertSelection(siblingIds(), selection)) : undefined,
      ...Object.fromEntries(SAME_BY.map(([by]) => [`select.same.${by}`, has && live && pageId ? () => {
        const found = selectSame(cur ?? live.doc, live.children, pageId, ids, by);
        if (found.length) { selectMany(found); notify(`${found.length} Ebene(n) ausgewählt.`, "info"); }
        else notify("Keine passenden Ebenen auf dieser Seite.", "info");
      } : undefined])),
      "edit.editText": e && single?.type === "text" && !single.locked ? () => startTextEdit(single.id)
        : e && (single?.type === "vector" || (single && convertibleToVector(single))) && !single.locked ? () => startVectorEdit(single.id)
        // Text in einer Instanz: wie Doppelklick ins Override-Feld des Inspektors
        : e && !single && selected?.includes(";") && scene?.byAddress.get(selected)?.node.type === "text" ? () => startTextEdit(selected)
        // sonst wie in Figma: ↩ wählt die Kinder der Auswahl (Instanzen: ihre Ebenen)
        : e && selection.length ? () => { const k = childAddresses(selection); if (k.length) selectMany(k); } : undefined,
      "text.detachPath": e && single?.type === "text" && single.text?.path && !single.locked ? () => void applyText(single.id, { textPath: null }) : undefined,
      "edit.palette": () => setPalette(true),
      "insert.image": e ? () => {
        // Kürzel geändert (Welle 6.7): beim ersten Mal sagen, wo der KI-Chat jetzt liegt
        if (!shortcutOverrides()["insert.image"]) {
          let seen = true;
          try { seen = localStorage.getItem(SHORTCUT_NOTE) === "1"; localStorage.setItem(SHORTCUT_NOTE, "1"); } catch { /* ohne Speicher */ }
          if (!seen) notify(`${shortcutLabel("insert.image")} platziert jetzt ein Bild (wie in Figma). Der KI-Chat liegt auf ${shortcutLabel("edit.aiChat")}.`, "info");
        }
        pickImages();
      } : undefined,
      "edit.aiChat": canEdit ? () => setSide((v) => (v === "ai" ? "file" : "ai")) : undefined,
      "select.all": scene ? selectAll : undefined,
      "select.parent": anySel ? () => {
        // Ebene in einer Instanz: Eltern im aufgelösten Baum (eine Ebene höher, bis hin zur Instanz selbst)
        if (selected!.includes(";")) {
          const up = scene?.hits.find((h) => h.resolved.children.some((c) => c.address === selected));
          if (up) { select(up.address); return; }
        }
        const id = selected!.split(";")[0]!;
        const pid = (live?.doc ?? loaded?.doc)?.nodes[id]?.parentId;
        const pn = pid ? (live?.doc ?? loaded?.doc)?.nodes[pid] : undefined;
        if (pn && pn.type !== "page") select(pid!);
      } : undefined,
      "select.children": e && single ? () => { const k = live!.children.get(single.id)?.map((n) => n.id) ?? []; if (k.length) selectMany(k); } : undefined,
      "arrange.group": e && has ? () => writeLayers(wrapSelection(cur!, ids, live!.children, "group", worldOf, boundsOf)) : undefined,
      "arrange.frame": e && has ? () => writeLayers(wrapSelection(cur!, ids, live!.children, "frame", worldOf, boundsOf)) : undefined,
      "arrange.section": e && has ? () => writeLayers(wrapSelection(cur!, ids, live!.children, "section", worldOf, boundsOf)) : undefined,
      "arrange.resizeToFit": e && has ? () => writeLayers(resizeToFit(cur!, ids, live!.children)) : undefined,
      "arrange.scale": e && has ? () => void scaleSelection(ids) : undefined,
      "edit.eyedropper": e && has && "EyeDropper" in window ? () => void eyedropper(ids) : undefined,
      "arrange.ungroup": e && has ? () => writeLayers(ungroup(cur!, ids, live!.children, worldOf)) : undefined,
      "arrange.front": e && has ? () => writeLayers(reorder(cur!, ids, live!.children, "front")) : undefined,
      "arrange.forward": e && has ? () => writeLayers(reorder(cur!, ids, live!.children, "forward")) : undefined,
      "arrange.backward": e && has ? () => writeLayers(reorder(cur!, ids, live!.children, "backward")) : undefined,
      "arrange.back": e && has ? () => writeLayers(reorder(cur!, ids, live!.children, "back")) : undefined,
      "arrange.hide": e && has ? () => writeLayers(toggleVisible(cur!, ids)) : undefined,
      "arrange.lock": e && has ? () => writeLayers(toggleLocked(cur!, ids)) : undefined,
      "arrange.autolayout": e && has ? () => void runPalette({ kind: "autolayout" }) : undefined,
      "arrange.removeAutolayout": e && ids.some((id) => cur!.nodes[id]?.autoLayout) ? () => writeLayers(Object.fromEntries(ids.filter((id) => cur!.nodes[id]?.autoLayout && !cur!.nodes[id]!.locked).map((id) => [id, { autoLayout: undefined }]))) : undefined,
      "arrange.flipH": e && has ? () => writeLayers(flipNodes(cur!, ids, "horizontal", worldOf)) : undefined,
      "arrange.flipV": e && has ? () => writeLayers(flipNodes(cur!, ids, "vertical", worldOf)) : undefined,
      // wie der Knopf im Abschnitt „Position“ (Figma UI3): jede Ebene um ihre Mitte, im Sinn des Felds „Drehung“
      ...Object.fromEntries(ROTATE_COMMANDS.map(([id, deg]) => [id, e && has ? () => writeLayers(Object.fromEntries(ids.flatMap((x) => { const n = cur!.nodes[x]; return n && !n.locked ? [[x, { transform: withRotation(n.transform, n.size, normalizeDeg(rotationOf(n.transform) + deg)) }]] : []; }))) : undefined])),
      "arrange.hideOthers": e && has && pageId ? () => writeLayers(hideOthersPatch(cur!, (live!.children.get(pageId) ?? []).map((n) => n.id), selection)) : undefined,
      "arrange.roundPixels": e && has ? () => {
        // Auswahl samt Inhalt (ohne Instanz-Innenleben); ein Schritt
        const patch: Record<string, Partial<Node>> = {};
        const walk = (id: string) => { const n = cur!.nodes[id]; if (!n || n.locked) return; const p = roundedPatch(n); if (p) patch[id] = p; if (n.type !== "instance") for (const k of live!.children.get(id) ?? []) walk(k.id); };
        for (const id of ids) walk(id);
        if (Object.keys(patch).length) writeLayers(patch); else notify("Schon auf ganzen Pixeln.", "info");
      } : undefined,
      ...Object.fromEntries((["x", "y"] as const).map((axis) => [axis === "x" ? "arrange.packH" : "arrange.packV", e && ids.length > 1 ? () => {
        const items = ids.flatMap((id) => { const h = scene?.byAddress.get(id); return h && !cur!.nodes[id]!.locked ? [{ id, bounds: h.bounds, world: h.world }] : []; });
        writeLayers(Object.fromEntries(packOffsets(items, axis).map((o) => { const it = items.find((i) => i.id === o.id)!; return [o.id, { transform: movedTransform(cur!.nodes[o.id]!.transform, it.world, o.dx, o.dy) }]; })));
      } : undefined])),
      ...Object.fromEntries((["left", "hcenter", "right", "top", "vcenter", "bottom", "horizontal", "vertical", "tidy"] as const).map((op) => [`align.${op}`, e && has ? () => arrange(op) : undefined])),
      ...Object.fromEntries((["union", "subtract", "intersect", "exclude", "flatten", "outline", "mask"] as const).map((op) => [`shape.${op}`, e && has ? () => shapeAction(op) : undefined])),
      "frame.landscape": e && single?.device ? rotateDevice : undefined,
      // Gestaltung (Welle 8.7); nach dem Cursor-Chat einsortiert (siehe unten), damit „/“ dort bleibt
      ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => [`style.opacity.${d}`, e && has ? () => {
        const now = performance.now();
        const opacity = opacityFromDigit(d, opacityDigit.current, now);
        // zweite Ziffer: denselben Schritt fortsetzen (kein eigener Rückgängig-Schritt)
        if (!opacityDigit.current || now - opacityDigit.current.at > 600) session!.undo.stopCapturing();
        opacityDigit.current = opacityDigit.current && now - opacityDigit.current.at <= 600 ? undefined : { digit: d, at: now };
        updateNodes(session!.ydoc, Object.fromEntries(ids.filter((id) => !cur!.nodes[id]!.locked).map((id) => [id, { opacity }])), LOCAL);
      } : undefined])),
      ...Object.fromEntries((["frame", "section", "slice", "rectangle", "ellipse", "line", "arrow", "polygon", "star", "text", "pen", "pencil", "hand", "scale"] as const).map((t) => [`tool.${t}`, e ? () => { setTool(t); setDraft(undefined); } : undefined])),
      "insert.pattern": e && pageId ? () => setShowPatterns(true) : undefined,
      "insert.spec": e && pageId ? () => specLayers.create([{}], undefined, true) : undefined,
      "file.importMarkdown": e && pageId ? () => void specLayers.pickAndImport() : undefined,
      "component.create": e && has ? () => componentAction({ kind: "create" }) : undefined,
      "component.createMultiple": e && ids.length > 1 ? () => componentAction({ kind: "create-multiple" }) : undefined,
      "component.detach": e && has ? () => componentAction({ kind: "detach" }) : undefined,
      "component.main": instMain ? () => componentAction({ kind: "main", componentId: instMain }) : undefined,
      "component.variants": e && ids.length > 1 ? () => componentAction({ kind: "variants" }) : undefined,
      "view.flowMap": view && pageId ? () => setShowFlow(true) : undefined,
      "view.nextFrame": view && pageId ? () => stepFrame(1) : undefined,
      "view.prevFrame": view && pageId ? () => stepFrame(-1) : undefined,
      "view.nextPage": pages.length > 1 ? () => stepPageBy(1) : undefined,
      "view.prevPage": pages.length > 1 ? () => stepPageBy(-1) : undefined,
      "view.cursorChat": pageId ? () => {
        const c = myCursor();
        if (c && c.pageId === pageId) { setChatAt({ x: c.x, y: c.y }); return; }
        const r = canvas.current?.visible();
        if (r) setChatAt({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
      } : undefined,
      "view.present": view && pageId ? () => { const top = selected && view ? topFrameOf(view.doc, selected.split(";")[0]!) : undefined; setPlaying(top ? { start: top } : {}); } : undefined,
      // Welle 12.5: Präsentation in einem eigenen Tab (Prototyp-Link ab dem Bildschirm der Auswahl)
      "view.presentNewTab": view && pageId ? () => { const top = selected && view ? topFrameOf(view.doc, selected.split(";")[0]!) : undefined; window.open(prototypeLink(pageId, top), "_blank", "noopener"); } : undefined,
      "view.breakpoints": view && anySel ? () => {
        const id = selected!.split(";")[0]!; const n = view.doc.nodes[id];
        const target = n && ["frame", "component", "instance"].includes(n.type) ? n.id : topFrameOf(view.doc, id);
        if (target) { setLangView(undefined); setDataView(undefined); setBreakpoints(target); }
      } : undefined,
      "view.shortcuts": () => setShowShortcuts(true),
      "view.fitSelection": anySel ? () => { canvas.current?.fitSelection(); } : undefined,
      "view.outline": view && pageId ? () => setOutlineView((v) => !v) : undefined,
      "view.hideUi": () => setHideUi((v) => !v),
      "view.collapseLayers": side === "file" && pageId ? () => setCollapseLayers((n) => n + 1) : undefined,
      "view.rulers": toggleRulers,
      "view.grids": toggleGrids,
      "view.minimap": view && pageId ? toggleMinimap : undefined,
      "view.mirror": view && user ? () => setShowMirror(true) : undefined,
      "view.bookmark": view && pageId ? () => void addBookmarkHere() : undefined,
      ...Object.fromEntries(bookmarks.map((b) => [`bookmark:${b.id}`, () => goBookmark(b)])),
      ...Object.fromEntries(canEdit ? agents.map((a) => [`agent:${a.id}`, () => { setAgentId(a.id); setSide("ai"); }]) : []),
      "view.pixelGrid": togglePixelGrid,
      "view.pixelPreview": () => setPixelPreview(pixelPreview ? 0 : 2),
      "plugins.manage": () => setShowPlugins(true),
      "plugins.rerun": rerunPlugin,
      ...Object.fromEntries(plugins.flatMap((p) => (p.manifest.menu?.length ? p.manifest.menu.map((m) => [`plugin:${p.key}:${m.command}`, () => void startPlugin(p, m.command)]) : [[`plugin:${p.key}`, () => void startPlugin(p)]]))),
      "view.theme": () => setThemePref(isDark() ? "light" : "dark"),
      "view.devices": view && pageId ? () => setShowDevices((v) => !v) : undefined,
      "mode.design": () => setMode("design"),
      "mode.prototype": () => setMode("prototype"),
      "proto.timeline": view && pageId ? () => { setMode("prototype"); motionTl.setOpen((v) => !v); } : undefined,
      ...(editing && aiStatus.enabled ? { "proto.suggest": () => void suggestInteractions() } : {}),
      "mode.checks": () => setMode("checks"),
      "mode.code": () => setMode("code"),
      "file.saveVersion": e ? () => document.querySelector<HTMLButtonElement>('button[name="save-version"]')?.click() : undefined,
      "file.versions": user ? () => showVersions() : undefined,
      ...(user ? { "file.branches": () => setShowBranches(true) } : {}),
      "file.variables": () => setShowVars(true),
      "file.libraries": () => setShowLibs(true),
      "file.importReport": hasImportReport(importReport) ? () => setShowReport(true) : undefined,
      "file.export": canExport ? () => setShowExport(true) : undefined,
      "file.exportFramesPdf": canExport && pageId ? () => setShowFramesPdf(true) : undefined,
      "file.exportAnimation": canExport && pageId ? () => setShowMotionExport(true) : undefined,
      "file.styles": () => setShowStyles({}),
      // nach „/“ (Cursor-Chat): ⇧7 der deutschen Tastatur bleibt der Chat, ⇧/ entfernt die Kontur
      "style.swapFillStroke": e && has ? () => writeLayers(Object.fromEntries(ids.filter((id) => !cur!.nodes[id]!.locked).map((id) => [id, swapFillStroke(cur!.nodes[id]!)]))) : undefined,
      "style.removeFill": e && has ? () => writeLayers(Object.fromEntries(ids.filter((id) => !cur!.nodes[id]!.locked && cur!.nodes[id]!.fills.length).map((id) => [id, { fills: [] }]))) : undefined,
      "style.removeStroke": e && has ? () => writeLayers(Object.fromEntries(ids.filter((id) => !cur!.nodes[id]!.locked && cur!.nodes[id]!.stroke?.paints.length).map((id) => [id, { stroke: undefined }]))) : undefined,
    };
  }
  // ein Listener für alle Befehle; Tasten in Eingabefeldern, Dialogen und beim Textbearbeiten bleiben dort
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest("[role=dialog], [role=menu]"))) return;
      if (typingTarget(e.target)) return;
      // im Seitenpanel nur Befehle für die ganze Ansicht (Modus, Übersicht, Präsentieren) und – wie in Figma – Rückgängig/Wiederholen,
      // nichts an der Auswahl
      const inDock = e.target instanceof Element && !!e.target.closest(".dock-panel");
      for (const [id, run] of Object.entries(commandRef.current)) {
        if (inDock && !/^(mode\.|view\.shortcuts|view\.present|edit\.palette$|edit\.undo$|edit\.redo$)/.test(id)) continue;
        // Tab/⇧Tab wählen Geschwister nur, wenn kein Bedienelement den Fokus hat (sonst Tastaturnavigation)
        if ((id === "select.next" || id === "select.prev") && e.target instanceof Element && e.target !== document.body && !e.target.closest(".canvas-wrap")) continue;
        if (run && matches(e, id)) { e.preventDefault(); run(); return; }
      }
    };
    // Eingabefelder halten Tasten meist zurück (stopPropagation) – deshalb vorab in der Capture-Phase:
    // wie in Figma speichert ⌘S auch aus einem Feld (Wert vorher durch Verlassen übernehmen), und Esc in einem
    // einzeiligen Feld der Seitenleisten gibt die Tastatur an die Fläche zurück (nach dem Zurücksetzen durch das Feld)
    const onTyping = (e: KeyboardEvent) => {
      if (!typingTarget(e.target) || (e.target instanceof Element && e.target.closest("[role=dialog], [role=menu]"))) return;
      const el = e.target as HTMLElement;
      const save = commandRef.current["file.saveVersion"];
      if (save && matches(e, "file.saveVersion")) { e.preventDefault(); el.blur(); setTimeout(save, 0); return; }
      // wie in Figma: ⌘Z/⇧⌘Z in einem einzeiligen Feld des Inspektors bzw. der Seitenleiste macht die letzte Änderung
      // am Dokument rückgängig (Feld vorher verlassen, damit ein getippter Wert erst übernommen wird)
      if (el instanceof HTMLInputElement && el.closest("aside.panel")) {
        const id = matches(e, "edit.undo") ? "edit.undo" : matches(e, "edit.redo") ? "edit.redo" : undefined;
        const step = id && commandRef.current[id];
        if (step) { e.preventDefault(); e.stopPropagation(); el.blur(); setTimeout(step, 0); return; }
      }
      // Feld zuerst selbst zurücksetzen lassen; spätestens beim Loslassen von Esc (vor der nächsten Taste) verlassen
      if (e.key === "Escape" && el instanceof HTMLInputElement && el.closest("aside.panel")) { escField = el; setTimeout(leaveEsc, 0); }
    };
    let escField: HTMLElement | undefined;
    const leaveEsc = () => { const f = escField; escField = undefined; if (f && document.activeElement === f) f.blur(); };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === "Escape") leaveEsc(); };
    window.addEventListener("keydown", onTyping, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onTyping, true); window.removeEventListener("keyup", onKeyUp, true); window.removeEventListener("keydown", onKey); };
  }, []);
  const run = (id: string) => commandRef.current[id];
  /** Menüeintrag für einen Befehl (ausgegraut, wenn er gerade nicht geht) */
  const item = (id: string, label?: string, extra: Partial<Extract<MenuEntry, { label: string }>> = {}): MenuEntry => {
    const f = run(id);
    return { label: label ?? commandInfo(id)?.label ?? id, command: id, disabled: !f, onClick: () => f?.(), ...extra };
  };

  /** Rechtsklick auf der Fläche: Punkt in Seitenkoordinaten (für „Ebene wählen“); aus der Ebenenliste undefined */
  const ctxPoint = useRef<{ x: number; y: number } | undefined>(undefined);
  /** „Auf Seite verschieben“ (Welle 8.6): an dieselbe Stelle der Zielseite, oben auf den Stapel; ein Schritt */
  const moveToPage = (target: string) => {
    if (!session || !live || !scene) return;
    const doc = session.mirror.doc;
    const chosen = new Set(selection);
    const under = (id: string) => { for (let p = doc.nodes[id]?.parentId, k = 0; p && k < 500; p = doc.nodes[p]?.parentId, k++) if (chosen.has(p)) return true; return false; };
    const roots = selection.filter((a) => !a.includes(";") && doc.nodes[a] && !doc.nodes[a]!.locked && !under(a));
    if (!roots.length) return;
    if (session.paged) { void moveToPagePaged(target, roots); return; }
    let last = (live.children.get(target) ?? []).at(-1)?.position ?? null;
    const patch: Record<string, Partial<Node>> = {};
    for (const id of roots) {
      const h = scene.byAddress.get(id);
      if (!h) continue;
      const position = between(last, null);
      last = position;
      patch[id] = { parentId: target, position, transform: h.world, layoutChild: undefined };
    }
    writeLayers(patch);
    select(undefined);
    const name = pages.find((p) => p.id === target)?.name ?? "Seite";
    notify(`${roots.length === 1 ? "Ebene" : `${roots.length} Ebenen`} auf „${name}“ verschoben.`, "success", { label: "Zur Seite", onClick: () => setPageRef.current(target) });
  };

  /**
   * Seitenweise (docs/19a 3.2): Verschieben läuft als ein Vorgang auf dem Server (atomar über beide Seiten, eigener
   * Rückgängig-Schritt). Verschachtelte Ebenen bekommen vorher ihre Lage auf der Seite (wie oben).
   */
  const moveToPagePaged = async (target: string, roots: string[]) => {
    if (!session || !scene || !pageId) return;
    const from = session.pageOf(roots[0]!) ?? pageId;
    const doc = session.mirror.doc;
    const world: Record<string, Partial<Node>> = {};
    for (const id of roots) {
      const h = scene.byAddress.get(id);
      if (h && doc.nodes[id]!.parentId !== from) world[id] = { transform: h.world, layoutChild: undefined };
    }
    if (Object.keys(world).length) writeLayers(world);
    const comps = roots.filter((id) => doc.nodes[id]!.type === "component" || doc.nodes[id]!.type === "component-set");
    const plain = roots.filter((id) => !comps.includes(id));
    select(undefined);
    try {
      if (plain.length) await session.crossPage({ op: "move", from, to: target, items: plain.map((id) => ({ id, parentId: target })) });
      for (const id of comps) await session.crossPage({ op: "move-component", from, to: target, componentId: id, parentId: target });
      const name = pages.find((p) => p.id === target)?.name ?? "Seite";
      notify(`${roots.length === 1 ? "Ebene" : `${roots.length} Ebenen`} auf „${name}“ verschoben.`, "success", { label: "Zur Seite", onClick: () => setPageRef.current(target) });
    } catch (e) { notify((e as Error).message, "error"); }
  };

  /** Kontextmenü für Ebenen (Fläche und Ebenenliste) */
  const nodeMenu = useCallback((): MenuEntry[] => {
    const doc = live?.doc ?? loaded?.doc;
    if (!doc || !selected) return [];
    const id = selected.split(";")[0]!;
    const n = doc.nodes[id];
    if (!n) return [];
    const inside = selected.includes(";");
    const isTop = !!n.parentId && doc.nodes[n.parentId]?.type === "page";
    const many = selection.length > 1;
    const link = () => { const u = new URL(location.href); u.search = ""; u.searchParams.set("node", selected); void navigator.clipboard.writeText(u.toString()).then(() => notify("Link zur Ebene kopiert")); };
    const dev = n.device ? deviceProfile(n.device.profile) : undefined;
    const devices = editing && !inside && (n.type === "frame" || n.type === "component") && isTop && !many;
    // „Ebene wählen“: alle Ebenen unter dem Zeiger, vorderste zuerst (wie Figma „Select layer“)
    const pt = ctxPoint.current;
    const under = pt && scene ? layersAt(scene.hits, pt.x, pt.y) : [];
    const otherPages = pages.filter((p) => p.id !== pageId && !isPageDivider(p.name));
    return [
      { header: many ? `${selection.length} Ebenen` : n.name || "(ohne Namen)" },
      under.length > 1 && { label: "Ebene wählen", items: under.map((h): MenuEntry => ({ label: `${"\u2002\u2002".repeat(Math.min(h.depth, 6))}${h.node.name || "(ohne Namen)"}`, checked: selection.includes(h.address), onClick: () => select(h.address) })) },
      under.length > 1 && "-",
      editing && !inside && { label: "Kopieren", command: "edit.copy", onClick: () => document.execCommand("copy") },
      editing && !inside && { label: "Ausschneiden", command: "edit.cut", onClick: () => document.execCommand("cut") },
      editing && { label: "Einfügen", command: "edit.paste", onClick: () => void pasteFromMenu.current?.() },
      editing && item("edit.pasteReplace"),
      editing && item("edit.duplicate"),
      editing && item("edit.delete", undefined, { danger: true }),
      "-",
      editing && {
        label: "Anordnen", items: [
          item("arrange.front"), item("arrange.forward"), item("arrange.backward"), item("arrange.back"), "-",
          item("align.left"), item("align.hcenter"), item("align.right"), item("align.top"), item("align.vcenter"), item("align.bottom"), "-",
          item("align.horizontal"), item("align.vertical"), item("align.tidy"), "-",
          item("arrange.packH"), item("arrange.packV"), "-",
          item("arrange.flipH"), item("arrange.flipV"), item("arrange.rotate90"), item("arrange.rotate90cw"), item("arrange.rotate180"), "-",
          item("arrange.scale"), item("arrange.roundPixels"), (n.type === "frame" || n.type === "component" || n.type === "section") && item("arrange.resizeToFit"),
        ],
      },
      editing && !inside && !many && (n.type === "frame" || n.type === "section" || n.type === "group" || n.type === "component") && !n.autoLayout && !n.grid && (live?.children.get(n.id)?.length ?? 0) > 1
        && { label: "Ebenen darin nach Position sortieren", onClick: () => sortLayersByPosition(n.id) },
      editing && !inside && isTop && !!pageId && { label: "Ebenen der Seite nach Position sortieren", onClick: () => sortLayersByPosition(pageId) },
      editing && item("arrange.group"),
      editing && item("arrange.frame"),
      editing && item("arrange.section"),
      editing && (n.type === "group" || n.type === "frame") && !many && item("arrange.ungroup", n.type === "frame" ? "Frame auflösen" : undefined),
      editing && item("arrange.autolayout"),
      editing && !inside && !many && n.type === "text" && n.text?.path && item("text.detachPath"),
      editing && n.autoLayout && !inside && item("arrange.removeAutolayout"),
      editing && !inside && otherPages.length > 0 && { label: "Auf Seite verschieben", items: otherPages.map((p): MenuEntry => ({ label: p.name, onClick: () => moveToPage(p.id) })) },
      editing && {
        label: "Form", items: [item("shape.union"), item("shape.subtract"), item("shape.intersect"), item("shape.exclude"), "-", item("shape.flatten"), item("shape.outline"), item("shape.mask")],
      },
      editing && {
        label: "Komponente", items: [
          item("component.create"), many && item("component.createMultiple"), many && item("component.variants"),
          (inside ? findByAddress(doc, selected)?.node.type === "instance" : n.type === "instance") && item("component.main"), !inside && n.type === "instance" && item("component.detach"),
        ],
      },
      // Welle 10.2: KI-Aktionen für die Auswahl (benennen, übersetzen, umschreiben, kürzen, Leichte Sprache)
      editing && !inside && aiMenu({ enabled: aiStatus.enabled, disabled: !!aiStatus.disabled, busy: !!aiBusy, hasText: !!live && selectionHasText(doc, live.children, selection), run: (a) => void runPalette(a) }),
      devices && {
        label: "Gerät", items: [
          ...(["phone", "tablet", "desktop"] as const).map((g): MenuEntry => ({
            label: DEVICE_GROUP_LABEL[g], items: DEVICE_PROFILES.filter((p) => p.group === g).map((p): MenuEntry => ({
              label: `${p.name} – ${p.width} × ${p.height}`, checked: n.device?.profile === p.id,
              onClick: () => { const next = { ...(n.device ?? {}), profile: p.id }; if (!canRotate(p)) delete next.landscape; onEdit(n.id, { device: next, size: deviceSize(next) }); },
            })),
          })),
          "-",
          dev && canRotate(dev) && item("frame.landscape", n.device?.landscape ? "Hochformat" : "Querformat"),
          n.device && { label: "Kein Gerät", onClick: () => onEdit(n.id, { device: undefined }) },
        ],
      },
      "-",
      editing && !inside && item("arrange.hide", n.visible ? "Ausblenden" : "Einblenden"),
      editing && !inside && isTop && item("arrange.hideOthers"),
      editing && !inside && item("arrange.lock", n.locked ? "Entsperren" : "Sperren"),
      editing && !many && !inside && item("edit.rename"),
      "-",
      item("view.fitSelection"),
      item("select.all"),
      !many && doc.nodes[n.parentId ?? ""]?.type !== "page" && item("select.parent"),
      editing && !many && (live?.children.get(n.id)?.length ?? 0) > 0 && item("select.children"),
      { label: "Gleiche auswählen", items: SAME_BY.map(([by]) => item(`select.same.${by}`, SAME_BY.find((x) => x[0] === by)![1])) },
      "-",
      item("view.present", isTop ? "Ab hier präsentieren" : "Präsentieren"),
      item("view.presentNewTab", isTop ? "Ab hier in neuem Tab präsentieren" : "In neuem Tab präsentieren"),
      item("view.breakpoints"),
      canComment && { label: "Kommentar hier", onClick: () => { const h = scene?.byAddress.get(selected); if (h) { setTool("comment"); setPanel("comments"); setDraft({ x: h.bounds.x + h.bounds.w / 2, y: h.bounds.y + h.bounds.h / 2, nodeAddress: selected, offsetX: h.bounds.w / 2, offsetY: h.bounds.h / 2 }); } } },
      { label: "Kopieren als", items: [item("edit.copyPng"), item("edit.copySvg"), item("edit.copyCss"), "-", { label: "Link zur Ebene", onClick: link },
        { label: "Prototyp-Link ab hier", disabled: !pageId, onClick: () => { const top = topFrameOf(doc, id); const u = prototypeLink(pageId!, top ?? id); void navigator.clipboard.writeText(u).then(() => notify("Prototyp-Link kopiert")); } }] },
      canInspect && { label: "Code ansehen", onClick: () => setMode("code") },
      canInspect && isTop && !many && !inside && (n.type === "frame" || n.type === "component" || n.type === "component-set" || n.type === "section") && {
        label: "Entwickeln", items: [
          ...(["ready", "in_progress", "done"] as const).map((st): MenuEntry => ({ label: DEV_STATUS_LABEL[st], checked: devItems.find((i) => i.nodeId === id)?.status === st, onClick: () => setFrameDev(id, st) })),
          devItems.some((i) => i.nodeId === id && i.status) && "-",
          devItems.some((i) => i.nodeId === id && i.status) && { label: "Status entfernen", onClick: () => setFrameDev(id, null) },
        ],
      },
      canEdit && isTop && !many && !inside && !!pageId && { label: "Als Vorschaubild der Datei", checked: loaded?.meta.cover?.nodeId === id, onClick: () => void setCover({ pageId: pageId!, nodeId: id }) },
    ];
  }, [live, loaded, selected, selection, editing, canComment, canInspect, scene, onEdit, canEdit, pageId, devItems, setFrameDev, pages, aiStatus, aiBusy, runPalette, sortLayersByPosition]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Kontextmenü für die leere Fläche (Welle 8.6 gekürzt, wie Figma): Einfügen, Auswahl, Zoom, Ansicht, Kommentieren,
   * Präsentieren und Plugins. Neu anlegen, Datei, Geräte, Ablaufkarte usw. stehen im Hauptmenü und in der Werkzeugleiste.
   */
  const canvasMenu = useCallback((): MenuEntry[] => {
    const v = viewStore.get();
    return [
      editing && { label: "Einfügen", command: "edit.paste", onClick: () => void pasteFromMenu.current?.() },
      item("select.all"),
      editing && !!pageId && { label: "Ebenen nach Position sortieren", onClick: () => sortLayersByPosition(pageId) },
      "-",
      {
        label: "Zoom", items: [
          { label: "Vergrößern", command: "view.zoomIn", onClick: () => canvas.current?.setZoom(v.zoom * 1.5) },
          { label: "Verkleinern", command: "view.zoomOut", onClick: () => canvas.current?.setZoom(v.zoom / 1.5) },
          { label: "Alles zeigen", command: "view.fitAll", onClick: () => canvas.current?.fit() },
          { label: "Zoom 100 %", command: "view.zoom100", onClick: () => canvas.current?.setZoom(1) },
          "-",
          item("view.nextFrame"), item("view.prevFrame"),
        ],
      },
      {
        label: "Ansicht", items: [
          sceneHasLayoutGrids(scene) && { label: "Layout-Raster", command: "view.grids", checked: showGrids, onClick: toggleGrids },
          { label: "Lineale", command: "view.rulers", checked: showRulers, onClick: toggleRulers },
          { label: "Pixelraster", command: "view.pixelGrid", checked: showPixelGrid, onClick: togglePixelGrid },
          { label: "Pixelvorschau", items: ([[0, "Aus"], [1, "1×"], [2, "2×"]] as const).map(([m, label]) => ({ label, checked: pixelPreview === m, onClick: () => setPixelPreview(m) })) },
          { label: "Umriss-Ansicht", command: "view.outline", checked: outlineView, onClick: () => setOutlineView((x) => !x) },
          { label: "Minimap", command: "view.minimap", checked: showMinimap, onClick: toggleMinimap },
          { label: "Lesezeichen", items: [
            item("view.bookmark", "Ausschnitt merken …"),
            ...(bookmarks.length ? ["-" as const] : []),
            ...[...bookmarks].sort((a, b) => Number(b.pageId === pageId) - Number(a.pageId === pageId)).map((b) => ({ label: b.pageId === pageId ? b.name : `${b.name} (${pages.find((p) => p.id === b.pageId)?.name ?? "Seite fehlt"})`, onClick: () => goBookmark(b) })),
            ...(bookmarks.length ? ["-" as const, { label: "Entfernen", items: bookmarks.map((b) => ({ label: b.name, onClick: () => writeBookmarks(bookmarks.filter((x) => x.id !== b.id)) })) }] : []),
          ] },
          "-",
          { label: "Oberfläche ausblenden", command: "view.hideUi", onClick: () => setHideUi(true) },
        ],
      },
      "-",
      canComment && { label: "Kommentieren", command: "tool.comment", onClick: () => { setTool("comment"); setPanel("comments"); } },
      item("view.present"),
      "-",
      pluginMenuRef.current(),
    ];
  }, [editing, scene, showGrids, toggleGrids, outlineView, canComment, viewStore, showRulers, showPixelGrid, pixelPreview, plugins, pluginRun, showMinimap, bookmarks, pageId, sortLayersByPosition]); // eslint-disable-line react-hooks/exhaustive-deps

  const onCanvasContext = useCallback((address: string | undefined, e: React.MouseEvent) => {
    const r = document.querySelector(".canvas-wrap")?.getBoundingClientRect();
    const v = viewStore.get();
    ctxPoint.current = r ? { x: v.x + (e.clientX - r.left) / v.zoom, y: v.y + (e.clientY - r.top) / v.zoom } : undefined;
    // erst nach dem Wählen (Rechtsklick auf eine neue Ebene) das passende Menü bauen
    requestAnimationFrame(() => openContextMenu(e, vectorMenuRef.current ? vectorMenuRef.current() : address ? nodeMenuRef.current() : canvasMenuRef.current()));
    e.preventDefault();
  }, []);

  const onLayerContext = useCallback((id: string, e: React.MouseEvent) => {
    e.preventDefault();
    ctxPoint.current = undefined;
    if (!selection.includes(id)) select(id);
    requestAnimationFrame(() => openContextMenu(e, nodeMenuRef.current()));
  }, [selection, select]);

  // ---- Seiten (Kontextmenü der Seitenliste) ----
  const pageOps = useMemo(() => {
    if (!session || !live) return undefined;
    const doc = () => session.mirror.doc;
    const pagesNow = () => (live.children.get(doc().rootId) ?? []).filter((n) => n.type === "page" && !n.internal);
    const write = (fn: () => void) => { session.undo.stopCapturing(); session.ydoc.transact(fn, LOCAL); session.undo.stopCapturing(); };
    return {
      /**
       * Neue Seite (Welle 8.6): sofort mit Vorgabenamen anlegen und den Namen direkt in der Liste bearbeiten (wie Figma);
       * `after`: hinter dieser Seite statt am Ende, `divider`: Seitentrenner „---“ (wird nicht geöffnet)
       */
      add: (opts: { after?: string; divider?: boolean } = {}) => {
        const list = pagesNow();
        const used = new Set(list.map((p) => p.name));
        let k = list.filter((p) => !isPageDivider(p.name)).length + 1;
        while (used.has(`Seite ${k}`)) k++;
        const name = opts.divider ? "---" : `Seite ${k}`;
        const all = live.children.get(doc().rootId) ?? [];
        const last = (opts.after ? all.find((n) => n.id === opts.after) : undefined) ?? [...all].reverse().find((n) => !n.internal) ?? all[all.length - 1];
        const next = all[all.indexOf(last!) + 1];
        const page: Node = {
          id: newId(), type: "page", name, parentId: doc().rootId, position: between(last?.position ?? null, next?.position ?? null), visible: true, locked: false, opacity: 1, blendMode: "normal",
          transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false,
        };
        write(() => insertNodes(session.ydoc, [page], LOCAL));
        if (!opts.divider) setTimeout(() => setPageRef.current(page.id), 50);
        // Seitenliste sichtbar: dort benennen; sonst wie bisher per Dialog
        if (sideNow.current === "file") setRenamingPage(page.id);
        else if (!opts.divider) void askText({ title: "Neue Seite", label: "Name", value: name, confirm: "Umbenennen" }).then((v) => { const t = v?.trim(); if (t && t !== name) write(() => updateNodes(session.ydoc, { [page.id]: { name: t } }, LOCAL)); });
      },
      rename: async (id: string) => {
        if (sideNow.current === "file") { setRenamingPage(id); return; }
        const n = doc().nodes[id];
        const name = n && await askText({ title: "Seite umbenennen", label: "Name", value: n.name, confirm: "Umbenennen" });
        if (name && name !== n?.name) write(() => updateNodes(session.ydoc, { [id]: { name } }, LOCAL));
      },
      /** Variablen-Mode der Seite je Collection (leer = Standard); alle Ebenen der Seite erben ihn */
      setMode: (id: string, collectionId: string, modeId: string | undefined) => {
        const cur = { ...(doc().nodes[id]?.variableModes ?? {}) };
        if (modeId) cur[collectionId] = modeId; else delete cur[collectionId];
        write(() => updateNodes(session.ydoc, { [id]: { variableModes: Object.keys(cur).length ? cur : undefined } }, LOCAL));
      },
      duplicate: (id: string) => {
        // seitenweise: neue Seite als eigenes Seiten-Doc auf dem Server (Instanzen behalten ihre Komponenten)
        if (session.paged) {
          void session.crossPage({ op: "duplicate-page", pageId: id }).then((r) => { if (r.pageId) setTimeout(() => setPageRef.current(r.pageId!), 50); }).catch((e: Error) => notify(e.message, "error"));
          return;
        }
        const { nodes, roots } = duplicate(doc(), [id], live.children);
        const root = nodes.find((n) => n.id === roots[0]);
        if (root) root.name = `${root.name} (Kopie)`;
        write(() => insertNodes(session.ydoc, nodes, LOCAL));
        setTimeout(() => setPageRef.current(roots[0]!), 50);
      },
      remove: async (id: string) => {
        const list = pagesNow();
        const n = doc().nodes[id];
        if (!n || list.length < 2) { notify("Die letzte Seite bleibt.", "info"); return; }
        if (!await confirmAction({ title: `Seite „${n.name}“ löschen?`, body: "Alle Ebenen der Seite werden entfernt. ⌘Z holt sie zurück, solange du bearbeitest.", confirm: "Löschen", danger: true })) return;
        if (id === pageId) setPageRef.current(list.find((p) => p.id !== id)!.id);
        if (session.paged) { void session.crossPage({ op: "delete-page", pageId: id }).catch((e: Error) => notify(e.message, "error")); return; }
        write(() => deleteNodes(session.ydoc, doc(), [id], LOCAL));
      },
      renameTo: (id: string, name: string) => { if (name !== doc().nodes[id]?.name) write(() => updateNodes(session.ydoc, { [id]: { name } }, LOCAL)); },
      /** Seite vor oder hinter eine andere ziehen (Position zwischen den Nachbarn, interne Seiten zählen mit) */
      reorder: (id: string, targetId: string, where: "above" | "below") => {
        const all = (live.children.get(doc().rootId) ?? []).filter((n) => n.id !== id);
        const t = all.findIndex((n) => n.id === targetId);
        if (t < 0) return;
        const lo = where === "above" ? all[t - 1]?.position ?? null : all[t]!.position;
        const hi = where === "above" ? all[t]!.position : all[t + 1]?.position ?? null;
        write(() => updateNodes(session.ydoc, { [id]: { position: between(lo, hi) } }, LOCAL));
      },
      move: (id: string, dir: -1 | 1) => {
        // nur sichtbare Seiten zählen: interne (z. B. Bibliothekskopien) dürfen das Verschieben nicht blockieren
        const all = (live.children.get(doc().rootId) ?? []).filter((n) => n.type === "page" && !n.internal);
        const i = all.findIndex((n) => n.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= all.length) return;
        const lo = dir < 0 ? all[j - 1]?.position ?? null : all[j]!.position;
        const hi = dir < 0 ? all[j]!.position : all[j + 1]?.position ?? null;
        write(() => updateNodes(session.ydoc, { [id]: { position: between(lo, hi) } }, LOCAL));
      },
    };
  }, [session, live, pageId]);
  const onPageContext = useCallback((id: string, e: React.MouseEvent) => {
    const link = () => { const u = new URL(location.href); u.search = ""; u.searchParams.set("page", id); void navigator.clipboard.writeText(u.toString()).then(() => notify("Link zur Seite kopiert")); };
    const list = pages;
    const i = list.findIndex((p) => p.id === id);
    openContextMenu(e, [
      id !== pageId && !isPageDivider(list[i]?.name ?? "") && { label: "Öffnen", onClick: () => setPage(id) },
      pageOps && { label: "Neue Seite", onClick: () => pageOps.add({ after: id }) },
      pageOps && { label: "Trenner hinzufügen", onClick: () => pageOps.add({ after: id, divider: true }) },
      pageOps && { label: "Umbenennen …", onClick: () => void pageOps.rename(id) },
      pageOps && { label: "Duplizieren", onClick: () => pageOps.duplicate(id) },
      canEdit && { label: "Als Vorschaubild der Datei", checked: !!loaded?.meta.cover && !loaded.meta.cover.nodeId && loaded.meta.cover.pageId === id, onClick: () => void setCover({ pageId: id }) },
      pageOps && !isPageDivider(list[i]?.name ?? "") && { label: "Ebenen nach Position sortieren", onClick: () => sortLayersByPosition(id) },
      pageOps && { label: "Nach oben", disabled: i <= 0, onClick: () => pageOps.move(id, -1) },
      pageOps && { label: "Nach unten", disabled: i >= list.length - 1, onClick: () => pageOps.move(id, 1) },
      pageOps && modeCollections.length > 0 && (() => {
        const page = (live?.doc ?? loaded?.doc)?.nodes[id];
        const d = live?.doc ?? loaded!.doc;
        // je Collection: Standard (erbt nichts) oder ein fester Mode für alle Ebenen der Seite
        const sub = (c: (typeof modeCollections)[number]) => {
          const cur = page?.variableModes?.[c.id];
          const def = selectableModes(d, c.id).find((m) => m.id === (c.defaultModeId ?? c.modes[0]?.id))?.name;
          return [
            { label: `Standard${def ? ` (${def})` : ""}`, checked: !cur, onClick: () => pageOps.setMode(id, c.id, undefined) },
            "-" as const,
            ...selectableModes(d, c.id).map((m) => ({ label: m.name, checked: cur === m.id, onClick: () => pageOps.setMode(id, c.id, m.id) })),
          ];
        };
        return modeCollections.length === 1
          ? { label: `Variablen-Mode (${modeCollections[0]!.name})`, items: sub(modeCollections[0]!) }
          : { label: "Variablen-Mode", items: modeCollections.map((c) => ({ label: c.name, items: sub(c) })) };
      })(),
      "-",
      { label: "Präsentieren", onClick: () => { if (id !== pageId) setPage(id); setTimeout(() => setPlaying({}), id !== pageId ? 300 : 0); } },
      pageOps && id === pageId && item("insert.pattern", "Muster-Bildschirm einfügen …"),
      { label: "Link zur Seite kopieren", onClick: link },
      "-",
      pageOps && { label: "Seite löschen …", danger: true, disabled: list.length < 2, onClick: () => void pageOps.remove(id) },
      !editing && canEdit && { label: "Bearbeiten, um Seiten zu ändern", onClick: () => void startEditing() },
    ]);
  }, [pages, pageId, pageOps, editing, canEdit, startEditing, modeCollections, live?.doc, loaded, sortLayersByPosition]); // eslint-disable-line react-hooks/exhaustive-deps
  const nodeMenuRef = useRef(nodeMenu); nodeMenuRef.current = nodeMenu;
  const canvasMenuRef = useRef(canvasMenu); canvasMenuRef.current = canvasMenu;
  // Punktbearbeitung: Kontextmenü mit den Befehlen der Vektor-Leiste (Welle 8.4)
  const vectorMenu = (): MenuEntry[] => [{ header: "Punkte bearbeiten" }, ...VECTOR_OPS.map((o) => ({ label: o.label, hint: o.op === "heal" ? "⇧⌫" : undefined, onClick: () => void vectorOp(o.op) })), "-", { label: "Fertig", hint: "Esc", onClick: () => setVecEdit(undefined) }];
  const vectorMenuRef = useRef<(() => MenuEntry[]) | undefined>(undefined); vectorMenuRef.current = vecEdit ? vectorMenu : undefined;

  /**
   * Hauptmenü am Logo (wie Figmas Hauptmenü): Rückweg, Aktionen, die Befehle nach Gruppen (Kürzel und Ausgrauen aus
   * dem Befehlsverzeichnis), das Objektmenü der Auswahl, Plugins, Einstellungen und Hilfe.
   */
  const mainMenu = (): MenuEntry[] => {
    const zoomCommands: Record<string, () => void> = {
      "view.fitAll": () => canvas.current?.fit(), "view.zoom100": () => canvas.current?.setZoom(1),
      "view.zoomIn": () => canvas.current?.setZoom(viewStore.get().zoom * 1.5), "view.zoomOut": () => canvas.current?.setZoom(viewStore.get().zoom / 1.5),
    };
    const checked: Record<string, boolean> = { "view.rulers": showRulers, "view.minimap": showMinimap, "view.grids": showGrids, "view.pixelGrid": showPixelGrid, "view.outline": outlineView };
    const group = (g: (typeof SHORTCUT_COMMANDS)[number]["group"], skip: string[] = []): MenuEntry[] =>
      SHORTCUT_COMMANDS.filter((c) => c.group === g && !c.fixed && !skip.includes(c.id)).map((c) => {
        const own = zoomCommands[c.id];
        return item(c.id, undefined, { ...(c.id in checked ? { checked: checked[c.id]! } : {}), ...(own ? { disabled: false, onClick: own } : {}), ...(c.id === "text.link" ? { hint: `im Text ${shortcutLabel("edit.palette") ?? ""}` } : {}) });
      });
    const opacityIds = SHORTCUT_COMMANDS.filter((c) => c.id.startsWith("style.opacity.")).map((c) => c.id);
    const objectMenu = nodeMenu().filter((e) => !(e && typeof e === "object" && "header" in e));
    const theme: MenuEntry = { label: "Darstellung", items: (["system", "light", "dark"] as const).map((p) => ({ label: THEME_LABEL[p], checked: themePrefNow === p, onClick: () => setThemePref(p) })) };
    const shortcuts: MenuEntry = { label: "Tastaturkürzel …", command: "view.shortcuts", onClick: () => setShowShortcuts(true) };
    return [
      { label: project ? `Zurück zu ${project.name}` : user ? "Alle Dateien" : "Anmelden", icon: <ArrowLeftRegular />, onClick: () => navigate(user ? (project ? `/project/${project.id}` : "/") : "/login") },
      "-",
      editing && item("edit.palette", "Aktionen …", { icon: <SparkleRegular /> }),
      "-",
      { label: "Datei", items: [...group("Datei"), "-", { label: "Schriften …", onClick: () => setShowFonts(true) },
        // vorher im Menü der leeren Fläche (Welle 8.6 gekürzt)
        { label: "Farbprofil", items: (["srgb", "display-p3"] as const).map((p) => ({ label: PROFILE_LABEL[p], checked: (view?.doc.colorProfile ?? "srgb") === p, disabled: !editing, onClick: () => writeColorProfile(p) })) }] },
      { label: "Bearbeiten", items: [
        editing && { label: "Kopieren", command: "edit.copy", disabled: !selected, onClick: () => document.execCommand("copy") },
        editing && { label: "Ausschneiden", command: "edit.cut", disabled: !selected, onClick: () => document.execCommand("cut") },
        editing && { label: "Einfügen", command: "edit.paste", onClick: () => void pasteFromMenu.current?.() },
        "-",
        ...group("Bearbeiten", ["edit.palette"]),
      ] },
      { label: "Ansicht", items: [...group("Ansicht", ["view.theme", "view.shortcuts"]), "-", theme] },
      { label: "Objekt", items: objectMenu.length ? objectMenu : [{ label: "Keine Ebene gewählt", disabled: true }] },
      { label: "Anordnen", items: group("Anordnen") },
      { label: "Gestaltung", items: [...group("Gestaltung", opacityIds), "-", { label: "Deckkraft", items: opacityIds.map((id) => item(id)) }] },
      { label: "Text", items: group("Text") },
      { label: "Auswahl", items: group("Auswahl") },
      { label: "Komponenten", items: group("Komponenten") },
      { label: "Werkzeuge", items: group("Werkzeuge") },
      pluginMenuRef.current(),
      "-",
      // Einstellungen der Arbeitsfläche (Welle 8.8, wie Figma „Preferences“), je Browser
      { label: "Einstellungen", items: [
        { label: "Einrasten", items: [
          { label: "An ganzen Pixeln", checked: prefs.snapPixel, onClick: () => setEditorPrefs({ snapPixel: !prefs.snapPixel }) },
          { label: "An Geometrie (Eltern, Hilfslinien)", checked: prefs.snapGeometry, onClick: () => setEditorPrefs({ snapGeometry: !prefs.snapGeometry }) },
          { label: "An Objekten", checked: prefs.snapObjects, onClick: () => setEditorPrefs({ snapObjects: !prefs.snapObjects }) },
        ] },
        { label: "Werkzeug aktiv lassen", checked: prefs.keepTool, onClick: () => setEditorPrefs({ keepTool: !prefs.keepTool }) },
        { label: "Maße an Objekten", checked: prefs.dimensions, onClick: () => setEditorPrefs({ dimensions: !prefs.dimensions }) },
        { label: "Zoom mit dem Mausrad", checked: prefs.wheelZoom, onClick: () => setEditorPrefs({ wheelZoom: !prefs.wheelZoom }) },
        user && { label: `Schrittweite der Pfeiltasten (${prefs.nudge.toLocaleString("de-DE")} / ${prefs.bigNudge.toLocaleString("de-DE")} px) …`, onClick: () => navigate("/settings#bearbeiten") },
        keyboardLayoutMenu(prefs.keyboardLayout, detectedLayout),
        "-",
        theme, shortcuts, user && { label: "Kontoeinstellungen …", onClick: () => navigate("/settings") },
      ] },
      { label: "Hilfe", items: [shortcuts, { label: "Feedback senden …", onClick: () => setShowFeedback(true) }] },
    ];
  };
  const openMainMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} }, mainMenu());
  };

  // Auswahl ohne Ebenen, die es nicht mehr gibt (Undo, Löschen durch andere)
  const liveSelection = useMemo(() => (scene ? selection.filter((a) => scene.byAddress.has(a)) : selection), [scene, selection]);
  // „+“-Griff am Komponentenset: Set bzw. Set der gewählten Variante (nur bei einzelner Auswahl)
  const variantSetId = useMemo(() => {
    const d = live?.doc, id = liveSelection.length === 1 ? liveSelection[0] : undefined;
    const n = id && !id.includes(";") ? d?.nodes[id] : undefined;
    if (!d || !n) return undefined;
    if (n.type === "component-set") return n.id;
    return n.type === "component" && n.parentId && d.nodes[n.parentId]?.type === "component-set" ? n.parentId : undefined;
  }, [live, liveSelection]);
  useEffect(() => {
    const n = selected ? live?.doc.nodes[selected] : undefined;
    if (n?.type === "component" && n.parentId) lastVariant.current.set(n.parentId, n.id);
  }, [selected, live]);
  const selectionRoots = useMemo(() => liveSelection.flatMap((a) => { const h = scene?.byAddress.get(a); return h ? [h.resolved] : []; }), [scene, liveSelection]);
  // alle ausgewählten Ebenen für den Export mehrerer Ebenen auf einmal (Welle 14.3)
  const selectionHits = useMemo(() => selection.length > 1 ? selection.flatMap((a) => { const h = scene?.byAddress.get(a); return h ? [h] : []; }) : undefined, [scene, selection]);
  const hit = selected ? scene?.byAddress.get(selected) : undefined;
  const top = hit ? scene?.byAddress.get(hit.topAddress) : undefined;
  // Live-Stand beim Bearbeiten: der Seitenhintergrund lässt sich im Inspektor ohne Auswahl ändern (Welle 7.6)
  const pageNode = pageId ? (versionView?.doc ?? live?.doc ?? loaded?.doc)?.nodes[pageId] : undefined;
  const background = useMemo(() => pageNode?.background ?? { r: 0.96, g: 0.96, b: 0.96, a: 1 }, [pageNode]);
  const pageThreads = threads.filter((t) => t.root.pageId === pageId && (!t.root.resolved || t.root.id === activeThread));
  const openCount = threads.filter((t) => !t.root.resolved).length;
  const project = loaded?.meta.project && typeof loaded.meta.project === "object" ? loaded.meta.project : undefined;

  // Kontext für „Feedback senden“: was gerade offen und gewählt ist
  const fbState = useRef<() => Record<string, unknown>>(() => ({}));
  fbState.current = () => {
    const doc = view?.doc;
    const describe = (a: string) => { const r = doc ? findByAddress(doc, a) : undefined; return { address: a, ...(r ? { name: r.node.name, type: r.node.type } : {}) }; };
    return {
      file: loaded ? { id: loaded.meta.id, name: loaded.meta.name, version: loaded.meta.version, role: loaded.meta.role } : { id: fileId },
      fileId,
      page: pageId ? { id: pageId, name: pageNames.get(pageId) ?? "" } : undefined,
      selection: selection.slice(0, 30).map(describe),
      view: { zoom: Math.round(zoom * 1000) / 1000, visible: canvas.current?.visible() },
      mode: editing ? "bearbeiten" : "ansehen", tool, panel, sync: editing ? syncState : undefined,
      ...(vision !== "normal" ? { vision } : {}), ...(Object.keys(modes).length ? { modes } : {}),
      ...(breakpoints ? { breakpoints } : {}), ...(playing ? { prototype: playing } : {}),
    };
  };
  useEffect(() => setFeedbackSource({ context: () => fbState.current(), snapshot: () => canvas.current?.snapshot() }), []);

  if (error && errorStatus === 404 && user) return <NoAccess fileId={fileId} user={user} />;
  if (error) return <div className="center"><Note intent="error">{error}</Note><Button onClick={() => navigate("/")}>Zur Übersicht</Button></div>;

  // Telefon-Spiegelung: nur der Player mit dem Bildschirm aus dem Editor; Wechsel dort startet ihn neu
  if (mirrorParam) {
    const lead = mirrorLead;
    const name = mirrorShown && view?.doc.nodes[mirrorShown]?.name;
    return (
      <div className="embed-shell mirror-shell">
        {mirrorSession && view && pageId && scene && mirrorShown
          ? <PrototypePlayer key={`${pageId}/${mirrorShown}`} ctx={{ ...view.ctx, outline: false }} pageId={pageId} start={mirrorShown} assetBase={`/api/files/${fileId}`} {...(fonts ? { fonts } : {})} embedded onClose={() => {}}
              bar={<span className="proto-title mirror-status" role="status">{lead ? <>{name ?? "Bildschirm"} <span className="muted">· gespiegelt von {lead.user?.name ?? "Editor"}</span></> : <span className="muted">Editor nicht verbunden – letzter Stand</span>}</span>} />
          : <div className="center"><Spinner label={status || "Lade Spiegelung …"} labelPosition="below" /></div>}
      </div>
    );
  }

  // Eingebettet (iframe in Wiki, Ticket, Präsentation): nur der Player, Schließen startet neu
  if (embedParam) {
    return (
      <div className="embed-shell">
        {playing && view && pageId && !paged.protoLoading
          ? <PrototypePlayer ctx={{ ...view.ctx, outline: false }} pageId={pageId} assetBase={`/api/files/${fileId}`} {...(playing.start ? { start: playing.start } : {})} {...(fonts ? { fonts } : {})} embedded onClose={() => {}} />
          : <div className="center"><Spinner label={status || "Lade Prototyp …"} labelPosition="below" /></div>}
      </div>
    );
  }

  // Werkzeugleiste links: Bereiche der Seitenleiste oben, Werkzeuge des Modus darunter (vorher in der Kopfleiste)
  const pickFrame = () => {
    const id = selected?.split(";")[0];
    const n = id && view ? view.doc.nodes[id] : undefined;
    // gewählter Rahmen selbst, sonst sein oberster Frame
    const target = n && ["frame", "component", "instance"].includes(n.type) ? n.id : id && view ? topFrameOf(view.doc, id) : undefined;
    if (!target) notify("Wähle zuerst einen Frame.", "info");
    return target;
  };
  const toggleSide = (s: SideView) => setSide((cur) => (cur === s ? undefined : s));
  const railTop: RailItem[] = [
    { id: "file", label: "Datei", hint: "Seiten, Ebenen und Assets", icon: <DocumentRegular />, active: side === "file", onClick: () => toggleSide("file") },
    ...(canEdit && !aiStatus.disabled ? [{ id: "ai", label: "KI", hint: withShortcut("KI-Assistent und Agenten", "edit.aiChat"), icon: <ChatSparkleRegular />, active: side === "ai", onClick: () => toggleSide("ai") }] : []),
  ];
  const noView = !view || !pageId;
  const railTools: RailItem[] = [
    ...(inMode("design", "code") ? [{ id: "vars", label: "Variablen", icon: <BracesVariableRegular />, active: showVars, onClick: () => setShowVars((v) => !v) }] : []),
    ...(inMode("design", "code") ? [{ id: "styles", label: "Stile", icon: <PaintBrushRegular />, active: !!showStyles, onClick: () => setShowStyles((v) => (v ? undefined : {})) }] : []),
    ...(inMode("design") ? [{ id: "colors", label: "Farben", hint: "Farbstudio", icon: <ColorFillRegular />, active: showColors, onClick: () => setShowColors((v) => !v) }] : []),
    ...(inMode("design", "code") ? [{ id: "libs", label: "Bibliothek", hint: "Bibliotheken", icon: <LibraryRegular />, active: showLibs, onClick: () => setShowLibs((v) => !v) }] : []),
    ...(inMode("design", "prototype") ? [{ id: "devices", label: "Geräte", hint: "Geräte & Breakpoints: Gerät je Bildschirm, Breakpoints, Mehrbreiten-Ansicht", icon: <PhoneTabletRegular />, active: showDevices, disabled: noView, onClick: () => setShowDevices((v) => !v) }] : []),
    ...(inMode("prototype") && editing && !aiStatus.disabled ? [{ id: "aiLinks", label: "KI-Links", hint: withShortcut(aiStatus.enabled ? "Interaktionen vorschlagen: die KI leitet Verbindungen aus Namen, Knopftexten und Aufbau ab" : "Interaktionen vorschlagen (KI ist nicht eingerichtet)", "proto.suggest"), icon: <SparkleRegular />, active: !!protoSuggest, disabled: noView || !aiStatus.enabled || !!aiBusy, onClick: () => { if (protoSuggest) setProtoSuggest(undefined); else void suggestInteractions(); } }] : []),
    ...(inMode("prototype") ? [{ id: "motion", label: "Motion", hint: withShortcut("Zeitleiste: Keyframe-Animationen der Ebenen im Bildschirm", "proto.timeline"), icon: <TimelineRegular />, active: motionTl.open, disabled: noView || !live, onClick: () => motionTl.setOpen((v) => !v) }] : []),
    ...(inMode("prototype") ? [{ id: "flow", label: "Ablauf", hint: "Ablaufkarte: alle Bildschirme mit ihren Übergängen", icon: <FlowchartRegular />, active: showFlow, disabled: noView, onClick: () => setShowFlow((v) => !v) }] : []),
    ...(inMode("prototype") ? [{ id: "widths", label: "Breiten", hint: "Breakpoints: gewählten Frame in mehreren Breiten zeigen", icon: <PhoneLaptopRegular />, active: !!breakpoints, disabled: noView,
      onClick: () => { if (breakpoints) { setBreakpoints(undefined); return; } const p = pickFrame(); const t = p && view ? (topFrameOf(view.doc, p) ?? p) : p; if (t) { setLangView(undefined); setDataView(undefined); setBreakpoints(t); } } }] : []),
    ...(inMode("prototype", "code") ? [{ id: "data", label: "Daten", hint: "Daten: Datenquellen und Bindungen", icon: <DatabaseRegular />, active: showData || !!dataView, onClick: () => setShowData((v) => !v) }] : []),
    ...(inMode("prototype", "checks") ? [{ id: "tests", label: "Tests", hint: "Usability-Tests: Aufgaben auf dem Prototyp über einen Testlink", icon: <PeopleCheckmarkRegular />, active: showUsability, onClick: () => setShowUsability((v) => !v) }] : []),
    ...(user ? [{ id: "branches", label: "Branches", hint: "Branches: abzweigen, vergleichen, Review und Zusammenführen", icon: <BranchForkRegular />, active: showBranches, onClick: () => setShowBranches((v) => !v) }] : []),
    ...(derivation ? [{ id: "derived", label: "Ableitung", hint: `Abgeleitet von „${derivation.baseName}“: Abweichungen und Abgleich mit der Basis`, icon: <ArrowSyncRegular />, active: showDerived, onClick: () => setShowDerived((v) => !v) }] : []),
    ...(inMode("checks") ? [{ id: "checks", label: "Prüfen", hint: "Prüfungen auf der Zeichenfläche anzeigen", icon: <AccessibilityCheckmarkRegular />, active: checkSel.some((c) => c !== "notes"), menu: (
      <MenuList checkedValues={{ checks: checkSel }} onCheckedValueChange={(_, d) => setChecks(d.checkedItems)}>
        <MenuItemCheckbox name="checks" value="notes">Annotationen und Maße</MenuItemCheckbox>
        <MenuDivider />
        <MenuItemCheckbox name="checks" value="a11y">Barrierefreiheit und Fokusreihenfolge</MenuItemCheckbox>
        <MenuItemCheckbox name="checks" value="l10n">Textlänge bei Übersetzung</MenuItemCheckbox>
        <MenuItemCheckbox name="checks" value="lint">Design-Linter</MenuItemCheckbox>
        <MenuItemCheckbox name="checks" value="platform">Plattform (Apple HIG, Material)</MenuItemCheckbox>
      </MenuList>) }] : []),
    ...(inMode("checks") ? [{ id: "vision", label: "Sehen", hint: "Sehschwächen simulieren", icon: vision === "normal" ? <EyeRegular /> : <EyeTrackingRegular />, active: vision !== "normal", menu: (
      <MenuList checkedValues={{ vision: [vision] }} onCheckedValueChange={(_, d) => setVision(d.checkedItems[0] as Vision)}>
        {(Object.keys(VISION_LABEL) as Vision[]).map((k) => <MenuItemRadio key={k} name="vision" value={k}>{VISION_LABEL[k]}</MenuItemRadio>)}
      </MenuList>) }] : []),
    ...(inMode("design", "prototype", "checks") && modeCollections.length > 0 ? [{ id: "modes", label: "Modes", hint: "Variablen-Modes (z. B. hell/dunkel)", icon: <ColorRegular />, active: Object.keys(modes).length > 0, menu: (
      <MenuList checkedValues={Object.fromEntries(modeCollections.map((c) => [c.id, [modes[c.id] ?? c.defaultModeId ?? c.modes[0]!.id]]))}
        onCheckedValueChange={(_, d) => setModes((m) => ({ ...m, [d.name]: d.checkedItems[0]! }))}>
        {modeCollections.map((c) => (
          <MenuGroup key={c.id}>
            <MenuGroupHeader>{c.name}</MenuGroupHeader>
            {selectableModes(live?.doc ?? loaded!.doc, c.id).map((m) => <MenuItemRadio key={m.id} name={c.id} value={m.id}>{m.name}</MenuItemRadio>)}
          </MenuGroup>
        ))}
        {Object.keys(modes).length > 0 && <><MenuDivider /><MenuItem onClick={() => setModes({})}>Wie in der Datei</MenuItem></>}
      </MenuList>) }] : []),
    ...(loaded && inMode("prototype", "checks") ? [{ id: "lang", label: lang ? lang.toUpperCase() : "Sprache", ...(lang ? { name: `Sprache ${lang.toUpperCase()}` } : {}), hint: lang ? `Sprache: ${(live?.doc ?? loaded.doc).languages?.[lang]?.name ?? lang}` : "Sprachen und Übersetzungen", icon: <LocalLanguageRegular />, active: !!lang, menu: (
      <MenuList checkedValues={{ lang: [lang ?? ""] }} onCheckedValueChange={(_, d) => setLang(d.checkedItems[0] || undefined)}>
        {documentLanguages(live?.doc ?? loaded.doc).length > 0 && (
          <MenuGroup>
            <MenuGroupHeader>Texte zeigen in</MenuGroupHeader>
            <MenuItemRadio name="lang" value="">Wie im Entwurf</MenuItemRadio>
            {documentLanguages(live?.doc ?? loaded.doc).filter((l) => !l.source).map((l) => <MenuItemRadio key={l.code} name="lang" value={l.code}>{l.name} ({l.code})</MenuItemRadio>)}
          </MenuGroup>
        )}
        <MenuDivider />
        <MenuItem disabled={noView} onClick={() => { const t = pickFrame(); if (t) { setBreakpoints(undefined); setDataView(undefined); setLangView(t); } }}>Sprachvorschau des Frames …</MenuItem>
        <MenuItem onClick={() => setShowTranslations({})}>Übersetzungen …</MenuItem>
      </MenuList>) }] : []),
    ...(inMode("design") && sceneHasLayoutGrids(scene) ? [{ id: "grids", label: "Raster", hint: withShortcut(`Layout-Raster ${showGrids ? "ausblenden" : "anzeigen"}`, "view.grids"), icon: <GridRegular />, active: showGrids, onClick: toggleGrids }] : []),
  ];
  const railBottom: RailItem[] = [
    { id: "plugins", label: "Plugins", icon: <PuzzlePieceRegular />, active: showPlugins || !!pluginRun, onClick: () => setShowPlugins((v) => !v) },
    { id: "feedback", label: "Feedback", hint: "Feedback senden", icon: <PersonFeedbackRegular />, onClick: () => setShowFeedback(true) },
  ];

  // Zähler an der Modusleiste (früher an den Reitern im Inspektor): Interaktionen und Befunde der Auswahl
  const modeBadge = (m: SubTab) => {
    if (!hit) return null;
    const c = inspectCounts;
    if (m === "prototype" && c.interactions > 0) return <span className="tab-count neutral" title={`${c.interactions} Interaktion${c.interactions === 1 ? "" : "en"} an der Auswahl`}>{c.interactions}</span>;
    if (m === "checks" && c.problems > 0) return <span className={`tab-count ${c.errors ? "danger" : "warning"}`} title={c.errors ? `${c.errors} Fehler an der Auswahl` : `${c.problems} Warnungen an der Auswahl`}>{c.problems > 999 ? "999+" : c.problems}</span>;
    return null;
  };
  // Rechte Leiste: Inspektor im Arbeitsmodus, darunter in „Entwickeln“ die Übersicht (Aufgaben, Versionen, Tokens, Repo)
  const showInspector = panel !== "comments" && panel !== "versions" && (panel !== "dev" || mode === "code");
  // Ausrichten und Verteilen steht wie in Figma UI3 oben im Abschnitt „Position“ des Inspektors
  const alignBar = editing && liveSelection.some((a) => !a.includes(";"))
    ? <AlignBar count={liveSelection.filter((a) => !a.includes(";")).length} onArrange={arrange} onShape={shapeAction} onMore={(a) => (a === "copyProps" ? copyProperties() : a === "pasteProps" ? pasteProperties() : a === "replace" ? void pasteReplace() : componentAction({ kind: a }))} />
    : undefined;
  const devPanel = loaded && user ? <DevPanel meta={loaded.meta} selected={hit ? { address: hit.address, name: hit.address.includes(";") ? (view?.doc.nodes[hit.address.split(";")[0]!]?.name ?? hit.node.name) : hit.node.name, component: !hit.address.includes(";") && view ? codeTargetOf(view.doc, hit.node) : undefined } : undefined} canDevelop={canInspect} canWrite={canManageLinks}
                refreshKey={rtKey + devRev * 1000} onZoomTo={zoomTo} onFocus={(id, page) => enterFocus(id, page)} onShowVersions={showVersions}
                assets={view && canExport ? <AssetList doc={view.doc} ctx={view.ctx} pages={pages} fileName={loaded.meta.name} selection={hit?.address} wholeFile={wholeFileExport ? { fileId, version: indexVersion, loaded: loadedPageIds(), source: exportSource } : undefined}
                  onSelect={(p, address) => { if (p === pageId) select(address); else { setPage(p); pendingSelect.current = address; } }} /> : undefined}
                top={<ProposalsSection list={proposals} previewId={proposalPreview?.id} previewError={proposalPreview?.error ?? undefined} {...(proposalFindings ? { findings: proposalFindings } : {})} onFinding={(a) => select(a)} canApply={canEdit} busy={proposalBusy}
                  onPreview={previewProposal} onApply={(p) => void applyProposal(p)} onDiscard={(p) => void discardProposal(p)} />} /> : null;
  const usageOf = view ? usageTarget(view.doc, hit?.address) : undefined;
  const inspector = loaded && view ? <InspectPanel undoStep={undoStep}
    {...(usageOf && !versionView ? { usage: <ComponentUsage fileId={fileId} doc={view.doc} componentId={usageOf} partial={partialView} version={indexVersion} pageNames={pageNames} onJump={(id, p) => { if (!p || p === pageId) { select(id); zoomTo(id); } else { setPage(p); pendingSelect.current = id; } }} pageId={pageId} onSelectAll={(ids) => { selectMany(ids); notify(`${ids.length} Instanzen ausgewählt.`, "info"); }} /> } : {})} spec={{ onOpen: specLayers.open, onSave: specLayers.save, onJump: specLayers.jump, canDevelop: canInspect, canWrite: canManageLinks }} {...(editing ? { onBindInstanceNumber: bindInstanceNumber } : {})} sub={mode} onCounts={setInspectCounts} alignBar={alignBar} onCommand={(id) => commandRef.current[id]?.()} onPresent={(start) => setPlaying(start ? { start } : {})} protoFocus={protoCanvas.picked} onOpenVariables={() => setShowVars(true)} onOpenStyles={(focus) => setShowStyles(focus ? { focus } : {})} {...(designLint ? { lintConfig: designLint } : {})} fonts={fonts} {...(selectionHits ? { selectionHits } : {})} {...(editing ? { selectionRoots, onRecolor: recolor, onApplyAll: applyAll, ...(mixed?.size ? { mixed } : {}) } : {})} doc={view!.doc} hit={hit} top={top} canInspect={canInspect} canExport={canExport} ctx={view!.ctx} pageId={pageId ?? ""} fileName={loaded.meta.name} onSelect={select} fileId={fileId} codeInteract={codeInteract} onCodeInteract={(on) => setCodeInteract(on && hit ? hit.address : undefined)} {...(editing ? { onCodeChat, onCodeExtract } : {})} a11y={a11y} onA11yChange={(item, address) => setA11y((m) => { const n = new Map(m); if (item) n.set(address, item); else n.delete(address); return n; })}
                findings={hit && mode === "checks" ? findings.filter((m) => m.address === hit.address).map((m) => ({ kind: m.kind as "error" | "warning", message: m.message! })) : undefined} annotations={annotations} canAnnotate={!!user && canInspect} measuring={!!measureFrom} onStartMeasure={() => setMeasureFrom(selected)} onAnnotationsChanged={() => setAnnRev((r) => r + 1)} onAnnotationCategories={(list) => { if (session) writeAnnotationCategories(session, list); }} onEdit={editing ? onEditInspector : undefined} {...(editing ? { onAssignKeys: assignKeys } : {})} onComponent={editing ? componentAction : undefined} libraryInfo={libraryInfo} {...(editing ? { onLintFix: lintFix } : {})} selectionCount={liveSelection.filter((a) => !a.includes(";")).length}
                  {...(mode === "prototype" && hit && !hit.address.includes(";") && live?.doc.nodes[hit.address] && hit.node.type !== "page" ? { motionSection: <MotionSection key={hit.address} doc={live.doc} node={live.doc.nodes[hit.address]!} time={motionTl.time} readOnly={!editing} onChange={(p) => writeLayers({ [hit.address]: p })} timelineOpen={motionTl.open} onOpenTimeline={() => motionTl.setOpen(true)}
                    count={Math.max(1, liveSelection.filter((a) => !a.includes(";")).length)} onPreset={(p, direction) => writeLayers(Object.fromEntries(liveSelection.filter((a) => !a.includes(";") && live.doc.nodes[a] && live.doc.nodes[a]!.type !== "page").map((a) => [a, { motion: applyPreset(live.doc.nodes[a]!, p, p === "slide-in" ? { direction } : {}) }])))} /> } : {})}
                  editNode={editing && hit ? (hit.address.includes(";") ? hit.node : rangeView(live!.doc.nodes[hit.address])) : undefined}
                  {...(editing && hit && !hit.address.includes(";") && live ? { styleEditing: { styles: sortStyles(Object.values(live.doc.styles ?? {})), editor: (id: string) => <StyleFieldEditor doc={live.doc} id={id} onWrite={writeStyles} fonts={{ families: fontFamilies, fileFamilies, loadFontPreview }} />, onApply: (kind: StyleKind, id: string | undefined) => styleAction(hit.address, kind, { apply: id }), onCreate: (kind: StyleKind) => styleAction(hit.address, kind, { create: true }), onManage: () => setShowStyles({ focus: Object.values(live.doc.nodes[hit.address]?.styleRefs ?? {})[0] }) } } : {})}
                  {...(editing && hit && (hit.address.includes(";") || hit.node.type === "instance") ? { overrides: instanceOverrideInfo(live!.doc, hit.address, resetOverrides, resetOverrideGroups) } : {})}
                  {...(editing && hit?.node.type === "text" && fontFamilies ?  { textEditing: { families: fontFamilies, fallback: fontFallback, fontVariables, fileFamilies, loadPreview: loadFontPreview, ...(hit.address.includes(";") ? {} : { onBindFont: (field: FontField, vid: string | undefined) => bindFontAt(hit.address, field, vid), ...(textEdit ? {} : { previewStep: fontPreviewStep }) }), axes: (st: TextStyle) => fonts?.lib.resolve(st.fontFamily, st.fontStyle, st.fontWeight)?.face.axes ?? [], onChange: (c: TextChange) => { if (hit.address.includes(";")) { instanceText(hit.address, hit.node, c); return; } const range = textRange(hit.address); return applyText(hit.address, range && !c.characters && !c.autoResize && !c.size ? { ...c, range } : c); } } } : {})} /> : null;
  return (
    <div className={hideUi ? "viewer ui-hidden" : "viewer"} style={{ "--left-w": `${side ? leftWidth : 0}px`, "--right-w": `${rightWidth}px` } as React.CSSProperties}>
      {hideUi && <button type="button" className="ui-restore" title={withShortcut("Oberfläche einblenden", "view.hideUi")} onClick={() => setHideUi(false)}>Oberfläche einblenden</button>}
      <header className="topbar">
        <Tooltip content="Hauptmenü" relationship="label">
          <button className="logo main-menu" aria-haspopup="menu" onClick={openMainMenu}><img src="/icon-64.png" alt="" /><ChevronDownRegular className="logo-chevron" /></button>
        </Tooltip>
        <nav className="title" aria-label="Pfad">
          {project && <><button className="crumb" onClick={() => navigate(`/project/${project.id}`)}>{project.name}</button><span className="sep">/</span></>}
          {loaded && canEdit
            ? <FileName name={loaded.meta.name} onRename={async (name) => {
                try { const meta = await api.updateFile(fileId, { name }); setLoaded((l) => l && { ...l, meta: { ...l.meta, name: meta.name } }); }
                catch (e) { notify((e as Error).message, "error"); }
              }} />
            : <strong>{loaded?.meta.name ?? "…"}</strong>}
          {loaded && loaded.meta.version > 1 && (user
            ? <button type="button" className="version-badge ml" title="Versionsverlauf anzeigen" onClick={showVersions}><Badge appearance="tint" size="small">v{loaded.meta.version}</Badge></button>
            : <Badge appearance="tint" size="small" className="ml">v{loaded.meta.version}</Badge>)}
          {branchInfo && (
            <Tooltip relationship="label" content={`Branch von „${branchInfo.mainName}“ – vergleichen, Review, zusammenführen`}>
              <button className="branch-chip" onClick={() => setShowBranches(true)}><BranchForkRegular /> {branchInfo.status === "merged" ? "zusammengeführt" : branchInfo.status === "closed" ? "geschlossen" : branchInfo.status === "review" ? "im Review" : "Branch"}</button>
            </Tooltip>
          )}
          {pageNode && <><span className="sep">/</span><span className="muted">{pageNode.name}</span></>}
        </nav>
        <div className="spacer" />
        <div className="avatars presence">
          <AgentAvatars agents={liveAgents} onFocus={focusAgent} />
          <PresenceAvatars others={others} following={following?.clientId} spotlight={spotlightBy?.clientId} pageNames={pageNames} onFollow={follow} />
          {mine && others.length > 0 && (
            <Tooltip relationship="label" content={spotlight ? "Spotlight beenden" : "Spotlight: alle folgen deiner Ansicht"}>
              <button className={`ghost bare self${spotlight ? " following" : ""}`} style={{ color: mine.color }} aria-pressed={spotlight} onClick={() => { if (!spotlight) stopFollowing(); setSpotlight((v) => !v); }}>
                <Avatar name={mine.user?.name ?? "Gast"} color={mine.color} size={26} title="" />
              </button>
            </Tooltip>
          )}
        </div>
        {fontGaps.length > 0 && (
          <Tooltip relationship="description" content={`Fehlende Schriften: ${fontGaps.map((f) => f.family).join(", ")} – geänderte Texte werden mit Ersatzschrift gesetzt`}>
            <Button size="small" appearance="subtle" className="font-gaps" icon={<TextFontRegular />} onClick={() => setShowFonts(true)}
              aria-label={`${fontGaps.length} ${fontGaps.length === 1 ? "Schrift fehlt" : "Schriften fehlen"}`}>
              <span className="font-gaps-n">{fontGaps.length}</span><span className="topbar-label">{fontGaps.length === 1 ? " Schrift fehlt" : " Schriften fehlen"}</span>
            </Button>
          </Tooltip>
        )}
        {role && <Badge appearance="outline" color="informative" className="role-badge">{ROLE_LABEL[role]}</Badge>}
        {/* gespeichert: nur ein Häkchen (ruhig); Speichern, Offline und Fehler mit Text */}
        {preparing && opening && (
          <Badge appearance="tint" color="informative" className="sync-badge prep-badge" role="status" title="Große Dateien teilt der Server vor dem ersten Bearbeiten auf – das dauert einige Sekunden.">
            <span className="prep-long">Datei wird für das Bearbeiten vorbereitet …</span><span className="prep-short">Wird vorbereitet …</span>
          </Badge>
        )}
        {editing && (syncState === "synced"
          ? <Tooltip content="Alle Änderungen gespeichert" relationship="label"><span className="sync-ok" role="status"><CheckmarkRegular /></span></Tooltip>
          : <Badge appearance="tint" color={syncState === "saving" ? "informative" : "danger"} title={session?.error} className="sync-badge" role="status">
            {syncState === "saving" ? "Speichert …" : syncState === "offline" ? "Offline – wird nachgeholt" : "Fehler"}
          </Badge>)}
        <TabList size="small" className="mode-bar" aria-label="Arbeitsmodus" selectedValue={mode} onTabSelect={(_, d) => setMode(d.value as SubTab)}>
          {MODES.map(([m, label]) => (
            <Tooltip key={m} content={withShortcut(MODE_HINT[m], `mode.${m}`)} relationship="description"><Tab value={m}>{label}{modeBadge(m)}</Tab></Tooltip>
          ))}
        </TabList>
        <Toolbar size="small" aria-label="Werkzeuge" className="tools"
          checkedValues={{ edit: editing ? ["edit"] : [], draw: tool !== "comment" ? [tool] : [], tool: tool === "comment" ? ["comment"] : [] }}>
          {canEdit && (
            <Tooltip content={editing ? "Bearbeiten beenden" : "Bearbeiten (gemeinsam, live)"} relationship="label">
              <ToolbarToggleButton appearance="subtle" name="edit" value="edit" icon={<EditRegular />} aria-pressed={editing} disabled={opening}
                className={editing ? "on" : ""} onClick={() => (editing ? stopEditing() : void startEditing())} />
            </Tooltip>
          )}
          {editing && <SaveVersionButton changed={liveChanged} onSave={saveVersion} />}
          {editing && (
            <Tooltip content={withShortcut("Befehle und KI", "edit.palette")} relationship="label">
              <ToolbarButton appearance="subtle" icon={<SparkleRegular />} onClick={() => setPalette(true)} className={palette ? "on" : ""} />
            </Tooltip>
          )}
          {editing && <ToolbarDivider />}
          {canComment && !editing && (
            <Tooltip content={withShortcut("Kommentieren", "tool.comment")} relationship="label">
              <ToolbarToggleButton appearance="subtle" name="tool" value="comment" icon={<CommentAddRegular />} aria-pressed={tool === "comment"}
                className={tool === "comment" ? "on" : ""}
                onClick={() => { const next = tool === "comment" ? "select" : "comment"; setTool(next); setDraft(undefined); if (next === "comment") setPanel("comments"); }} />
            </Tooltip>
          )}
          <Tooltip content={withShortcut("Präsentieren (Prototyp abspielen)", "view.present")} relationship="label">
            <ToolbarButton appearance="subtle" icon={<PlayRegular />} disabled={!view || !pageId}
              onClick={() => { const top = selected && view ? topFrameOf(view.doc, selected.split(";")[0]!) : undefined; setPlaying(top ? { start: top } : {}); }} />
          </Tooltip>
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Tooltip content="Präsentieren: Optionen" relationship="label">
                <ToolbarButton appearance="subtle" className="present-more" icon={<ChevronDownRegular />} disabled={!view || !pageId} aria-label="Präsentieren: Optionen" />
              </Tooltip>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem secondaryContent={shortcutLabel("view.present")} onClick={() => commandRef.current["view.present"]?.()}>Präsentieren</MenuItem>
                <MenuItem onClick={() => commandRef.current["view.presentNewTab"]?.()}>In neuem Tab präsentieren</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
          <ToolbarDivider />
          <Tooltip content="Verkleinern" relationship="label"><ToolbarButton appearance="subtle" icon={<ZoomOutRegular />} onClick={() => canvas.current?.setZoom(zoom / 1.5)} /></Tooltip>
          <ZoomMenu zoom={zoom} setZoom={(z) => canvas.current?.setZoom(z)}
            command={(id) => (id === "view.fitAll" ? (view && pageId ? () => canvas.current?.fit() : undefined) : id === "view.fitSelection" ? (hit ? () => { canvas.current?.fitSelection(); } : undefined) : commandRef.current[id])} />
          <Tooltip content="Vergrößern" relationship="label"><ToolbarButton appearance="subtle" icon={<ZoomInRegular />} onClick={() => canvas.current?.setZoom(zoom * 1.5)} /></Tooltip>
        </Toolbar>
        {user && !embedParam && <NotificationBell />}
        {user && loaded && <Button appearance="primary" icon={<ShareRegular />} onClick={() => setSharing(true)}
          title={loaded.meta.accessRequests ? `${loaded.meta.accessRequests} offene Zugriffsanfrage(n)` : undefined}>
          Teilen{loaded.meta.accessRequests ? <span className="share-badge" aria-label={`${loaded.meta.accessRequests} offene Zugriffsanfragen`}>{loaded.meta.accessRequests}</span> : null}</Button>}
        {!user && <Button appearance="primary" onClick={() => navigate(`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`)}>Anmelden</Button>}
      </header>
      <ImageUpload.Provider value={editing ? uploadImageFill : undefined}><GradientOnCanvas.Provider value={editing ? gradientCanvas : undefined}><EditGesture.Provider value={editing ? editGesture : undefined}><CropOnCanvas.Provider value={editing ? startCropEdit : undefined}><PatternSources.Provider value={editing ? patternSources : undefined}><WholeFileFrames.Provider value={wholeFrames}><ScrubStepContext.Provider value={editing ? beginScrubStep : undefined}><DockProvider el={dockEl}>
      <div className="body">
        {side && <ResizeHandle className="left-resize" label="Breite der Seiten und Ebenen" side="end" width={leftWidth} panel={LEFT_PANEL} onResize={resizeLeft} room={roomFor(leftWidth)} />}
        <ResizeHandle className="right-resize" label="Breite des Inspektors" side="start" width={rightWidth} panel={RIGHT_PANEL} onResize={resizeRight} room={roomFor(rightWidth)} />
        <ToolRail top={railTop} tools={railTools} bottom={railBottom} toolsLabel={`Werkzeuge: ${MODES.find(([m]) => m === mode)?.[1] ?? ""}`} />
        {side === "ai" ? (
          <aside className="panel left ai-side" aria-label="KI-Assistent">
            {editing
              ? <AiChat embedded fileId={fileId} pageId={pageId} pageName={pages.find((p) => p.id === pageId)?.name} targets={aiTargets}
                  agents={agents} agentId={agentId} onAgentChange={setAgentId} onAgentsChange={setAgents}
                  enabled={aiStatus.enabled} model={aiStatus.model} previewing={aiPreview?.chatId} outcomes={chatOutcomes}
                  onShow={showChatProposal} onApply={async (m) => { if (aiPreview?.chatId !== m.id) await showChatProposal(m); else await applyAi(); }}
                  onDiscard={() => discardAi()} captureSelection={captureForAi} beforeSend={async () => { if (session?.pending) await session.flush(); }} onClose={() => setSide("file")} />
              : <div className="ai-side-idle">
                  <ChatSparkleRegular className="ai-icon" />
                  <h2>KI-Assistent</h2>
                  <p className="muted">Der Assistent baut, ändert und beantwortet Fragen zum Design. Er arbeitet im Bearbeiten-Modus, damit du Vorschläge als Vorschau sehen und anwenden kannst.</p>
                  <Button appearance="primary" icon={<EditRegular />} disabled={opening} onClick={() => void startEditing()}>Bearbeiten starten</Button>
                </div>}
          </aside>
        ) : !side ? <span className="panel-collapsed" />
        : loaded && pageId
          ? <LayersPanel {...(layerEditing ? { editing: layerEditing } : {})} onHover={highlightLayer} collapseSignal={collapseLayers} fresh={freshFile.current} onContext={onLayerContext} onPageContext={onPageContext} {...(pageOps ? { pageEditing: { add: () => pageOps.add(), rename: pageOps.renameTo, reorder: pageOps.reorder, renaming: renamingPage, doneRenaming: () => setRenamingPage(undefined) } } : {})} meta={meta ?? loaded.meta} doc={view!.doc} children={view!.ctx.children ?? live?.children ?? loaded.children} pageId={pageId} onPage={setPage} selected={selected} onSelect={select} onZoomTo={zoomTo}
            assets={<AssetsPanel fileId={fileId} {...(partialView || session?.paged ? { mergeLocal: !partialView, catalog: componentIdx && indexVersion !== undefined ? { index: componentIdx, previewUrl: (id: string) => (!partialView && live?.doc.nodes[id] ? undefined : api.fileIndex.previewUrl(fileId, id, componentIdx.version)) } : (componentIdx === null ? null : undefined) } : {})} ck={loaded.ck} ctx={view!.ctx} doc={view!.doc} children={view!.ctx.children ?? live?.children ?? loaded.children} internalPages={internalPages}
              editable={editing && !proposalPreview && !aiPreview} onInsert={placeAsset} onDragAsset={(r) => { dragAsset.current = r; if (!r) setDropHint(undefined); }} rev={libRev} onApplyStyle={(p) => applyStyleTo(p, liveSelection)} onBindVariable={(p) => bindVariableTo(p, liveSelection)} onShow={showComponent} {...(canEdit && !editing && !opening ? { onStartEdit: () => void startEditing() } : {})} />} />
          : <aside className="panel left" />}
        <main className="stage" onWheelCapture={following ? stopFollowing : undefined} onPointerDownCapture={following ? stopFollowing : undefined} {...stageDrag}>
          {(() => {
            const lead = following && presence.find((p) => p.clientId === following.clientId);
            if (lead) return (
              <div className="follow-frame" style={{ color: lead.color }}>
                <span style={{ background: lead.color }}>
                  {following.spotlight ? `${lead.user?.name ?? "Gast"} präsentiert` : `Du folgst ${lead.user?.name ?? "Gast"}`}
                  <button onPointerDown={(e) => e.stopPropagation()} onClick={stopFollowing}>Nicht mehr folgen</button>
                </span>
              </div>
            );
            // mitgekommen, die gefolgte Person ist noch nicht da
            if (following?.since) return (
              <div className="follow-frame" style={{ color: "var(--colorBrandForeground1, #0f6cbd)" }}>
                <span style={{ background: "var(--colorBrandBackground, #0f6cbd)" }}>
                  Warte auf {following.name ?? "die Person, der du folgst"} …
                  <button onPointerDown={(e) => e.stopPropagation()} onClick={stopFollowing}>Nicht mehr folgen</button>
                </span>
              </div>
            );
            if (spotlight && mine) return (
              <div className="follow-frame" style={{ color: mine.color }}>
                <span style={{ background: mine.color }}>
                  Spotlight – {followers === 1 ? "1 Person folgt" : `${followers} Personen folgen`} dir
                  <button onClick={() => setSpotlight(false)}>Beenden</button>
                </span>
              </div>
            );
            return null;
          })()}
          {editing && !hideUi && !playing && vecEdit && <VectorBar onOp={(op) => void vectorOp(op)} onDone={() => setVecEdit(undefined)} />}
          {editing && !hideUi && !playing && !vecEdit && (
            // Werkzeuge beim Bearbeiten schwebend unten in der Mitte (wie in Figma), die Kopfleiste bleibt frei
            <Toolbar size="medium" aria-label="Zeichenwerkzeuge" className="float-tools" onPointerDown={(e) => e.stopPropagation()}
              checkedValues={{ draw: tool !== "comment" ? [tool] : [], tool: tool === "comment" ? ["comment"] : [] }}>
              {/* Gruppen wie in Figma UI3: Verschieben/Hand/Skalieren, Frame/Section/Slice, Formen, Stift/Bleistift (Welle 8.3) */}
              <ToolSplit name="Verschieben, Hand, Skalieren" items={MOVE_TOOLS} current={tool} onPick={pickTool} />
              <ToolSplit name="Frame, Section, Slice" items={FRAME_TOOLS} current={tool} onPick={pickTool} />
              <ToolSplit name="Formen" items={SHAPE_CHOICES} current={tool} onPick={pickTool} extra={<>
                <MenuItem icon={<ImageRegular />} onClick={() => pickImages()}>Bild einfügen …</MenuItem>
                <MenuItem icon={<VideoClipRegular />} onClick={() => pickImages(true)}>Video oder Lottie einfügen …</MenuItem>
              </>} />
              <ToolSplit name="Stift, Bleistift" items={PEN_TOOLS} current={tool} onPick={pickTool} />
              <Tooltip content={withShortcut("Text", "tool.text")} relationship="label">
                <ToolbarToggleButton appearance="subtle" name="draw" value="text" icon={<TextTRegular />} aria-pressed={tool === "text"} className={tool === "text" ? "on" : ""} onClick={() => pickTool("text")} />
              </Tooltip>
              <Tooltip content={withShortcut("Muster-Bildschirm einfügen (Onboarding, Anmelden, Liste …)", "insert.pattern")} relationship="label">
                <ToolbarButton appearance="subtle" icon={<PhoneAddRegular />} disabled={!pageId} onClick={() => setShowPatterns(true)} className={showPatterns ? "on" : ""} />
              </Tooltip>
              <Tooltip content={withShortcut("Spec einfügen (Markdown-Dokument; .md-Dateien lassen sich auch auf die Fläche ziehen)", "insert.spec")} relationship="label">
                <ToolbarButton appearance="subtle" icon={<DocumentTextRegular />} disabled={!pageId} onClick={() => specLayers.create([{}], undefined, true)} />
              </Tooltip>
              {canComment && <ToolbarDivider />}
              {canComment && (
                <Tooltip content={withShortcut("Kommentieren", "tool.comment")} relationship="label">
                  <ToolbarToggleButton appearance="subtle" name="tool" value="comment" icon={<CommentAddRegular />} aria-pressed={tool === "comment"}
                    className={tool === "comment" ? "on" : ""}
                    onClick={() => { const next = tool === "comment" ? "select" : "comment"; setTool(next); setDraft(undefined); if (next === "comment") setPanel("comments"); }} />
                </Tooltip>
              )}
              <ToolbarDivider />
              {/* „Aktionen“ wie in Figma UI3: Befehle suchen und ausführen (Befehlspalette, ⌘K) */}
              <Tooltip content={withShortcut("Aktionen: Befehle suchen und ausführen", "edit.palette")} relationship="description">
                <ToolbarButton appearance="subtle" className="tool-actions" icon={<SparkleRegular />} onClick={() => setPalette(true)}>Aktionen</ToolbarButton>
              </Tooltip>
            </Toolbar>
          )}
          {versionView && (
            <VersionBar version={versionView.info} canWrite={canEdit} canCopy={!!user} onBack={() => void openVersion(undefined)}
              onRestore={() => void versionActions.restore(versionView.info)} onCopy={() => void versionActions.copy(versionView.info)} />
          )}
          {loaded && focus && (
            <FocusBar fileId={fileId} nodeId={focus.split(";")[0]!} name={(live?.doc ?? loaded.doc).nodes[focus.split(";")[0]!]?.name ?? focus} canDevelop={canInspect}
              refreshKey={rtKey} onGo={(i) => enterFocus(i.nodeId, i.pageId)} onLeave={leaveFocus} />
          )}
          {loaded && scene && sceneFitsPage(pageId, scenePageId) && (!session?.paged || !pageId || session.hasPage(pageId))
            ? (
              <CanvasView ref={canvas} ck={loaded.ck} scene={focused ?? scene} background={background} selected={selected} deepSelect={mode === "code"} measureHover={mode === "code"} frameStatus={canInspect ? frameStatus : undefined} selection={editing ? liveSelection : undefined} onSelect={onCanvasSelect} onSelectMany={selectMany}
                onViewChange={(v: View) => setZoom((z) => (Math.abs(z - v.zoom) > 1e-4 ? v.zoom : z))} viewStore={viewStore}
                tool={tool} vision={vision} markers={markers} onMarker={(m) => { if (m.address) { select(m.address); setMode("checks"); setPanel("inspect"); } }} layoutGrids={showGrids} rulers={showRulers} pixelGrid={showPixelGrid} pixelPreview={pixelPreview} colorProfile={view?.doc.colorProfile} pageGuides={pageId ? view?.doc.nodes[pageId]?.guides : undefined}
                onGuides={editing && pageId ? (list) => { if (!session) return; session.undo.stopCapturing(); setNodeFields(session.ydoc, pageId, { guides: list.length ? list : undefined }, LOCAL); session.undo.stopCapturing(); } : undefined}
                fitKey={pageId} restoreView={restoreView} prefs={prefs} editable={editing && !textEdit && !proposalPreview && !aiPreview} onMove={onMove} onResize={onResize} onRotate={onRotate} onCreate={onCreate} onPen={onPen}
                onPointer={(p) => sendCursor(p && pageId ? { pageId, ...p } : null)} onEditText={(id) => { if (!specLayers.open(id)) startTextEdit(id); }} onEditVector={startVectorEdit} vectorEdit={vectorEditProp} onVectorEdit={onVectorEdit} gradientEdit={gradientEditProp} onGradientEdit={onGradientEdit} cropEdit={cropEditProp} onCropEdit={onCropEdit} arcEdit={arcEditProp} onArcEdit={onArcEdit} {...textOnPath} radiusEdit={radiusEditProp} onRadius={onRadius} spacingEdit={spacingEditProp} onSpacing={onSpacing} onReorder={onReorder} alEdit={alEditProp} onAlEdit={onAlEdit} dropLine={dropLine} onPlace={(x, y, h) => { setDraft({ x, y, nodeAddress: h?.address, ...anchorOffset(x, y, h?.bounds) }); setActiveThread(undefined); }}
                onContext={textEdit ? undefined : onCanvasContext}
                {...(allLinks ? { links: allLinks } : {})} {...protoCanvas.canvasProps} {...(mode === "prototype" && editing && !textEdit && !proposalPreview && !aiPreview ? { onLink } : {})}>
                {textEdit && live && fonts && (() => {
                  const h = scene.byAddress.get(textEdit);
                  // Text in einer Instanz: aufgelöste Ebene (mit Overrides und abgeleiteter Größe)
                  const n = textEdit.includes(";") ? h?.node : live.doc.nodes[textEdit];
                  if (!h || !n?.text) return null;
                  const face = fonts.lib.resolve(n.text.style.fontFamily, n.text.style.fontStyle, n.text.style.fontWeight);
                  return <TextEditor key={textEdit} store={viewStore} world={h.world} node={n} lineHeight={face ? lineHeightPx(n.text.style, face.face.font) : n.text.style.fontSize * 1.2} lib={fonts.lib}
                    onChange={(c) => textInput(textEdit, c)} onDone={finishTextEdit} onDiscard={() => finishTextEdit(true)} onSelection={setTextSel} onShortcut={onTextShortcut} takeEarly={takeEarly} />;
                })()}
                {specLayers.overlay}
                <CodeLayersOverlay store={viewStore} layers={textEdit ? codeLayers.filter((l) => !textEdit.startsWith(l.address)) : codeLayers} {...(codeInteract ? { interactive: codeInteract } : {})} />
                <DropHintOverlay store={viewStore} hint={dropHint} />
                {editing && !textEdit && tool === "select" && variantSetId && <VariantAddHandle store={viewStore} bounds={scene.byAddress.get(variantSetId)?.bounds} onAdd={() => componentAction({ kind: "variant-add" })} />}
                {showMinimap && !hideUi && <Minimap ck={loaded.ck} scene={focused ?? scene} background={background} store={viewStore} onCenter={(x, y) => canvas.current?.centerOn(x, y)} />}
                <LiveCursors store={viewStore} cursors={cursors} presence={presence} pageId={pageId} self={clientId} />
                {!hideUi && <AgentCursors store={viewStore} agents={liveAgents} pageId={pageId} onFocus={focusAgent} />}
                {chatAt && <CursorChatInput store={viewStore} at={chatAt} color={presence.find((p) => p.clientId === clientId)?.color ?? "#0d99ff"} onText={sendChat} onClose={() => setChatAt(undefined)} />}
                <CommentPins store={viewStore} threads={pageThreads} activeId={activeThread} onOpen={openThread} draft={draft} people={people} boundsOf={commentBounds}
                  unread={unreadThreads} upload={uploadAttachment} onCancelDraft={() => setDraft(undefined)}
                  onSubmitDraft={async (body, mentions, attachments) => {
                    const c = await api.addComment(fileId, { body, mentions, attachments, pageId: pageId!, x: draft!.x, y: draft!.y, ...(draft!.nodeAddress ? { nodeAddress: draft!.nodeAddress } : {}),
                      ...(draft!.nodeAddress && draft!.offsetX !== undefined && draft!.offsetY !== undefined ? { offsetX: draft!.offsetX, offsetY: draft!.offsetY } : {}) });
                    onCommentEvent({ type: "created", comment: c });
                    // wie in Figma bleibt das Kommentar-Werkzeug aktiv (Panel offen, nächster Klick setzt den nächsten Kommentar)
                    setDraft(undefined); setActiveThread(c.id); setParam("comment", c.id);
                  }} />
              </CanvasView>
            )
            : <div className="center"><Spinner label={session?.paged && pageId && !session.hasPage(pageId) ? "Seite wird geladen …" : status} labelPosition="below" /></div>}
          {mode === "prototype" && motionTl.open && live && !playing && (
            <Timeline doc={live.doc} tl={motionTl} selectedIds={liveSelection.filter((a) => !a.includes(";"))} editable={editing && !proposalPreview && !aiPreview} write={(p) => writeLayers(p)} select={select} />
          )}
          {aiPreview && !(aiPreview.chatId && showChat) && (
            <div className="ai-preview" role="region" aria-label="KI-Vorschlag">
              <SparkleRegular className="ai-icon" />
              <div className="ai-text">
                <strong>{aiPreview.title}</strong>
                <span>{aiPreview.summary} <span className="muted">({[aiPreview.counts.created && `${aiPreview.counts.created} neu`, aiPreview.counts.updated && `${aiPreview.counts.updated} geändert`, aiPreview.counts.deleted && `${aiPreview.counts.deleted} gelöscht`].filter(Boolean).join(", ")})</span></span>
              </div>
              <Button appearance="primary" size="small" onClick={() => void applyAi()}>Anwenden</Button>
              <Button size="small" onClick={discardAi}>Verwerfen</Button>
            </div>
          )}
          {aiBusy && !palette && <AiRunBar label={aiBusy} onCancel={cancelAi} />}
          {protoSuggest && mode === "prototype" && (
            <InteractionReview state={protoSuggest} screenName={(id) => live?.doc.nodes[id]?.name ?? id}
              onToggle={(from) => setProtoSuggest((s) => { if (!s) return s; const accepted = new Set(s.accepted); if (!accepted.delete(from)) accepted.add(from); return { ...s, accepted }; })}
              onAll={(on) => setProtoSuggest((s) => s && { ...s, accepted: on ? new Set(s.links.map((l) => l.from)) : new Set() })}
              onFocus={setProtoHot} onApply={applyProtoSuggest} onDiscard={() => setProtoSuggest(undefined)} />
          )}
          {mode === "checks" && (findings.length > 0 || checksRunning || (partialView && checkSel.includes("lint"))) && !playing && (
            <div className="findings-bar" role="region" aria-label="Befunde">
              {/* große Seiten: die Prüfung rechnet in Scheiben – nicht stumm „keine Befunde“ zeigen */}
              {findings.length === 0 && checksRunning && <span role="status">Prüfung läuft …</span>}
              {findings.length > 0 && <>
                <span><strong>{findings.length}</strong> {findings.length === 1 ? "Ebene mit Befund" : "Ebenen mit Befunden"}{findingAt >= 0 ? ` · ${findingAt + 1}/${findings.length}` : ""}</span>
                <Tooltip content="Vorheriger Befund" relationship="label"><Button size="small" appearance="subtle" icon={<ChevronLeftRegular />} onClick={() => stepFinding(-1)} /></Tooltip>
                <Tooltip content="Nächster Befund" relationship="label"><Button size="small" appearance="subtle" icon={<ChevronRightRegular />} onClick={() => stepFinding(1)} /></Tooltip>
              </>}
              {partialView && checkSel.includes("lint") && <Button size="small" appearance="subtle" onClick={() => setShowFileLint(true)}>Ganze Datei prüfen …</Button>}
            </div>
          )}
          {showFileLint && <FileLintDialog fileId={fileId} version={indexVersion} pageNames={pageNames} currentPage={pageId}
            onJump={(id, p) => { setShowFileLint(false); if (!p || p === pageId) { select(id); zoomTo(id); } else { setPage(p); pendingSelect.current = id; } }}
            onClose={() => setShowFileLint(false)} />}
          {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
          {showFeedback && <FeedbackDialog onClose={() => setShowFeedback(false)} />}
          {showMirror && (() => {
            const link = mirrorLink(fileId);
            const phones = presence.filter((p) => p.mirror && p.user?.id === user?.id && p.following === clientId).length;
            return (
              <Modal title="Auf dem Telefon spiegeln" onClose={() => setShowMirror(false)}>
                <div className="mirror-dialog">
                  <QrCode value={link} size={220} label="QR-Code zur Spiegelung" />
                  <p>Mit der Kamera scannen und mit demselben Konto anmelden. Das Telefon zeigt den Bildschirm, den du hier auswählst oder in der Mitte der Ansicht hast – als Prototyp, Änderungen erscheinen sofort.</p>
                  {!reachableFromPhone(link) && <p className="warn">Diese Adresse ({new URL(link).host}) ist nur auf diesem Rechner erreichbar. Moqli über die Netzwerkadresse oder den Server-Namen öffnen, dann passt auch der Code.</p>}
                  <p className="muted" role="status">{phones ? `${phones === 1 ? "Ein Telefon spiegelt" : `${phones} Telefone spiegeln`} diesen Tab.` : "Noch kein Telefon verbunden."}</p>
                  <Button size="small" icon={<LinkRegular />} onClick={() => void navigator.clipboard.writeText(link).then(() => notify("Link zur Spiegelung kopiert."), () => notify(link))}>Link kopieren</Button>
                </div>
              </Modal>
            );
          })()}
          {specLayers.dialog}
          {showPatterns && view && pageId && (
            <PatternDialog platform={guessPlatform((view.ctx.children?.get(pageId) ?? live?.children.get(pageId) ?? []).map((n) => n.device?.profile))}
              onPick={insertPattern} onClose={() => setShowPatterns(false)} />
          )}
          {palette && <CommandPalette open commands={[...SHORTCUT_COMMANDS.filter((c) => c.id !== "edit.palette" && !c.fixed && commandRef.current[c.id]).map((c) => ({ id: c.id, label: c.label, group: c.group, hint: shortcutLabel(c.id) })),
            ...plugins.flatMap((p) => (p.manifest.menu?.length ? p.manifest.menu.map((m) => ({ id: `plugin:${p.key}:${m.command}`, label: `${p.manifest.name}: ${m.name}`, group: "Plugins" })) : [{ id: `plugin:${p.key}`, label: p.manifest.name, group: "Plugins" }])),
            ...bookmarks.map((b) => ({ id: `bookmark:${b.id}`, label: `Lesezeichen: ${b.name}`, group: "Lesezeichen", hint: pages.find((p) => p.id === b.pageId)?.name ?? "" })),
            ...(canEdit && !aiStatus.disabled ? agents.map((a) => ({ id: `agent:${a.id}`, label: `Agent: ${a.icon ? `${a.icon} ` : ""}${a.name}`, group: "KI-Agenten", hint: a.description })) : [])]} selected={aiTargets.length} aiEnabled={aiStatus.enabled} aiDisabled={!!aiStatus.disabled} busy={aiBusy} onCancel={cancelAi} onRun={(a) => void runPalette(a)} onClose={() => setPalette(false)}
            assets={live ? localAssets(live.doc) : partialView && componentIdx ? catalogAssets(componentIdx) : loaded ? localAssets(loaded.doc) : []}
            onAsset={(id: string) => {
              setPalette(false);
              const n = live?.doc.nodes[id];
              if (editing) { if (n) placeAsset({ kind: "local", id, name: n.name }); return; }
              showComponent(id, componentIdx?.groups.flatMap((g) => g.items).find((it) => it.id === id)?.pageId);
            }}
            onManagePlugins={() => { setPalette(false); setShowPlugins(true); }} />}
          <ConnectionHint session={session} />
          {playing && paged.protoLoading && <div className="center" role="status" style={{ position: "fixed", inset: 0, zIndex: 1000, background: "var(--colorNeutralBackground1)" }}><Spinner label="Lade Bildschirme anderer Seiten für den Prototyp …" labelPosition="below" /></div>}
          {playing && view && pageId && !paged.protoLoading && <PrototypePlayer ctx={{ ...view.ctx, outline: false }} pageId={pageId} assetBase={`/api/files/${fileId}`} {...(playing.start ? { start: playing.start } : {})} {...(fonts ? { fonts } : {})} canRecord={canExport} onClose={closePlayer}
            comments={{ threads: threads.filter((t) => t.root.pageId === pageId), ...(canComment ? { onAdd: async (x: number, y: number, nodeAddress: string | undefined, body: string) => { const c = await api.addComment(fileId, { body, pageId, x, y, ...(nodeAddress ? { nodeAddress } : {}) }); onCommentEvent({ type: "created", comment: c }); },
              onReply: async (threadId: string, body: string) => { onCommentEvent({ type: "created", comment: await api.addComment(fileId, { body, threadId }) }); } } : {}) }}
            {...(canInspect && user ? { exportUrl: `/api/files/${fileId}/export/react?${new URLSearchParams({ page: pageId, ...(playing.start ? { start: playing.start } : {}) })}`, codeProjects } : {})} />}
          {pluginRun && <PluginFrame key={pluginRun.key + pluginRun.run.html.length} run={pluginRun.run} ui={pluginRun.ui} onStop={stopPlugin} />}
          {showPlugins && <PluginsDialog orgId={orgId} isAdmin={orgAdmin} plugins={plugins} running={pluginRun?.key} onRun={(p, c) => void startPlugin(p, c)} onChanged={() => setPluginsRev((r) => r + 1)} onClose={() => setShowPlugins(false)} />}
          {loaded && orgId && <FontsDialog open={showFonts} orgId={orgId} isAdmin={orgAdmin} report={fontReport} fonts={fonts} onClose={() => setShowFonts(false)}
            onChanged={() => { fonts?.refresh(); setFontRev((r) => r + 1); }} />}
          {loaded && view && showExport && <FileExportDialog doc={view.doc} ctx={view.ctx} children={view.ctx.children} pages={pages} fileName={loaded.meta.name} onClose={() => setShowExport(false)}
            {...(wholeFileExport ? { wholeFile: { index: exportIdx, loaded: loadedPageIds(), source: exportSource } } : {})}
            onSelect={(p, address) => { if (p === pageId) select(address); else { setPage(p); pendingSelect.current = address; } }} />}
          {loaded && view && showFramesPdf && pageId && <FramesPdfDialog doc={view.doc} ctx={view.ctx} children={view.ctx.children} pages={pages} pageId={pageId} selection={selection} fileName={loaded.meta.name} onClose={() => setShowFramesPdf(false)}
            {...(wholeFileExport ? { wholeFile: { loaded: loadedPageIds(), source: exportSource } } : {})} />}
          {loaded && view && showMotionExport && pageId && <MotionExportDialog doc={view.doc} ctx={view.ctx} children={view.ctx.children} pageId={pageId} selection={selection} onClose={() => setShowMotionExport(false)} />}
          {loaded && showReport && hasImportReport(importReport) && (
            <ImportReportDialog report={importReport} doc={live?.doc ?? loaded.doc} copies={reportCopies} fonts={reportFonts}
              onClose={() => setShowReport(false)}
              onSelect={(p, id) => { if (p === pageId) { select(id); zoomTo(id); } else { setPage(p); pendingSelect.current = id; } }}
              onOpenFonts={() => setShowFonts(true)} onOpenLibraries={() => setShowLibs(true)} onOpenPrototype={() => setMode("prototype")} />
          )}
          {loaded && <LibrariesDialog open={showLibs} fileId={fileId} projectId={loaded.meta.projectId} doc={live?.doc ?? loaded.doc} editable={editing} {...(partialView ? { wholeFile: libraryIdx } : {})} rev={libRev} onClose={() => setShowLibs(false)} actions={libraryActions} onChanged={() => setLibRev((r) => r + 1)} {...(canEdit ? { onStartEdit: () => void startEditing() } : {})} />}
          {showFind && view && pageId && <FindReplace doc={live?.doc ?? view.doc} children={live?.children ?? view.ctx.children} pageId={pageId} pages={pages} selection={selection.filter((a) => !a.includes(";"))} editable={editing}
            {...(partialView ? { remote: (o: FindOptions) => api.fileIndex.search(fileId, o) } : {})}
            {...(session?.paged && editing ? {
              live: {
                loaded: pages.filter((p) => session.hasPage(p.id)).map((p) => p.id),
                find: (o: FindOptions, skip: string[]) => api.liveFind(fileId, o, skip),
                replace: (o: FindOptions, rep: string) => session.serverOp(() => api.liveReplace(fileId, o, rep), (opId) => api.liveReplaceUndo(fileId, opId).then((r) => {
                  notify(r.skipped ? `${r.label}: ${r.nodes} Ebene(n) zurückgesetzt, ${r.skipped} inzwischen geänderte Ebene(n) unverändert gelassen.` : `${r.label}: ${r.nodes} Ebene(n) geändert.`, r.skipped ? "info" : "success");
                  return r;
                })),
              },
              onReplaced: (r: LiveReplaceResult | Error) => (r instanceof Error ? notify(r.message, "error")
                : notify(r.nodes ? `${r.count} Treffer in ${r.nodes} Ebene(n) auf ${r.pages.length} Seite(n) ersetzt.${r.skipped ? ` ${r.skipped} inzwischen geänderte Ebene(n) übersprungen.` : ""} ⌘Z macht es rückgängig.` : "Keine Treffer mehr – nichts ersetzt.", r.nodes ? "success" : "info")),
            } : {})}
            onJump={(id, p) => { setPage(p); pendingSelect.current = id; }}
            onSelect={(ids) => { selectMany(ids); if (ids.length === 1) zoomTo(ids[0]!); }} onClose={() => setShowFind(false)}
            onApply={(ops, message) => { if (!session || !fonts) return; void planLocal(fonts, session.mirror.doc, ops).then((plan) => { writePlan(session, plan); notify(`${message} ⌘Z macht es rückgängig.`, "success"); }).catch((err: Error) => notify(err.message, "error")); }} />}
          {flow && <FlowMapDialog map={flow} thumb={flowThumb}
            onSelect={(id) => { setShowFlow(false); select(id); const h = scene?.byAddress.get(id); if (h) canvas.current?.fit({ x: h.bounds.x - 80, y: h.bounds.y - 80, w: h.bounds.w + 160, h: h.bounds.h + 160 }); }}
            onClose={() => setShowFlow(false)} />}
          {loaded && <StylesDialog open={!!showStyles} {...(showStyles?.focus ? { focus: showStyles.focus } : {})} fontFamilies={fontFamilies} fileFamilies={fileFamilies} loadFontPreview={loadFontPreview} doc={live?.doc ?? loaded.doc} editable={editing} onClose={() => setShowStyles(undefined)} onWrite={writeStyles} {...(canEdit && !opening ? { onStartEdit: () => void startEditing() } : {})} />}
          {loaded && showColors && <ColorStudio doc={live?.doc ?? loaded.doc} editable={editing} onClose={() => setShowColors(false)} onWrite={writeVariables} />}
          {loaded && <VariablesDialog open={showVars} doc={live?.doc ?? loaded.doc} editable={editing} onClose={() => setShowVars(false)} onWrite={writeVariables} onUndo={(redo) => commandRef.current[redo ? "edit.redo" : "edit.undo"]?.()} {...(canEdit && !opening ? { onStartEdit: () => void startEditing() } : {})} />}
          {loaded && showTranslations && <TranslationsDialog doc={live?.doc ?? loaded.doc} editable={editing} {...(partialView ? { allTexts: translationTexts } : {})} initial={showTranslations} onClose={() => setShowTranslations(undefined)} onWrite={writeL10n} />}
          {langView && loaded && view && view.doc.nodes[langView] && (
            <LanguageView ck={loaded.ck} ctx={{ ...view.ctx, textHook: undefined, outline: false }} doc={live?.doc ?? loaded.doc} frameId={langView} background={background} fonts={fonts} onClose={() => setLangView(undefined)}
              onTranslate={(key, l) => setShowTranslations({ ...(key ? { key } : {}), ...(l ? { lang: l } : {}) })} />
          )}
          {showBranches && <BranchDialog fileId={fileId} editable={canEdit || !!loaded?.meta.canBranch} userId={user?.id} onClose={() => setShowBranches(false)} onBranchChanged={setBranchInfo} />}
          {loaded && showUsability && (
            <UsabilityDialog fileId={fileId} doc={loaded.doc} editable={canEdit} onClose={() => setShowUsability(false)}
              selectedFrame={selected ? topFrameOf(loaded.doc, selected.split(";")[0]!) : undefined} />
          )}
          {loaded && view && pageId && showDevices && (
            <Modal title="Geräte & Breakpoints" onClose={() => setShowDevices(false)}>
              <DevicesPanel doc={view.doc} screens={view.ctx.children?.get(pageId) ?? live?.children.get(pageId) ?? loaded.children.get(pageId) ?? []}
                selectedId={selected && view ? topFrameOf(view.doc, selected.split(";")[0]!) : undefined} editable={editing}
                onDevice={(id, device) => { const size = device ? deviceSize(device) : undefined; onEdit(id, { device, ...(size ? { size } : {}) }); }}
                onZoom={(id) => { select(id); zoomTo(id); }}
                onBreakpoints={(id) => { setLangView(undefined); setDataView(undefined); setBreakpoints(id); }}
                onCreateBreakpoints={(points) => { const c = createBreakpointCollection(points, () => `vm:${newId()}`); c.id = `vc:${newId()}`; writeBreakpoint(undefined, { collections: { [c.id]: c } }); notify("Breakpoints angelegt", "success"); }}
                onEditVariables={() => setShowVars(true)}
                onCreateVersion={createVersion}
                onUnlinkVersion={(id) => {
                  if (!session) return;
                  const cur = session.mirror.doc;
                  const rest = screenVersions(cur, id);
                  session.undo.stopCapturing();
                  session.ydoc.transact(() => {
                    setNodeFields(session.ydoc, id, { versionGroup: undefined }, LOCAL);
                    if (rest.length === 1) setNodeFields(session.ydoc, rest[0]!.id, { versionGroup: undefined }, LOCAL);
                  }, LOCAL);
                  session.undo.stopCapturing();
                }} />
            </Modal>
          )}
          {loaded && showData && (
            <DataDialog fileId={fileId} doc={live?.doc ?? loaded.doc} editable={editing}
              selected={selected && !selected.includes(";") ? (live?.doc ?? loaded.doc).nodes[selected] : undefined}
              onBind={bindData} onApply={() => applyData()} onClose={() => setShowData(false)}
              onStress={() => {
                const id = selected?.split(";")[0];
                const n = id && view ? view.doc.nodes[id] : undefined;
                const target = n && ["frame", "component", "instance"].includes(n.type) ? n.id : id && view ? topFrameOf(view.doc, id) : undefined;
                if (!target) { notify("Wähle zuerst einen Frame.", "info"); return; }
                setShowData(false); setBreakpoints(undefined); setLangView(undefined); setDataView(target);
              }} />
          )}
          {dataView && loaded && view && view.doc.nodes[dataView] && (
            <DataView ck={loaded.ck} ctx={{ ...view.ctx, textHook: undefined, outline: false }} doc={live?.doc ?? loaded.doc} frameId={dataView} background={background} fonts={fonts}
              onClose={() => setDataView(undefined)} onData={() => setShowData(true)} />
          )}
          {breakpoints && loaded && view && view.doc.nodes[breakpoints] && (
            <BreakpointView ck={loaded.ck} ctx={view.ctx} doc={view.doc} frameId={breakpoints} background={background} fonts={fonts} onClose={() => setBreakpoints(undefined)} {...(editing ? { onWrite: writeBreakpoint } : {})} />
          )}
        </main>
        <div className="dock" ref={setDockEl} style={{ "--dock-w": `${dockWidth}px` } as React.CSSProperties}>
          <ResizeHandle className="dock-resize" label="Breite des Seitenpanels" side="start" width={dockWidth} panel={DOCK_PANEL} onResize={resizeDock} room={roomFor(dockWidth)} />
        </div>
        <aside className="panel right">
          {/* Eine Reiterebene (wie UI3): der Arbeitsmodus oben bestimmt den Inhalt; Kommentare und die Entwickeln-Übersicht
              außerhalb von „Entwickeln“ kommen als eigenes Panel mit Schließen */}
          {panel === "comments" && <div className="panel-head">
            <h2>Kommentare</h2>{openCount > 0 && <CounterBadge count={openCount} size="small" title={`${openCount} offen`} />}
            <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label="Kommentare schließen" title="Kommentare schließen (zurück zum Inspektor)" onClick={closeComments} />
          </div>}
          {panel === "versions" && <div className="panel-head">
            <h2>Versionsverlauf</h2>
            <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label="Versionsverlauf schließen" title="Schließen (zurück zum Inspektor und zum aktuellen Stand)" onClick={() => { void openVersion(undefined); setPanel("inspect"); }} />
          </div>}
          {panel === "dev" && mode !== "code" && <div className="panel-head">
            <h2>Entwickeln</h2>{openProposals > 0 && <CounterBadge count={openProposals} size="small" color="informative" title={`${openProposals} Vorschläge`} />}
            <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label="Schließen" title="Schließen (zurück zum Inspektor)" onClick={() => setPanel("inspect")} />
          </div>}
          {measureFrom && <div className="pad-s"><Note actions={<Button size="small" onClick={() => setMeasureFrom(undefined)}>Abbrechen</Button>}>Zweite Ebene wählen, um das Maß anzuheften (Esc bricht ab).</Note></div>}
          {mainReturn && (
            <div className="pad-s note-below"><Note intent={mainMissing ? "warning" : "info"} actions={<>
              <Button size="small" appearance="primary" onClick={() => {
                const r = mainReturn;
                const prev = r.earlier.at(-1);
                const up = prev ? { ...prev, earlier: r.earlier.slice(0, -1) } : undefined;
                setMainReturn(r.fileId === fileId ? up : undefined);
                if (r.fileId === fileId) { const hit = findByAddress(live?.doc ?? loaded!.doc, r.node); const pg = hit ? pageOf(live?.doc ?? loaded!.doc, r.node.split(";")[0]!) : undefined; if (pg && pg !== pageId) { pendingFocus.current = r.node; setPageRef.current(pg); } else if (hit) { select(r.node); zoomTo(r.node); } }
                else navigate(`/file/${r.fileId}?node=${encodeURIComponent(r.node)}${up ? returnQuery(up) : ""}`);
              }}>Zurück zur Instanz</Button>
              {fileId !== mainReturn.fileId && editing && <Button size="small" onClick={() => setShowLibs(true)}>Veröffentlichen …</Button>}
              <Button size="small" appearance="subtle" onClick={() => setMainReturn(undefined)}>Ausblenden</Button>
            </>}>Hauptkomponente geöffnet.{mainMissing ? " Sie wurde hier gelöscht oder verschoben – Instanzen behalten ihre Kopie, bekommen aber keine Updates mehr." : fileId !== mainReturn.fileId ? " Änderungen hier kommen erst nach dem Veröffentlichen der Bibliothek in den verwendenden Dateien an." : ""}{mainReturn.earlier.length ? ` Rückweg über ${mainReturn.earlier.length + 1} Stufen.` : ""}</Note></div>
          )}
          {libUpdates.map((u) => (
            <div key={u.id} className="pad-s">{u.pinned
              ? <Note actions={<Button size="small" onClick={() => setShowLibs(true)}>Bibliotheken …</Button>}>Bibliothek „{u.name}“ ist auf Version {u.pinned} festgehalten; Version {u.version} ist veröffentlicht.</Note>
              : <Note actions={<>
                <Button size="small" appearance="primary" onClick={() => void openLibraryReview({ id: u.id, name: u.name, version: u.version })}>Prüfen</Button>
                <Button size="small" appearance="subtle" onClick={() => { rememberLater(user?.id, fileId, u.id, u.version); setLibUpdates((l) => l.filter((x) => x.id !== u.id)); }}>Später</Button>
              </>}>Bibliothek „{u.name}“: Updates verfügbar (Version {u.version}).{editing ? "" : " Übernehmen kann, wer die Datei bearbeitet."}</Note>}</div>
          ))}
          {reviewLib && loaded && (
            <LibraryUpdatesDialog lib={reviewLib} doc={live?.doc ?? loaded.doc} ck={loaded.ck} images={loaded.ctx.images} editable={editing}
              pinned={Object.fromEntries(Object.entries(libPins.current).filter(([k]) => k !== reviewLib.id))}
              {...(canEdit && !editing ? { onStartEdit: () => void startEditing() } : {})}
              onApply={(snap, skip, info) => { if (info.all) libraryActions.update(snap); else libraryActions.updateSelected(snap, skip, info.count); setReviewLib(undefined); }}
              onLater={() => { rememberLater(user?.id, fileId, reviewLib.id, reviewLib.version); setLibUpdates((l) => l.filter((x) => x.id !== reviewLib.id)); setReviewLib(undefined); }}
              onClose={() => setReviewLib(undefined)} />
          )}
          {derivation && (derivation.baseChanged || showDerived) && (
            <div className="pad-s"><Note actions={<Button size="small" onClick={() => setShowDerived(true)}>{derivation.baseChanged ? "Abgleichen …" : "Ansehen"}</Button>}>
              Abgeleitet von „{derivation.baseName}“{derivation.baseChanged ? ` – die Basis hat neue Änderungen (v${derivation.baseCurrentVersion ?? "?"}).` : "."}
            </Note></div>
          )}
          {showDerived && <DerivedDialog fileId={fileId} editable={canEdit} manage={can(role, "admin")} onClose={() => setShowDerived(false)} onSynced={() => setDerivedRev((r) => r + 1)} />}
          {loaded?.meta.protectedMain && !canEdit && loaded.meta.canBranch && (
            <div className="pad-s"><Note actions={<Button size="small" onClick={() => setShowBranches(true)}>Branch anlegen</Button>}>
              Hauptstand geschützt: Änderungen bitte in einem Branch; zusammengeführt wird nach Freigabe im Review.
            </Note></div>
          )}
          {canEdit && deprecatedCount > 0 && (
            <div className="pad-s"><Note actions={<Button size="small" onClick={() => void replaceAllDeprecated()}>Ersetzen</Button>}>
              {deprecatedCount} Verwendung{deprecatedCount === 1 ? "" : "en"} veralteter Einträge ({deprecatedUses.filter((u) => u.replacement).slice(0, 3).map((u) => `„${u.name}“`).join(", ")}{deprecatedUses.filter((u) => u.replacement).length > 3 ? " …" : ""}).
            </Note></div>
          )}
          {newVersion && <div className="pad-s"><Note actions={<Button size="small" onClick={() => setDocRev((r) => r + 1)}>Neu laden</Button>}>Version {newVersion} ist verfügbar.</Note></div>}
          {canEdit && !reimportHidden && loaded?.doc.source?.format === "figma" && (loaded.doc.source.importer ?? 1) < FIGMA_IMPORTER_REVISION && (
            <div className="pad-s note-below"><Note actions={<>
              <Button size="small" onClick={() => setPanel("versions")}>Neue Version …</Button>
              <Button size="small" appearance="subtle" onClick={() => { setReimportHidden(true); try { localStorage.setItem(`moqli.reimport.${fileId}`, "1"); } catch { /* ohne Speicher nur für jetzt */ } }}>Ausblenden</Button>
            </>}>
              Älterer Figma-Import. Erst nach erneutem Hochladen der .fig (ersetzt Änderungen aus Moqli): {[
                (loaded.doc.source.importer ?? 1) < 2 && "Auto-Layout-Rahmen ohne feste Größe wachsen mit dem Inhalt",
                "Variablen-Modes an Frames und Seiten (z. B. Hell und Dunkel nebeneinander) werden übernommen",
              ].filter(Boolean).join("; ")}.
            </Note></div>
          )}
          {partialView && !partialNoteHidden && (
            <div className="pad-s" data-testid="partial-note"><Note actions={<Button size="small" appearance="subtle" onClick={() => setPartialNoteHidden(true)}>Ausblenden</Button>}>
              {componentIdx === null
                ? "Große Datei: seitenweise geladen. Komponenten, Prüfungen und Export beziehen sich auf die geladenen Seiten."
                : "Große Datei: seitenweise geladen. Komponenten, Suche, Prüfungen, Bibliotheken und Export umfassen alle Seiten."}
            </Note></div>
          )}
          {!editing && loaded?.meta.liveChanged && !newVersion && (canEdit && !autoEditAllowed(loaded.meta) ? (
            <div className="pad-s"><Note actions={<Button size="small" disabled={opening} onClick={() => void startEditing()}>{opening ? "Wird geöffnet …" : "Bearbeiten starten"}</Button>}>
              Diese Datei hat ungespeicherte Live-Änderungen. Große Datei ({fileNodeCount(loaded.meta).toLocaleString("de-DE")} Ebenen) – Bearbeiten bewusst starten. Bis dahin wird Version {loaded.meta.version} gezeigt.
            </Note></div>
          ) : (
            <div className="pad-s"><Note {...(canEdit ? { actions: <Button size="small" onClick={() => void startEditing()}>Live-Stand öffnen</Button> } : {})}>
              Gezeigt wird Version {loaded.meta.version}. Neuere Änderungen liegen im Live-Stand und werden nach einer Pause automatisch zur Version.
            </Note></div>
          ))}
          {panel === "versions" && loaded && user ? (
            <VersionsPanel meta={loaded.meta} canWrite={canEdit} canCopy={!!user} viewing={versionView?.info.number} refreshKey={rtKey}
              onView={(v) => void openVersion(v)} onRestore={(v) => void versionActions.restore(v)} onCopy={(v) => void versionActions.copy(v)} onZoomTo={zoomTo}
              onUploaded={(imported) => { if (imported) announceReport.current = true; setDocRev((r) => r + 1); }}
              onRenamed={(v) => setVersionView((cur) => (cur && cur.info.number === v.number ? { ...cur, info: v } : cur))} />
          ) : panel === "dev" && mode !== "code" && loaded ? devPanel
            : showInspector
            ? (loaded ? (editing && tool === "frame" ? <FramePresets onPick={insertFramePreset} /> : mode === "code" ? <div className="code-stack">{inspector}{devPanel}</div> : inspector) : null)
            : (
              <CommentsPanel threads={threads} activeId={activeThread} onOpen={openThread} onClose={() => openThread(undefined)}
                canComment={canComment} people={people} me={user?.id} pageNames={pageNames} pageId={pageId}
                unread={unreadThreads} onMarkAllRead={user ? markAllRead : undefined} upload={uploadAttachment}
                onReply={async (threadId, body, mentions, attachments) => onCommentEvent({ type: "created", comment: await api.addComment(fileId, { body, threadId, mentions, attachments }) })}
                onResolve={(id, resolved) => void api.updateComment(id, { resolved }).then((c) => onCommentEvent({ type: "updated", comment: c })).catch((e: Error) => notify(e.message, "error"))}
                onDelete={(id) => void api.deleteComment(id).then(() => onCommentEvent({ type: "deleted", comment: { id, threadId: null } })).catch((e: Error) => notify(e.message, "error"))}
                onEdit={async (id, body) => onCommentEvent({ type: "updated", comment: await api.updateComment(id, { body }) })} />
            )}
        </aside>
      </div>
      </DockProvider>
      </ScrubStepContext.Provider></WholeFileFrames.Provider></PatternSources.Provider></CropOnCanvas.Provider></EditGesture.Provider></GradientOnCanvas.Provider></ImageUpload.Provider>
      {sharing && loaded && <ShareDialog file={loaded.meta} canManage={canManageLinks} onFileChange={(meta) => setLoaded((l) => l && { ...l, meta: { ...l.meta, viewerExport: meta.viewerExport, restricted: meta.restricted } })} allowLinks={org?.allowPublicLinks ?? false}
        onClose={() => {
          setSharing(false);
          // Hinweis am Teilen-Knopf und eigene Rolle nachziehen (Anfragen bearbeitet, Zugriff eingeschränkt)
          void api.getFile(fileId).then((m) => setLoaded((l) => l && { ...l, meta: { ...l.meta, accessRequests: m.accessRequests ?? 0, restricted: m.restricted, role: m.role } }), () => {});
        }} />}
    </div>
  );
}

/** Werkzeuggruppen der schwebenden Leiste (Welle 8.3) */
const MOVE_TOOLS: ToolChoice<CanvasTool>[] = [
  { id: "select", label: "Verschieben", icon: <CursorRegular /> }, { id: "hand", label: "Hand", icon: <HandLeftRegular /> }, { id: "scale", label: "Skalieren", icon: <ResizeRegular /> },
];
const FRAME_TOOLS: ToolChoice<CanvasTool>[] = [
  { id: "frame", label: "Frame", icon: <FrameRegular /> }, { id: "section", label: "Section", icon: <TabDesktopRegular /> }, { id: "slice", label: "Slice", icon: <CutRegular /> },
];
const SHAPE_CHOICES: ToolChoice<CanvasTool>[] = [
  { id: "rectangle", label: "Rechteck", icon: <SquareRegular /> }, { id: "line", label: "Linie", icon: <LineHorizontal1Regular /> }, { id: "arrow", label: "Pfeil", icon: <ArrowRightRegular /> },
  { id: "ellipse", label: "Ellipse", icon: <CircleRegular /> }, { id: "polygon", label: "Polygon", icon: <TriangleRegular /> }, { id: "star", label: "Stern", icon: <StarRegular /> },
];
const PEN_TOOLS: ToolChoice<CanvasTool>[] = [{ id: "pen", label: "Stift", icon: <PenRegular /> }, { id: "pencil", label: "Bleistift", icon: <EditRegular /> }];

const MODES: [SubTab, string][] = [["design", "Entwerfen"], ["prototype", "Prototyp"], ["checks", "Prüfen"], ["code", "Entwickeln"]];
const MODE_HINT: Record<SubTab, string> = {
  design: "Entwerfen: Zeichnen, Variablen, Stile, Bibliotheken",
  prototype: "Prototyp: Interaktionen, Breakpoints, Daten, Usability-Tests",
  checks: "Prüfen: Barrierefreiheit, Plattformregeln, Linter und Textlänge direkt auf der Fläche",
  code: "Entwickeln: Code, Tokens, Branches",
};

/**
 * Prüfbefunde aller obersten Frames einer Seite als Schrittfolge (Strang AL): gibt nach jedem Frame ab, die
 * Barrierefreiheitsprüfung großer Frames zusätzlich alle paar hundert Ebenen. Farb- und Komponentenverzeichnis (`lintCtx`)
 * einmal je Durchlauf statt je Frame (große Seiten: tausende Frames); seitenweise kennt gleichnamige Komponenten und
 * Instanzen anderer Seiten nur der Server.
 */
function* pageCheckSteps(scene: PageScene, doc: MoqliDocument, checks: string[], annotations: Record<string, A11yAnnotation>, designLint: LintConfig, makeLintCtx: () => ReturnType<typeof lintContext> | undefined): Generator<void, Marker[]> {
  const out: Marker[] = [];
  yield;
  const lintCtx = makeLintCtx();
  yield;
  for (const top of scene.hits) {
    if (top.depth !== 0 || top.node.type === "text") continue;
    const at = (b: { x: number; y: number; w: number; h: number }) => ({ x: top.bounds.x + b.x, y: top.bounds.y + b.y, w: b.w, h: b.h });
    if (checks.includes("a11y")) {
      const r = yield* accessibilitySteps(doc, top.resolved, { annotations, backdrop: backdropOf(doc, top.node.id) });
      for (const i of r.issues) out.push({ bounds: at(i.bounds), kind: i.severity, message: i.message, address: i.address });
      for (const f of r.focus) out.push({ bounds: at(f.bounds), kind: "focus", label: String(f.order), dashed: !f.annotated });
    }
    if (checks.includes("platform")) for (const i of checkPlatform(doc, top.resolved)) out.push({ bounds: at(i.bounds), kind: i.severity, message: i.message, address: i.address });
    if (checks.includes("l10n")) for (const i of checkTextExpansion(top.resolved)) out.push({ bounds: at(i.bounds), kind: i.severity, message: i.message, address: i.address });
    if (checks.includes("lint")) for (const i of lintTree(doc, top.resolved, designLint, lintCtx)) { const h = scene.byAddress.get(i.address); if (h && i.severity !== "info") out.push({ bounds: h.bounds, kind: i.severity, message: i.message, address: i.address }); }
    yield;
  }
  return out;
}

/** Befunde je Ebene zusammenfassen: ein Abzeichen mit Anzahl, Texte untereinander, schwerster Grad zählt */
function mergeFindings(list: Marker[]): Marker[] {
  const out: Marker[] = [];
  const byAddr = new Map<string, Marker & { n: number }>();
  for (const m of list) {
    if (!m.message || !m.address || (m.kind !== "error" && m.kind !== "warning")) { out.push(m); continue; }
    const cur = byAddr.get(m.address);
    if (!cur) { const x = { ...m, n: 1 }; byAddr.set(m.address, x); out.push(x); continue; }
    if (cur.message!.split("\n").includes(m.message)) continue;
    cur.n++;
    cur.message += `\n${m.message}`;
    if (m.kind === "error") cur.kind = "error";
    cur.label = String(cur.n);
  }
  return out;
}

/** Overrides der gewählten Ebene (in einer Instanz) oder der ganzen Instanz, für den Inspektor */
function instanceOverrideInfo(doc: MoqliDocument, address: string, reset: (address: string) => void, resetGroups: (address: string, ids: OverrideGroupId[]) => void) {
  const sp = splitAddress(address);
  const inst = doc.nodes[sp?.instanceId ?? address];
  const list = inst?.component?.overrides;
  const own = sp ? overridesAt(list, sp.path) : undefined;
  // Instanz selbst: Felder, die sie anders hat als die Hauptkomponente (Füllung, Radius …), markieren und einzeln zurücksetzen
  const root = !sp && inst ? rootOverrideFields(doc, inst) : [];
  return {
    inInstance: !!sp, count: overrideCount(list, sp?.path) + root.length, own: own ? Object.keys(own) : root, ...(own?.bindings ? { bindings: own.bindings } : {}), onReset: () => reset(address),
    ...(sp ? { groups: overriddenGroups(list, sp.path) } : inst ? { groups: rootOverrideGroups(doc, inst) } : {}),
    onResetGroups: (ids: OverrideGroupId[]) => resetGroups(address, ids),
  };
}

/** Dateiname im Kopf: Klick zum Umbenennen (Enter übernimmt, Esc bricht ab) */
function FileName({ name, onRename }: { name: string; onRename(name: string): void }) {
  const [edit, setEdit] = useState<string>();
  if (edit === undefined) return <Tooltip content="Umbenennen" relationship="description"><button className="file-name" onClick={() => setEdit(name)}><strong>{name}</strong></button></Tooltip>;
  const done = (ok: boolean) => { const v = edit.trim(); setEdit(undefined); if (ok && v && v !== name) onRename(v); };
  return <input className="file-name-input" autoFocus aria-label="Dateiname" value={edit} size={Math.max(8, edit.length + 1)} onFocus={(e) => e.currentTarget.select()}
    onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); }} />;
}

/** Tastenkürzel nicht abfangen, solange in ein Feld geschrieben wird (Kontrollkästchen, Regler und Farbwähler zählen nicht). */
function typingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  const f = t.closest("input, textarea, select, [contenteditable]");
  if (!f) return false;
  return !(f instanceof HTMLInputElement && ["checkbox", "radio", "range", "color", "button"].includes(f.type));
}

/** Instanz: Komponente bzw. ihr Satz (Varianten), an der Code-Links hängen – nur wenn sie in der Datei liegt */
function codeTargetOf(doc: MoqliDocument, n: Node): { id: string; name: string } | undefined {
  if (n.type !== "instance" || !n.component) return undefined;
  const c = doc.nodes[n.component.componentId];
  if (!c) return undefined;
  const set = c.parentId ? doc.nodes[c.parentId] : undefined;
  const t = set?.type === "component-set" ? set : c;
  return { id: t.id, name: t.name };
}
