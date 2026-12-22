/** Zustellungen eines Webhooks (Welle 15.4): die letzten 20 mit Zeit, Ereignis, Status, Dauer, Antwortauszug; erneut senden, Test senden. */
import { Fragment, useCallback, useEffect, useState } from "react";
import { Badge, Button, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { ArrowClockwiseRegular, ChevronDownRegular, ChevronRightRegular, SendRegular } from "@fluentui/react-icons";
import { api, type Webhook, type WebhookDelivery } from "./api.ts";
import { deliveryStatus, fmtDuration } from "./admin15.ts";
import { attempt, ErrorNote, fmtDate, Modal, notify, relTime } from "./ui.tsx";

const EVENT: Record<string, string> = { ping: "Test (ping)", "version.created": "Neue Version", "dev_status.changed": "Dev-Status", "code.linked": "Code-Link", "comment.created": "Kommentar", "review.requested": "Freigabe angefordert", "review.decided": "Freigabe entschieden", "review.cancelled": "Freigabe zurückgezogen" };

/** Ergebnis als kurze Meldung, z. B. nach „Test senden“ */
export function notifyDelivery(d: WebhookDelivery, what = "Test") {
  const s = deliveryStatus(d);
  notify(d.error ? `${what} fehlgeschlagen: ${d.error}` : `${what} zugestellt (${s.text}, ${fmtDuration(d.durationMs)})`, d.error ? "error" : "success");
}

/** „Test senden“ für eine Verbindung; meldet das Ergebnis */
export async function sendWebhookTest(hook: Pick<Webhook, "id">, onDone?: () => void) {
  const d = await api.testWebhook(hook.id);
  notifyDelivery(d);
  onDone?.();
}

export function WebhookDeliveries({ hook, canTest, onClose, onChanged }: { hook: Webhook; canTest: boolean; onClose(): void; onChanged(): void }) {
  const [list, setList] = useState<WebhookDelivery[]>();
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.webhookDeliveries(hook.id).then(setList).catch((e: Error) => setError(e.message)), [hook.id]);
  useEffect(() => { void reload(); }, [reload]);
  const run = (key: string, fn: () => Promise<unknown>) => { setBusy(key); void attempt(fn, setError).finally(() => { setBusy(undefined); void reload(); onChanged(); }); };

  return (
    <Modal title="Zustellungen" onClose={onClose} wide>
      <div className="section-head">
        <p className="muted"><code className="small">{hook.url}</code><br /><small>Die letzten 20 Zustellungen, neueste zuerst. Fehlgeschlagene Ereignisse werden nach 5 s und 30 s wiederholt; Tests und erneutes Senden laufen einmal.</small></p>
        <span className="nowrap">
          <Button size="small" appearance="subtle" icon={<ArrowClockwiseRegular />} onClick={() => void reload()}>Aktualisieren</Button>
          {canTest && <Button size="small" icon={<SendRegular />} disabled={!!busy} onClick={() => run("test", async () => { const d = await api.testWebhook(hook.id); notifyDelivery(d); setOpen(d.id); })}>{busy === "test" ? "Sendet …" : "Test senden"}</Button>}
        </span>
      </div>
      <ErrorNote error={error} />
      {list && !list.length && <p className="muted">Noch keine Zustellungen. {canTest ? "Mit „Test senden“ prüfen, ob das Ziel erreichbar ist." : ""}</p>}
      {!!list?.length && (
        <Table size="small" aria-label="Zustellungen" className="deliveries">
          <TableHeader><TableRow><TableHeaderCell>Zeit</TableHeaderCell><TableHeaderCell>Ereignis</TableHeaderCell><TableHeaderCell>Status</TableHeaderCell><TableHeaderCell>Dauer</TableHeaderCell><TableHeaderCell /></TableRow></TableHeader>
          <TableBody>
            {list.map((d) => {
              const s = deliveryStatus(d);
              const expanded = open === d.id;
              return (
                <Fragment key={d.id}>
                  <TableRow className="delivery-row" onClick={() => setOpen(expanded ? undefined : d.id)} aria-expanded={expanded}>
                    <TableCell><span className="nowrap">{expanded ? <ChevronDownRegular /> : <ChevronRightRegular />} <span title={fmtDate(d.at)}>{relTime(d.at)}</span></span></TableCell>
                    <TableCell>{EVENT[d.event] ?? d.event}{d.redelivery && <Badge appearance="outline" size="small" className="ml">erneut</Badge>}{d.attempt > 1 && <Badge appearance="outline" size="small" className="ml">Versuch {d.attempt}</Badge>}</TableCell>
                    <TableCell><Badge appearance="tint" size="small" color={s.color} title={d.error ?? undefined}>{s.text}</Badge></TableCell>
                    <TableCell><small>{fmtDuration(d.durationMs)}</small></TableCell>
                    <TableCell className="ta-right">
                      <Button size="small" appearance="subtle" disabled={!!busy} onClick={(e) => { e.stopPropagation(); run(d.id, async () => { const r = await api.redeliverWebhook(hook.id, d.id); notifyDelivery(r, "Erneute Zustellung"); setOpen(r.id); }); }}>
                        {busy === d.id ? "Sendet …" : "Erneut senden"}
                      </Button>
                    </TableCell>
                  </TableRow>
                  {expanded && (
                    <TableRow className="delivery-detail">
                      <TableCell colSpan={5}>
                        <div className="small"><span className="muted">Zeit:</span> {fmtDate(d.at)}{d.error && <> · <span className="muted">Fehler:</span> {d.error}</>}</div>
                        <div className="small muted">Antwort{d.response && d.response.length > 500 ? " (gekürzt)" : ""}:</div>
                        <pre className="delivery-response">{d.response ?? "(leer)"}</pre>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Modal>
  );
}
