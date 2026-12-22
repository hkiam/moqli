/**
 * Datenbankzugriff: PostgreSQL über `pg` (Betrieb) oder eingebettet über PGlite (Einzelserver, Tests).
 * Bewusst schlankes SQL statt ORM – siehe docs/adr/0005-datenhaltung.md.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { migrations } from "./schema.ts";

export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Erste Zeile oder undefined. */
  one<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T | undefined>;
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
}

export interface Database extends Sql {
  kind: "postgres" | "pglite";
  close(): Promise<void>;
}

type Q = <T>(text: string, params?: unknown[]) => Promise<T[]>;
const withOne = (query: Q) => <T>(text: string, params?: unknown[]) => query<T>(text, params).then((r) => r[0]);

/**
 * url: postgres://… → externer Server; "memory" → flüchtig (Tests); sonst Verzeichnis für PGlite.
 */
export async function openDatabase(url: string): Promise<Database> {
  let db: Database;
  if (/^postgres(ql)?:\/\//.test(url)) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pg.types.setTypeParser(20, (v) => Number(v)); // bigint (count, bigserial) als Zahl
    const q: Q = async <T>(text: string, params?: unknown[]) => (await pool.query(text, params as unknown[])).rows as T[];
    db = {
      kind: "postgres",
      query: q,
      one: withOne(q),
      async tx(fn) {
        const client = await pool.connect();
        const cq: Q = async <T>(text: string, params?: unknown[]) => (await client.query(text, params as unknown[])).rows as T[];
        const inner: Sql = { query: cq, one: withOne(cq), tx: (f) => f(inner) };
        try {
          await client.query("begin");
          const r = await fn(inner);
          await client.query("commit");
          return r;
        } catch (e) {
          await client.query("rollback");
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    let unlock = () => {};
    if (url !== "memory") {
      mkdirSync(url, { recursive: true });
      unlock = lockDataDir(url);
    }
    const lite = await PGlite.create(url === "memory" ? undefined : url);
    const q: Q = async <T>(text: string, params?: unknown[]) => (await lite.query<T>(text, params)).rows;
    db = {
      kind: "pglite",
      query: q,
      one: withOne(q),
      tx: (fn) => lite.transaction(async (t) => {
        const tq: Q = async <T>(text: string, params?: unknown[]) => (await t.query<T>(text, params)).rows;
        const inner: Sql = { query: tq, one: withOne(tq), tx: (f) => f(inner) };
        return fn(inner);
      }),
      close: async () => { try { await lite.close(); } finally { unlock(); } },
    };
  }
  await migrate(db);
  return db;
}

async function migrate(db: Database) {
  await db.query("create table if not exists schema_migrations (version int primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.query<{ version: number }>("select version from schema_migrations")).map((r) => r.version));
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    await db.tx(async (sql) => {
      for (const stmt of m.up.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);
      await sql.query("insert into schema_migrations (version) values ($1)", [m.version]);
    });
  }
}

/**
 * Eingebettetes PostgreSQL verträgt nur einen Prozess je Datenverzeichnis. Ein zweiter Server auf demselben
 * Verzeichnis (etwa auf anderem Port) überschreibt sonst unbemerkt Daten. Die Sperrdatei nennt die PID; eine
 * Sperre eines beendeten Prozesses wird übernommen.
 */
export function lockDataDir(dir: string): () => void {
  const file = join(dir, "moqli-server.lock");
  try {
    const pid = Number(readFileSync(file, "utf8").trim());
    if (pid && pid !== process.pid) {
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch (e) { alive = (e as NodeJS.ErrnoException).code === "EPERM"; }
      if (alive) throw new Error(`Datenverzeichnis ${dir} wird bereits von Prozess ${pid} benutzt. Zwei Server auf derselben eingebetteten Datenbank verlieren Daten – den anderen Server beenden oder MOQLI_DATA_DIR ändern.`);
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  writeFileSync(file, String(process.pid));
  return () => { try { if (readFileSync(file, "utf8").trim() === String(process.pid)) rmSync(file); } catch { /* weg */ } };
}
