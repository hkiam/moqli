/**
 * Blockaden des Eventloops erkennen (Lastbefund 29.11.2026): Der Server arbeitet in einem Thread; rechnet eine Anfrage
 * lange am Stück, warten alle anderen – im Browser erscheint dann „Das Laden wartet auf eine freie Verbindung“. Ein
 * Taktgeber misst die Verspätung; ab `thresholdMs` steht eine Warnung im Log mit den Anfragen, die in dem Moment liefen
 * oder kurz zuvor endeten (Methode, Pfad, MCP-Werkzeug, Laufzeit) – der Taktgeber kommt erst nach der Blockade zum
 * Zug, dann ist die verursachende Anfrage oft schon beendet.
 */
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";

export interface InFlight { method: string; url: string; tool?: string; start: number; end?: number }

export interface LoopLagOptions { thresholdMs?: number; intervalMs?: number; now?: () => number }

/** Laufende Anfragen samt MCP-Werkzeug mitschreiben und Blockaden melden; liefert eine Stopp-Funktion */
export function watchLoopLag(app: FastifyInstance, log: FastifyBaseLogger, opts: LoopLagOptions = {}): { stop(): void; inFlight: Map<FastifyRequest, InFlight> } {
  const threshold = opts.thresholdMs ?? 1000;
  const interval = opts.intervalMs ?? 200;
  const now = opts.now ?? (() => performance.now());
  const inFlight = new Map<FastifyRequest, InFlight>();
  app.addHook("onRequest", async (req) => { inFlight.set(req, { method: req.method, url: req.url.slice(0, 200), start: now() }); });
  app.addHook("preHandler", async (req) => {
    const e = inFlight.get(req);
    const body = req.body as { method?: unknown; params?: { name?: unknown } } | undefined;
    if (e && body?.method === "tools/call" && typeof body.params?.name === "string") e.tool = body.params.name;
  });
  /** zuletzt beendete Anfragen (für Blockaden, die mit der Anfrage endeten) */
  const recent: InFlight[] = [];
  const done = async (req: FastifyRequest) => {
    const e = inFlight.get(req);
    inFlight.delete(req);
    if (!e) return;
    recent.push({ ...e, end: now() });
    if (recent.length > 50) recent.shift();
  };
  app.addHook("onResponse", done);
  app.addHook("onRequestAbort", done);
  let last = now();
  const timer = setInterval(() => {
    const t = now();
    const lag = t - last - interval;
    last = t;
    if (lag < threshold) return;
    // alle Anfragen, die im blockierten Zeitraum liefen
    const from = t - lag;
    const running = [...recent.filter((e) => e.end! >= from), ...inFlight.values()]
      .sort((a, b) => a.start - b.start)
      .slice(0, 10)
      .map((e) => ({ method: e.method, url: e.url, ...(e.tool ? { tool: e.tool } : {}), ms: Math.round((e.end ?? t) - e.start), ...(e.end ? { done: true } : {}) }));
    log.warn({ lagMs: Math.round(lag), running }, running.length ? "Eventloop blockiert" : "Eventloop blockiert (keine Anfrage aktiv – Hintergrundarbeit)");
  }, interval);
  timer.unref();
  app.addHook("onClose", async () => { clearInterval(timer); });
  return { stop: () => clearInterval(timer), inFlight };
}
