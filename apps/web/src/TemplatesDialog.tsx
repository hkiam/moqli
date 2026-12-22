/**
 * Vorlagen in der Oberfläche: „Neue Datei“ mit Plattformwahl (leer oder App-Starter für iPhone, iPad, Android,
 * Desktop, Website), dazu eigene Vorlagen und die der Organisation (Welle 11.4), und „Muster einfügen“ im Editor
 * (Onboarding, Anmelden, Liste … für die gewählte Plattform).
 */
import { useEffect, useState, type ReactNode } from "react";
import { Button, Field, Input, Select, Spinner, ToggleButton } from "@fluentui/react-components";
import {
  DataBarVerticalRegular, DesktopRegular, DocumentRegular, DocumentTextRegular, FormRegular, GlobeRegular, LockClosedRegular,
  PhoneRegular, SettingsRegular, SparkleRegular, TabletRegular, TextBulletListLtrRegular, TrayItemRemoveRegular,
} from "@fluentui/react-icons";
import { api, type FileTemplate, type Project, type TemplateCatalog } from "./api.ts";
import { templateGroups } from "./filebrowser.ts";
import { navigate } from "./router.ts";
import { ErrorNote, Modal } from "./ui.tsx";
import "./browser.css";

const STARTER_ICON: Record<string, ReactNode> = {
  blank: <DocumentRegular />, iphone: <PhoneRegular />, ipad: <TabletRegular />, android: <PhoneRegular />, desktop: <DesktopRegular />, web: <GlobeRegular />,
};
const PATTERN_ICON: Record<string, ReactNode> = {
  onboarding: <SparkleRegular />, login: <LockClosedRegular />, list: <TextBulletListLtrRegular />, detail: <DocumentTextRegular />,
  settings: <SettingsRegular />, empty: <TrayItemRemoveRegular />, form: <FormRegular />, dashboard: <DataBarVerticalRegular />,
};

let catalog: Promise<TemplateCatalog> | undefined;
const loadCatalog = () => (catalog ??= api.templates().catch((e: Error) => { catalog = undefined; throw e; }));

function useCatalog(setError: (e: string) => void) {
  const [c, setC] = useState<TemplateCatalog>();
  useEffect(() => { loadCatalog().then(setC).catch((e: Error) => setError(e.message)); }, [setError]);
  return c;
}

