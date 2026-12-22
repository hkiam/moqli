/**
 * Ausrichten und Verteilen über dem Inspektor (Bearbeitungsmodus). Eine Ebene richtet sich am Elternrahmen aus,
 * mehrere an ihrer gemeinsamen Box; Verteilen ab drei Ebenen, Aufräumen ab zwei. Kürzel aus dem Befehlsverzeichnis (anpassbar), Standard wie in Figma.
 */
import type { ReactElement } from "react";
import { Button, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import {
  AlignBottomRegular, AlignCenterHorizontalRegular, AlignCenterVerticalRegular, AlignLeftRegular, AlignRightRegular,
  AlignSpaceEvenlyHorizontalRegular, ClipboardPasteRegular, CopyRegular, MoreHorizontalRegular, ArrowSwapRegular, AlignSpaceEvenlyVerticalRegular, CircleHalfFillRegular, AlignTopRegular, BorderOutsideRegular, LayerRegular,
  DiamondRegular, CopySelectRegular, BroomRegular, LinkDismissRegular, ShapeExcludeRegular, ShapeIntersectRegular, ShapeSubtractRegular, ShapeUnionRegular,
} from "@fluentui/react-icons";
import { shortcutLabel, useShortcutVersion } from "./shortcuts.ts";
import type { AlignMode, BooleanOp, DistributeAxis } from "@moqli/model";

export type ShapeAction = BooleanOp | "flatten" | "outline" | "mask";
const SHAPES: [ShapeAction, string, ReactElement, number][] = [
  ["union", "Vereinigen", <ShapeUnionRegular key="i" />, 2],
  ["subtract", "Subtrahieren", <ShapeSubtractRegular key="i" />, 2],
  ["intersect", "Schnittmenge", <ShapeIntersectRegular key="i" />, 2],
  ["exclude", "Ausschließen", <ShapeExcludeRegular key="i" />, 2],
  ["flatten", "Verflachen", <LayerRegular key="i" />, 1],
  ["outline", "Kontur in Fläche umwandeln", <BorderOutsideRegular key="i" />, 1],
  ["mask", "Als Maske verwenden / Maske aufheben", <CircleHalfFillRegular key="i" />, 1],
];

export type ArrangeOp = AlignMode | DistributeAxis | "tidy";
const ITEMS: [ArrangeOp, string, ReactElement][] = [
  ["left", "Links ausrichten", <AlignLeftRegular key="i" />],
  ["hcenter", "Horizontal zentrieren", <AlignCenterHorizontalRegular key="i" />],
  ["right", "Rechts ausrichten", <AlignRightRegular key="i" />],
  ["top", "Oben ausrichten", <AlignTopRegular key="i" />],
  ["vcenter", "Vertikal zentrieren", <AlignCenterVerticalRegular key="i" />],
  ["bottom", "Unten ausrichten", <AlignBottomRegular key="i" />],
  ["horizontal", "Horizontal verteilen", <AlignSpaceEvenlyHorizontalRegular key="i" />],
  ["vertical", "Vertikal verteilen", <AlignSpaceEvenlyVerticalRegular key="i" />],
  ["tidy", "Aufräumen (Reihe, Spalte oder Raster mit gleichen Abständen)", <BroomRegular key="i" />],
];

export type MoreAction = "copyProps" | "pasteProps" | "replace" | "create" | "create-multiple" | "variants" | "detach";

export function AlignBar({ count, onArrange, onShape, onMore }: { count: number; onArrange(op: ArrangeOp): void; onShape(op: ShapeAction): void; onMore(a: MoreAction): void }) {
  useShortcutVersion();
  return (
    <div className="align-bar" role="toolbar" aria-label="Ausrichten und Verteilen">
      {ITEMS.map(([op, label, icon], i) => {
        const key = shortcutLabel(`align.${op}`);
        const distribute = op === "horizontal" || op === "vertical" || op === "tidy";
        return (
          <span key={op} className={i === 6 ? "sep" : undefined}>
            <Tooltip content={`${label}${count === 1 && !distribute ? " (am Elternrahmen)" : ""}${key ? ` · ${key}` : ""}`} relationship="label">
              <Button size="small" appearance="subtle" icon={icon} disabled={op === "tidy" ? count < 2 : distribute && count < 3} onClick={() => onArrange(op)} />
            </Tooltip>
          </span>
        );
      })}
      {SHAPES.map(([op, label, icon, min], i) => (
        <span key={op} className={i === 0 ? "sep" : undefined}>
          <Tooltip content={[label, shortcutLabel(`shape.${op}`)].filter(Boolean).join(" · ")} relationship="label">
            <Button size="small" appearance="subtle" icon={icon} disabled={count < min} onClick={() => onShape(op)} />
          </Tooltip>
        </span>
      ))}
      <span className="sep">
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content="Weitere Aktionen" relationship="label"><Button size="small" appearance="subtle" icon={<MoreHorizontalRegular />} /></Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<CopyRegular />} secondaryContent={shortcutLabel("edit.copyProps")} onClick={() => onMore("copyProps")}>Eigenschaften kopieren</MenuItem>
              <MenuItem icon={<ClipboardPasteRegular />} secondaryContent={shortcutLabel("edit.pasteProps")} onClick={() => onMore("pasteProps")}>Eigenschaften einfügen</MenuItem>
              <MenuItem icon={<ArrowSwapRegular />} secondaryContent={shortcutLabel("edit.pasteReplace")} onClick={() => onMore("replace")}>Durch Zwischenablage ersetzen</MenuItem>
              <MenuDivider />
              <MenuItem icon={<DiamondRegular />} secondaryContent={shortcutLabel("component.create")} onClick={() => onMore("create")}>Komponente erstellen</MenuItem>
              <MenuItem icon={<DiamondRegular />} onClick={() => onMore("create-multiple")}>Mehrere Komponenten erstellen</MenuItem>
              <MenuItem icon={<CopySelectRegular />} onClick={() => onMore("variants")}>Als Varianten kombinieren</MenuItem>
              <MenuItem icon={<LinkDismissRegular />} secondaryContent={shortcutLabel("component.detach")} onClick={() => onMore("detach")}>Instanz ablösen</MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
      </span>
    </div>
  );
}
