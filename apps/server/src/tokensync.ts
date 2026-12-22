/**
 * Token-Abgleich mit einem Git-Repository (für CI): `pull` schreibt die Tokens der Datei ins Repo (JSON, CSS,
 * Tailwind oder das Style-Dictionary-Paket), `push` spielt eine DTCG-Datei aus dem Repo in den Live-Stand zurück.
 * Committen und Pull Requests übernimmt die CI mit Git; geschrieben wird nur, was sich geändert hat.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { unzipSync } from "fflate";

export interface SyncTarget { server: string; file: string; token: string; fetch?: typeof fetch }
export type PullFormat = "json" | "css" | "tailwind" | "style-dictionary";

const DEFAULT_NAME: Record<Exclude<PullFormat, "style-dictionary">, string> = { json: "tokens.json", css: "tokens.css", tailwind: "tokens.css" };

async function call(t: SyncTarget, path: string, init: RequestInit = {}) {
  const res = await (t.fetch ?? fetch)(`${t.server.replace(/\/$/, "")}/api/files/${encodeURIComponent(t.file)}${path}`, {
    ...init, headers: { authorization: `Bearer ${t.token}`, ...(init.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) throw new Error(`Server: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res;
}

/** Datei nur schreiben, wenn sich der Inhalt ändert */
async function put(path: string, data: Uint8Array): Promise<boolean> {
  const old = await readFile(path).catch(() => undefined);
  if (old && Buffer.compare(old, Buffer.from(data)) === 0) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  return true;
}

/**
 * Tokens holen. `dest`: Datei (json/css/tailwind; ein Ordner bekommt tokens.json bzw. tokens.css) oder Ordner
 * für das Style-Dictionary-Paket. Liefert die geänderten Dateien.
 */
export async function tokensPull(t: SyncTarget, dest: string, format: PullFormat = "json"): Promise<{ changed: string[]; files: number; count: number }> {
  const res = await call(t, `/tokens?format=${format}`);
  const count = Number(res.headers.get("x-moqli-token-count") ?? 0);
  const body = new Uint8Array(await res.arrayBuffer());
  if (format === "style-dictionary") {
    const entries = unzipSync(body);
    const changed: string[] = [];
    let files = 0;
    for (const [name, data] of Object.entries(entries)) {
      if (name.endsWith("/")) continue;
      // oberster Ordner im ZIP („<Datei>-tokens/“) entfällt
      const rel = normalize(name.split("/").slice(1).join("/"));
      if (!rel || rel.startsWith("..") || rel.startsWith(sep)) continue;
      files++;
      const target = join(dest, rel);
      if (await put(target, data)) changed.push(target);
    }
    return { changed, files, count };
  }
  const target = /\.(json|css)$/i.test(dest) ? dest : join(dest, DEFAULT_NAME[format]);
  return { changed: (await put(target, body)) ? [target] : [], files: 1, count };
}

export interface PushResult { created: number; updated: number; skipped: number; collections: number; warnings: string[]; dryRun: boolean }

/** DTCG-Datei (auch Tokens Studio) in den Live-Stand der Datei übernehmen */
export async function tokensPush(t: SyncTarget, src: string, opts: { mode?: string | undefined; collection?: string | undefined; dryRun?: boolean | undefined } = {}): Promise<PushResult> {
  let json: unknown;
  try { json = JSON.parse(await readFile(src, "utf8")); } catch (e) { throw new Error(`${src}: kein gültiges JSON (${(e as Error).message})`); }
  const q = new URLSearchParams();
  if (opts.mode) q.set("mode", opts.mode);
  if (opts.collection) q.set("collection", opts.collection);
  if (opts.dryRun) q.set("dryRun", "1");
  const res = await call(t, `/tokens${q.size ? `?${q}` : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(json) });
  return (await res.json()) as PushResult;
}