/** Vorschaubild einer eigenen Vorlage, sonst ihr Name */
function TemplateThumb({ t }: { t: FileTemplate }) {
  const [failed, setFailed] = useState(false);
  return failed ? <span className="thumb-empty">{t.name}</span> : <img src={api.templateThumbUrl(t.fileId, t.version)} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/** Neue Datei: leer oder aus einem App-Starter, in einem der beschreibbaren Projekte */
export function NewFileDialog({ projects, onClose }: { projects: Pick<Project, "id" | "name">[]; onClose(): void }) {
  const [error, setError] = useState<string>();
  const c = useCatalog(setError);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string>();
  const [own, setOwn] = useState<FileTemplate[]>();
  useEffect(() => { api.fileTemplates().then(setOwn).catch(() => setOwn([])); }, []);
  const fromFile = async (t: FileTemplate) => {
    if (!projectId || busy) return;
    setBusy(t.fileId);
    try {
      const f = await api.newFileFromFileTemplate(projectId, t.fileId, name.trim() || undefined);
      navigate(`/file/${f.id}?edit=1&new=1`);
    } catch (e) { setError((e as Error).message); setBusy(undefined); }
  };
  const create = async (template: string) => {
    if (!projectId || busy) return;
    setBusy(template);
    try {
      const f = template === "blank"
        ? await api.newFile(projectId, name.trim() || undefined)
        : await api.newFileFromTemplate(projectId, template, name.trim() || undefined);
      // new=1: die neue Datei öffnet mit Seiten und Ebenen, auch wenn die Seitenleiste sonst eingeklappt ist
      navigate(`/file/${f.id}?edit=1&new=1`);
    } catch (e) { setError((e as Error).message); setBusy(undefined); }
  };
  const cards = [{ id: "blank", name: "Leere Datei", description: "Eine leere Seite – frei gestalten" }, ...(c?.starters ?? [])];
  return (
    <Modal title="Neue Datei" onClose={onClose} wide>
      <div className="form">
        <ErrorNote error={error} />
        <div className="template-head">
          <Field label="Name"><Input value={name} placeholder="Wie die Vorlage" onChange={(_, d) => setName(d.value)} /></Field>
          {projects.length > 1 && (
            <Field label="Projekt">
              <Select value={projectId} onChange={(_, d) => setProjectId(d.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            </Field>
          )}
        </div>
        <p className="muted">Plattform wählen – App-Starter bringen Geräterahmen, Thema mit Hell/Dunkel, UI-Kit als Komponenten und verlinkte Bildschirme mit.</p>
        <div className="template-grid" role="list">
          {cards.map((t) => (
            <button key={t.id} type="button" role="listitem" className="template-card" disabled={!!busy} onClick={() => void create(t.id)} autoFocus={t.id === "blank"}>
              <span className="template-icon">{busy === t.id ? <Spinner size="tiny" /> : STARTER_ICON[t.id] ?? <DocumentRegular />}</span>
              <strong>{t.name}</strong>
              <span className="muted">{t.description}</span>
              {"device" in t && t.device && <span className="template-tag">{t.device}</span>}
            </button>
          ))}
          {!c && !error && <Spinner size="tiny" label="Lade Vorlagen …" />}
        </div>
        {templateGroups(own ?? []).map((g) => (
          <section key={g.scope} className="own-templates">
            <h3 className="subtitle">{g.title}</h3>
            <div className="template-grid" role="list">
              {g.items.map((t) => (
                <button key={t.fileId} type="button" role="listitem" className="template-card own" disabled={!!busy} onClick={() => void fromFile(t)} title={t.description || t.name}>
                  <span className="template-thumb">
                    {busy === t.fileId ? <Spinner size="tiny" /> : <TemplateThumb t={t} />}
                  </span>
                  <strong>{t.name}</strong>
                  <span className="muted">{t.description || `${t.pages} ${t.pages === 1 ? "Seite" : "Seiten"}${t.createdBy && !t.mine ? ` · von ${t.createdBy.name}` : ""}`}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {own?.length === 0 && <p className="muted small">Eigene Dateien werden zur Vorlage über das Kontextmenü einer Datei: „Als Vorlage anbieten“.</p>}
      </div>
    </Modal>
  );
}

/** Plattform eines Dokuments raten: Gerät der Bildschirme auf der Seite */
export function guessPlatform(devices: (string | undefined)[]): string {
  const d = devices.find(Boolean) ?? "";
  if (d.startsWith("ipad")) return "tablet";
  if (/pixel|galaxy|android/.test(d)) return "android";
  if (/macbook|laptop|desktop|web/.test(d)) return "desktop";
  return "ios";
}

/** Muster-Bildschirm wählen; `onPick` fügt ihn ein */
export function PatternDialog({ platform: initial, onPick, onClose }: { platform: string; onPick(pattern: string, platform: string): Promise<void>; onClose(): void }) {
  const [error, setError] = useState<string>();
  const c = useCatalog(setError);
  const [platform, setPlatform] = useState(initial);
  const [busy, setBusy] = useState<string>();
  const pick = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try { await onPick(id, platform); onClose(); } catch (e) { setError((e as Error).message); setBusy(undefined); }
  };
  return (
    <Modal title="Muster-Bildschirm einfügen" onClose={onClose} wide>
      <div className="form">
        <ErrorNote error={error} />
        <div className="template-platforms" role="radiogroup" aria-label="Plattform">
          {(c?.platforms ?? []).map((p) => (
            <ToggleButton key={p.id} size="small" role="radio" aria-checked={platform === p.id} checked={platform === p.id} appearance={platform === p.id ? "primary" : "secondary"} onClick={() => setPlatform(p.id)}>{p.name}</ToggleButton>
          ))}
        </div>
        <p className="muted">Der Bildschirm kommt rechts neben den vorhandenen Inhalt; fehlen Thema oder UI-Kit, werden sie mit angelegt. ⌘Z nimmt alles zurück.</p>
        <div className="template-grid" role="list">
          {(c?.patterns ?? []).map((p, i) => (
            <button key={p.id} type="button" role="listitem" className="template-card" disabled={!!busy} onClick={() => void pick(p.id)} autoFocus={i === 0}>
              <span className="template-icon">{busy === p.id ? <Spinner size="tiny" /> : PATTERN_ICON[p.id]}</span>
              <strong>{p.name}</strong>
              <span className="muted">{p.description}</span>
            </button>
          ))}
          {!c && !error && <Spinner size="tiny" label="Lade Muster …" />}
        </div>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button></div>
      </div>
    </Modal>
  );
}
