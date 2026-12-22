/**
 * Folgen über Dateien hinweg: Wechselt eine gefolgte Person in eine andere Datei, bekommt ihr Viewer dort eine neue
 * Verbindung (der Viewer wird je Datei neu aufgebaut). Damit die Folgenden sie wiederfinden, legt sie die ID der neuen
 * Verbindung vorher fest (`leaderFor`) und schickt sie mit der Übergabe; die Folgenden merken sich, wem sie in der
 * Zieldatei folgen (`followFor`). Beide Einträge gelten nur kurz und nur für die genannte Datei.
 */
const TTL_MS = 30_000;

interface Leader { fileId: string; clientId: string; spotlight: boolean; at: number }
interface Follow { fileId: string; clientId: string; spotlight: boolean; name?: string; at: number }

let leader: Leader | undefined;
let follow: Follow | undefined;

const fresh = <T extends { fileId: string; at: number }>(e: T | undefined, fileId: string) => (e && e.fileId === fileId && Date.now() - e.at < TTL_MS ? e : undefined);

/** gefolgte Person: Verbindung für die Zieldatei festlegen (vor dem Wechsel) */
export function handOver(fileId: string, spotlight: boolean): string {
  const clientId = crypto.randomUUID();
  leader = { fileId, clientId, spotlight, at: Date.now() };
  return clientId;
}
/** Folgende: in der Zieldatei der Verbindung `clientId` weiter folgen */
export function followInto(fileId: string, clientId: string, spotlight: boolean, name?: string): void {
  follow = { fileId, clientId, spotlight, ...(name ? { name } : {}), at: Date.now() };
}

/** beim Öffnen der Datei lesen (mehrfach möglich, z. B. doppelter Aufruf im Strict Mode); `clear` nach dem Einhängen */
export function leaderFor(fileId: string): Leader | undefined { return fresh(leader, fileId); }
export function followFor(fileId: string): Follow | undefined { return fresh(follow, fileId); }
export function clearHandoff(fileId: string): void {
  if (leader?.fileId === fileId) leader = undefined;
  if (follow?.fileId === fileId) follow = undefined;
}
