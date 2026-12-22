/**
 * Annotationen im Dev Mode: Notizen an der gewählten Ebene (mit angehefteten Eigenschaften, deren Werte
 * immer aus der aktuellen Version kommen) und Maße zu einer zweiten Ebene. Bearbeiten ab Rolle „Entwickeln“.
 * Dieselben Daten liefern REST, MCP (`list_annotations`, `get_node`) und `generate_code` (als Kommentar).
 * Welle 14.1: Kategorien (Entwicklung, Interaktion, Barrierefreiheit, Inhalt und eigene der Datei) mit Farbe
 * und Filter, der auch die Markierungen auf der Fläche betrifft.
 */
import { useState, type CSSProperties } from "react";
import { Button, Input, Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Select, Textarea, ToggleButton } from "@fluentui/react-components";
import { AddRegular, DeleteRegular, NoteAddRegular, RulerRegular, SettingsRegular } from "@fluentui/react-icons";
import { ANNOTATION_PROPERTIES, ANNOTATION_PROPERTY_LABEL } from "@moqli/io-code";
import { newAnnotationCategory, type AnnotationCategory } from "@moqli/model";
import { api, type Annotation } from "./api.ts";
import { attempt, clickable, ErrorNote, relTime } from "./ui.tsx";
import { categoryKey, setHiddenCategories, toggleHidden, useHiddenCategories } from "./annfilter.ts";
import "./devmode.css";

/** zuletzt gewählte Kategorie beim Anlegen (für die nächste Notiz) */
let lastCategory = "development";

const catStyle = (c: { color: string } | undefined): CSSProperties | undefined => (c ? { ["--cat" as string]: c.color } as CSSProperties : undefined);

export function CategoryChip({ category }: { category: AnnotationCategory | undefined }) {
  return category ? <span className="ann-cat" style={catStyle(category)}>{category.name}</span> : <span className="ann-cat none">ohne Kategorie</span>;
}

/** Filterleiste: Kategorien ein- und ausblenden (⌥-Klick: nur diese) */
export function CategoryFilter({ categories, used }: { categories: AnnotationCategory[]; used: Set<string> }) {
  const hidden = useHiddenCategories();
  const keys = [...categories.filter((c) => used.has(c.id)).map((c) => c.id), ...(used.has("") ? [""] : [])];
  if (keys.length < 2 && !hidden.size) return null;
  const all = [...categories.map((c) => c.id), ""];
  return (
    <div className="ann-filter" role="group" aria-label="Nach Kategorie filtern" title="Klick blendet die Kategorie aus bzw. ein, ⌥-Klick zeigt nur diese">
      {keys.map((k) => {
        const c = categories.find((x) => x.id === k);
        return (
          <button key={k || "none"} type="button" aria-pressed={!hidden.has(k)} style={catStyle(c)}
            onClick={(e) => setHiddenCategories(toggleHidden(hidden, k, all, e.altKey))}>
            {c && <i />}{c?.name ?? "ohne"}
          </button>
        );
      })}
      {hidden.size > 0 && <button type="button" onClick={() => setHiddenCategories(new Set())}>alle zeigen</button>}
    </div>
  );
}

