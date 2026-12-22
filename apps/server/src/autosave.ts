/**
 * Automatische Stände: Ein geänderter Live-Stand wird als Version gespeichert, sobald die Bearbeitung ruht
 * (Standard 10 Minuten) oder spätestens nach 30 Minuten Dauerbearbeitung – wie Figmas Versionsverlauf.
 * Die Version gehört der zuletzt bearbeitenden Person und ist als „automatisch“ markiert (ohne Webhooks).
 */
import type { Principal } from "./access.ts";
import type { Auth } from "./auth.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { Roundtrip } from "./roundtrip.ts";

export interface AutosaveConfig { idleMinutes: number; maxMinutes: number }

export class Autosave {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<number> | undefined;

  constructor(
    private readonly d: { live: LiveDocs; roundtrip: Roundtrip; auth: Auth },
    private readonly cfg: AutosaveConfig,
    private readonly log: (msg: string, err?: unknown) => void = () => {},
  ) {}

  get enabled() { return this.cfg.idleMinutes > 0; }

  /** Prüft jede Minute (nur im Serverbetrieb, nicht in Tests). */
  schedule(intervalMs = 60_000) {
    if (!this.enabled) return;
    this.timer = setInterval(() => { void this.run().catch(() => {}); }, intervalMs);
    this.timer.unref();
  }

  stop() { clearInterval(this.timer); }

  /** Fällige Stände speichern; liefert die Anzahl. Läuft schon ein Durchgang, wird auf ihn gewartet. */
  run(now?: { idleMs: number; maxMs: number }): Promise<number> {
    this.running ??= this.pass(now ?? { idleMs: this.cfg.idleMinutes * 60_000, maxMs: Math.max(this.cfg.maxMinutes, this.cfg.idleMinutes) * 60_000 })
      .finally(() => { this.running = undefined; });
    return this.running;
  }

  private async pass(t: { idleMs: number; maxMs: number }): Promise<number> {
    let n = 0;
    for (const { fileId, userId } of await this.d.live.dueForAutosave(t.idleMs, t.maxMs)) {
      const user = await this.d.auth.userById(userId);
      const p: Principal = { user: user && !user.disabled ? user : undefined, via: "session" };
      try {
        if (!p.user) throw new Error("Person nicht mehr aktiv");
        // ohne tatsächliche Änderung (veraltete Markierung) keine identische Version
        if (await this.d.live.commitIfChanged(p, fileId, (doc) => this.d.roundtrip.saveDocumentVersion(p, fileId, doc, undefined, true))) n++;
      } catch (e) {
        // Keine Rechte mehr o. Ä.: bis zur nächsten Änderung nicht erneut versuchen
        await this.d.live.skipAutosave(fileId);
        this.log(`Automatischer Stand für ${fileId} nicht gespeichert`, e);
      }
    }
    return n;
  }
}
