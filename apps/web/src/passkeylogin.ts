/**
 * Anmeldung mit Passkey ohne Passwort (Welle 17.3): Schaltfläche „Mit Passkey anmelden“ und Conditional UI – der
 * Browser bietet gespeicherte Passkeys im Feld „E-Mail-Adresse“ als Autofill an (`autocomplete="username webauthn"`).
 * Ohne React, damit es testbar bleibt; der Browser wird über `PasskeyDeps` angesprochen.
 */
import { assertionJSON, mfaApi, passkeyError, passkeysSupported, requestOptions, type AssertionJSON, type ServerRequestOptions } from "./twofactor.ts";

export interface PasskeyDeps {
  options(): Promise<ServerRequestOptions>;
  get(o: CredentialRequestOptions): Promise<Credential | null>;
  finish(response: AssertionJSON): Promise<unknown>;
  /** Kann der Browser Conditional UI (Passkeys im Autofill)? */
  conditionalAvailable(): Promise<boolean>;
  wait(ms: number): Promise<void>;
}

export const browserPasskeyDeps: PasskeyDeps = {
  options: mfaApi.passwordlessOptions,
  get: (o) => navigator.credentials.get(o),
  finish: mfaApi.passwordlessFinish,
  async conditionalAvailable() {
    if (!passkeysSupported()) return false;
    const P = window.PublicKeyCredential as unknown as { isConditionalMediationAvailable?: () => Promise<boolean> };
    try { return !!(await P.isConditionalMediationAvailable?.()); } catch { return false; }
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/** Abbruch durch den eigenen AbortController (neue Challenge, Seite verlassen, Schaltfläche gedrückt) */
const aborted = (e: unknown) => (e as { name?: string }).name === "AbortError";

/** Anmeldung über den Systemdialog (Schaltfläche) */
export async function passkeySignIn(deps: PasskeyDeps = browserPasskeyDeps): Promise<void> {
  const o = await deps.options();
  const cred = await deps.get({ publicKey: requestOptions(o) });
  if (!cred) throw new Error("Kein Passkey gewählt");
  await deps.finish(assertionJSON(cred as PublicKeyCredential));
}

/**
 * Conditional UI: hält eine Anfrage mit `mediation: "conditional"` offen, solange die Anmeldeseite sichtbar ist.
 * Die Challenge des Servers läuft nach 5 Minuten ab – vorher wird die Anfrage abgebrochen und neu gestellt.
 * Abgelehnte Passkeys melden einen Fehler, danach geht es weiter. Fehler beim Holen der Optionen beenden den Ablauf
 * (Server sagt nein, z. B. ohne lokale Anmeldung) – die Seite funktioniert dann wie ohne Passkeys.
 */
export class ConditionalPasskey {
  private ctrl?: AbortController;
  private stopped = false;

  constructor(
    private readonly deps: PasskeyDeps,
    private readonly cb: { onDone(): void; onError(message: string): void },
    private readonly refreshMs = 4.5 * 60_000,
  ) {}

  /** Startet, wenn der Browser es kann; liefert, ob Conditional UI läuft */
  async start(): Promise<boolean> {
    if (this.stopped || !(await this.deps.conditionalAvailable()) || this.stopped) return false;
    void this.loop();
    return true;
  }

  /** Beenden (Seite verlassen, Schaltfläche oder zweiter Schritt braucht den Systemdialog) */
  stop() {
    this.stopped = true;
    this.ctrl?.abort();
  }

  get running() { return !this.stopped; }

  private async loop() {
    while (!this.stopped) {
      const ctrl = this.ctrl = new AbortController();
      let o: ServerRequestOptions;
      try { o = await this.deps.options(); } catch { this.stopped = true; return; }
      if (this.stopped) return;
      const timer = setTimeout(() => ctrl.abort(), this.refreshMs);
      try {
        const cred = await this.deps.get({ publicKey: requestOptions(o), mediation: "conditional", signal: ctrl.signal } as CredentialRequestOptions);
        clearTimeout(timer);
        if (this.stopped) return;
        if (!cred) continue;
        await this.deps.finish(assertionJSON(cred as PublicKeyCredential));
        if (this.stopped) return;
        this.stopped = true;
        this.cb.onDone();
        return;
      } catch (e) {
        clearTimeout(timer);
        if (this.stopped) return;
        if (aborted(e) && ctrl.signal.aborted) continue; // neue Challenge
        // Abbruch im Systemdialog: still weiter; abgelehnter Passkey: Hinweis zeigen
        const name = (e as { name?: string }).name;
        if (name !== "NotAllowedError" && name !== "AbortError") this.cb.onError(passkeyError(e));
        await this.deps.wait(1000); // keine Dauerschleife, falls der Browser sofort ablehnt
      }
    }
  }
}