/** Kategorien der Datei verwalten (nur beim Bearbeiten der Datei: sie gehören zum Dokument) */
function ManageCategories({ categories, onChange }: { categories: AnnotationCategory[]; onChange(list: AnnotationCategory[]): void }) {
  const [name, setName] = useState("");
  const add = () => { if (!name.trim()) return; onChange([...categories, newAnnotationCategory(categories, name)]); setName(""); };
  const set = (id: string, patch: Partial<AnnotationCategory>) => onChange(categories.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  return (
    <div className="ann-cats-manage" onKeyDown={(e) => e.stopPropagation()}>
      {categories.map((c) => (
        <div key={c.id} className="row">
          <input type="color" value={c.color} aria-label={`Farbe von „${c.name}“`} onChange={(e) => set(c.id, { color: e.target.value })} />
          <Input size="small" defaultValue={c.name} aria-label="Name der Kategorie" onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) set(c.id, { name: v.slice(0, 40) }); }}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          <Button size="small" appearance="transparent" icon={<DeleteRegular />} aria-label={`Kategorie „${c.name}“ entfernen`} disabled={categories.length <= 1}
            title="Entfernen – Annotationen dieser Kategorie gelten dann als „ohne Kategorie“" onClick={() => onChange(categories.filter((x) => x.id !== c.id))} />
        </div>
      ))}
      <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <Input size="small" value={name} onChange={(_, d) => setName(d.value)} placeholder="Neue Kategorie" aria-label="Name der neuen Kategorie" />
        <Button size="small" type="submit" icon={<AddRegular />} disabled={!name.trim()}>Hinzufügen</Button>
      </form>
    </div>
  );
}

