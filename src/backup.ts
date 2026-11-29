import { copyFile, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { ROOT } from "./config.ts";
import { TZ } from "./schedule.ts";

/**
 * Copias de seguridad. Una al día (y cuando se pide): la base de datos entera, comprobada antes de
 * darla por buena, y los archivos nuevos o cambiados de las piezas, la biblioteca y la configuración.
 * Se guardan las últimas 14 bases; de los archivos copiados nunca se borra nada. Las claves no se
 * copian: están en las variables de Windows. La carpeta se cambia con AGENTES_COPIAS.
 */

export const KEEP = 14;
const FOLDERS = ["piezas", "conocimiento", "config"];
const DB_NAME = /^agentes-\d{4}-\d{2}-\d{2}_\d{6}\.db$/;

export type BackupStatus = { fecha: string; base: string; archivos_copiados: number; archivos_total: number };
export type BackupInfo = { carpeta: string; ultima: BackupStatus | null; error: { fecha: string; mensaje: string } | null; bases: number };

export function backupDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.AGENTES_COPIAS?.trim() || join(env.LOCALAPPDATA || join(homedir(), ".local", "share"), "Elevatec", "copias-agentes");
}

const stamp = (d: Date) => d.toLocaleString("sv-SE", { timeZone: TZ }).replace(" ", "_").replace(/:/g, "");
const day = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: TZ });

function readState(dir: string): Pick<BackupInfo, "ultima" | "error"> {
  try {
    const s = JSON.parse(readFileSync(join(dir, "estado.json"), "utf8")) as Partial<BackupInfo>;
    return { ultima: s.ultima ?? null, error: s.error ?? null };
  } catch {
    return { ultima: null, error: null };
  }
}

export async function backupInfo(dir = backupDir()): Promise<BackupInfo> {
  const files = existsSync(dir) ? await readdir(dir) : [];
  return { carpeta: dir, ...readState(dir), bases: files.filter((f) => DB_NAME.test(f)).length };
}

/** Toca copia si la última buena no es de hoy (hora de Madrid) o si ya no está su archivo. */
export function backupDue(dir = backupDir(), now = new Date()): boolean {
  const { ultima } = readState(dir);
  return !ultima || day(new Date(ultima.fecha)) !== day(now) || !existsSync(join(dir, ultima.base));
}

/** Copia los archivos nuevos o cambiados. Cada uno se escribe aparte y se renombra al terminar. */
async function mirror(from: string, to: string, count: { copied: number; total: number }): Promise<void> {
  if (!existsSync(from)) return;
  await mkdir(to, { recursive: true });
  for (const e of await readdir(from, { withFileTypes: true })) {
    const src = join(from, e.name);
    const dst = join(to, e.name);
    if (e.isDirectory()) {
      // Carpeta temporal de un reel que se está montando.
      if (e.name !== "_trabajo") await mirror(src, dst, count);
      continue;
    }
    if (!e.isFile()) continue;
    let a: Awaited<ReturnType<typeof stat>>;
    try {
      a = await stat(src);
      count.total++;
      const b = existsSync(dst) ? await stat(dst) : null;
      if (b && b.size === a.size && Math.abs(Number(b.mtimeMs) - Number(a.mtimeMs)) < 2000) continue;
      await copyFile(src, dst + ".parcial");
    } catch (err) {
      // Un archivo que se borra mientras se copia no es un fallo; cualquier otro error, sí.
      if ((err as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(src)) continue;
      throw err;
    }
    await utimes(dst + ".parcial", a.atime, a.mtime);
    await rename(dst + ".parcial", dst);
    count.copied++;
  }
}

async function copyDatabase(db: DatabaseSync, target: string): Promise<void> {
  const tmp = target + ".parcial";
  try {
    await rm(tmp, { force: true });
    await backup(db, tmp);
    const copy = new DatabaseSync(tmp);
    try {
      // Un solo archivo, sin los auxiliares -wal y -shm.
      copy.exec("PRAGMA journal_mode = DELETE");
      const ok = copy.prepare("PRAGMA integrity_check").get() as { integrity_check?: string };
      if (ok.integrity_check !== "ok") throw new Error("la copia de la base de datos no ha pasado la comprobación");
      if (!copy.prepare("SELECT name FROM sqlite_master WHERE name = 'agent_runs'").get()) throw new Error("la copia de la base de datos está vacía");
    } finally {
      copy.close();
    }
    await rename(tmp, target);
  } finally {
    for (const f of [tmp, tmp + "-wal", tmp + "-shm", tmp + "-journal"]) await rm(f, { force: true });
  }
}

let running: Promise<BackupStatus> | null = null;

/** Hace una copia completa. Si ya hay una en marcha, espera a esa. */
export function makeBackup(db: DatabaseSync, opts: { dir?: string; root?: string; now?: Date } = {}): Promise<BackupStatus> {
  running ??= doBackup(db, opts).finally(() => (running = null));
  return running;
}

async function doBackup(db: DatabaseSync, opts: { dir?: string; root?: string; now?: Date }): Promise<BackupStatus> {
  const dir = resolve(opts.dir ?? backupDir());
  const root = resolve(opts.root ?? ROOT);
  const now = opts.now ?? new Date();
  const rel = relative(root, dir);
  if (!rel || (!rel.startsWith("..") && !isAbsolute(rel))) throw new Error("La carpeta de copias no puede estar dentro de la carpeta de los agentes (revisa AGENTES_COPIAS)");
  await mkdir(dir, { recursive: true });
  const previous = readState(dir);
  try {
    const base = `agentes-${stamp(now)}.db`;
    await copyDatabase(db, join(dir, base));
    const count = { copied: 0, total: 0 };
    for (const f of FOLDERS) await mirror(join(root, f), join(dir, "archivos", f), count);
    const status: BackupStatus = { fecha: now.toISOString(), base, archivos_copiados: count.copied, archivos_total: count.total };
    writeFileSync(join(dir, "estado.json"), JSON.stringify({ ultima: status, error: null }, null, 2));
    // Las antiguas se borran al final, cuando la nueva ya está comprobada.
    const old = (await readdir(dir)).filter((f) => DB_NAME.test(f)).sort().reverse().slice(KEEP);
    for (const f of old) await rm(join(dir, f), { force: true });
    return status;
  } catch (e) {
    const mensaje = e instanceof Error ? e.message : String(e);
    writeFileSync(join(dir, "estado.json"), JSON.stringify({ ultima: previous.ultima, error: { fecha: now.toISOString(), mensaje } }, null, 2));
    throw e;
  }
}