export function AnnotationsSection({ fileId, address, list, canEdit, measuring, onStartMeasure, onChanged, onSelect, categories, onCategories }: {
  fileId: string; address: string; list: Annotation[]; canEdit: boolean; measuring: boolean;
  onStartMeasure(): void; onChanged(): void; onSelect(address: string): void;
  /** Kategorien der Datei (Welle 14.1) und – beim Bearbeiten der Datei – Ändern der Liste */
  categories: AnnotationCategory[]; onCategories?: ((list: AnnotationCategory[]) => void) | undefined;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [props, setProps] = useState<string[]>([]);
  const [category, setCategory] = useState(() => (categories.some((c) => c.id === lastCategory) ? lastCategory : categories[0]?.id ?? ""));
  const [managing, setManaging] = useState(false);
  const [error, setError] = useState<string>();
  const hidden = useHiddenCategories();
  const known = new Set(categories.map((c) => c.id));
  const all = list.filter((a) => a.address === address || a.measureTo?.address === address);
  const mine = all.filter((a) => !hidden.has(categoryKey(a, known)));
  if (!all.length && !canEdit) return null;
  const catOf = (a: Annotation) => categories.find((c) => c.id === a.category?.id);

  const save = () => void attempt(async () => {
    await api.addAnnotation(fileId, { address, ...(text.trim() ? { text: text.trim() } : {}), ...(props.length ? { properties: props } : {}), ...(category ? { category } : {}) });
    if (category) lastCategory = category;
    setText(""); setProps([]); setAdding(false); onChanged();
  }, setError);
  const remove = (id: string) => void attempt(async () => { await api.deleteAnnotation(id); onChanged(); }, setError);
  const recategorize = (id: string, c: string) => void attempt(async () => { await api.updateAnnotation(id, { category: c || null }); onChanged(); }, setError);

  return (
    <section className="annotations">
      <h3>Annotationen</h3>
      <CategoryFilter categories={categories} used={new Set(all.map((a) => categoryKey(a, known)))} />
      {all.length === 0 && !adding && <p className="hint">Hinweise für die Entwicklung: Notiz mit angehefteten Werten oder ein Maß zu einer anderen Ebene.</p>}
      {all.length > mine.length && <p className="hint">{all.length - mine.length} ausgeblendet (Filter nach Kategorie)</p>}
      <ul className="annotation-list">
        {mine.map((a) => (
          <li key={a.id} className={a.missing ? "missing" : ""} style={catStyle(catOf(a))}>
            {a.kind === "note" && (canEdit ? (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <button type="button" className="link-plain" title="Kategorie ändern" aria-label={`Kategorie: ${catOf(a)?.name ?? "ohne"} – ändern`}><CategoryChip category={catOf(a)} /></button>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList checkedValues={{ cat: [catOf(a)?.id ?? ""] }} onCheckedValueChange={(_, d) => recategorize(a.id, d.checkedItems[0] ?? "")}>
                    {categories.map((c) => <MenuItemRadio key={c.id} name="cat" value={c.id} icon={<span className="ann-cat" style={catStyle(c)}>&nbsp;</span>}>{c.name}</MenuItemRadio>)}
                    <MenuItemRadio name="cat" value="">ohne Kategorie</MenuItemRadio>
                  </MenuList>
                </MenuPopover>
              </Menu>
            ) : <CategoryChip category={catOf(a)} />)}
            {a.kind === "measure" ? (
              <div className="annotation-measure">
                <RulerRegular />
                <span>
                  {a.values.length ? a.values.map((v) => `${v.value} px ${v.axis === "x" ? "waagerecht" : "senkrecht"}`).join(", ") : "kein Abstand (überlappt)"}
                  {" "}zu <span className="link" {...clickable(() => onSelect(a.measureTo!.address === address ? a.address : a.measureTo!.address))}>
                    „{(a.measureTo!.address === address ? a.name : a.measureTo!.name) ?? "fehlt"}“
                  </span>
                </span>
              </div>
            ) : (
              <>
                {a.text && <p className="annotation-text">{a.text}</p>}
                {Object.keys(a.properties).length > 0 && (
                  <dl className="annotation-props">
                    {Object.entries(a.properties).map(([k, v]) => <div key={k}><dt>{ANNOTATION_PROPERTY_LABEL[k as keyof typeof ANNOTATION_PROPERTY_LABEL] ?? k}</dt><dd><code>{v}</code></dd></div>)}
                  </dl>
                )}
              </>
            )}
            <div className="hint">
              {a.missing ? "Ebene fehlt in dieser Version · " : ""}{a.origin?.startsWith("figma:") ? "aus Figma · " : ""}{a.createdBy?.name ?? (a.createdVia === "token" ? "Agent" : "unbekannt")} {relTime(a.createdAt)}
              {canEdit && <Button size="small" appearance="transparent" icon={<DeleteRegular />} aria-label="Annotation löschen" onClick={() => remove(a.id)} />}
            </div>
          </li>
        ))}
      </ul>
      {canEdit && adding && (
        <form className="form compact" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Select size="small" className="ann-cat-select" value={category} onChange={(_, d) => setCategory(d.value)} aria-label="Kategorie">
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">ohne Kategorie</option>
          </Select>
          <Textarea size="small" rows={2} value={text} onChange={(_, d) => setText(d.value)} placeholder="z. B. „Liste scrollt, Kopf bleibt stehen“" aria-label="Notiz" />
          <div className="prop-chips" role="group" aria-label="Eigenschaften anheften">
            {ANNOTATION_PROPERTIES.map((p) => (
              <ToggleButton key={p} size="small" shape="circular" checked={props.includes(p)}
                onClick={() => setProps((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p]))}>{ANNOTATION_PROPERTY_LABEL[p]}</ToggleButton>
            ))}
          </div>
          <div className="row">
            <Button size="small" appearance="primary" type="submit" disabled={!text.trim() && !props.length}>Anheften</Button>
            <Button size="small" onClick={() => { setAdding(false); setText(""); setProps([]); }}>Abbrechen</Button>
          </div>
        </form>
      )}
      {canEdit && !adding && (
        <div className="row">
          <Button size="small" icon={<NoteAddRegular />} onClick={() => setAdding(true)}>Notiz</Button>
          <Button size="small" icon={<RulerRegular />} disabled={measuring} onClick={onStartMeasure}>{measuring ? "Zweite Ebene wählen …" : "Maß zu …"}</Button>
          {onCategories && <Button size="small" appearance="subtle" icon={<SettingsRegular />} aria-pressed={managing} title="Kategorien der Datei verwalten" aria-label="Kategorien verwalten" onClick={() => setManaging((v) => !v)} />}
        </div>
      )}
      {managing && onCategories && <ManageCategories categories={categories} onChange={onCategories} />}
      <ErrorNote error={error} />
    </section>
  );
}
