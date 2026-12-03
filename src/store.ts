import type { Draft, DraftKind, DraftStatus, DraftVersion, PieceSpec } from "./drafts.ts";
import type { Evidence } from "./evidence.ts";
import type { Dato, DraftReview } from "./factcheck.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { Task, TaskInput } from "./schedule.ts";

/**
 * Almacén de los agentes. En local es SQLite (incluido en Node, sin dependencias) con las
 * mismas tablas que la migración del panel (agent_threads, agent_messages, agent_runs, ig_*):
 * para llevar los agentes al panel basta con otra implementación de `Store` sobre Supabase.
 * Los métodos son async por eso mismo, aunque SQLite responda al momento.
 */

export type Thread = { id: string; brand: string; title: string; created_at: string; updated_at: string };

export type MessageRole = "user" | "assistant" | "handoff";
export type Message = {
  id: string;
  thread_id: string;
  run_id: string | null;
  role: MessageRole;
  agent: string;
  content: string;
  meta: Record<string, unknown>;
  created_at: string;
};
export type NewMessage = Omit<Message, "id" | "created_at" | "meta" | "run_id"> & {
  run_id?: string | null;
  meta?: Record<string, unknown>;
};

export type RunStatus = "running" | "done" | "failed";
export type Run = {
  id: string;
  thread_id: string;
  status: RunStatus;
  state: unknown;
  activity: string | null;
  steps: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  model: string | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
};
export type RunPatch = Partial<Omit<Run, "id" | "thread_id" | "created_at">>;

export type IgProfile = {
  username: string;
  ig_id: string | null;
  name: string | null;
  biography: string | null;
  website: string | null;
  profile_picture_url: string | null;
  followers_count: number | null;
  follows_count: number | null;
  media_count: number | null;
  stats: unknown;
  tracked: boolean;
  last_error: string | null;
  fetched_at: string | null;
  created_at: string;
};
export type IgProfileInput = Omit<IgProfile, "tracked" | "last_error" | "created_at">;

export type IgPost = {
  id: string;
  username: string | null;
  hashtag: string | null;
  caption: string | null;
  media_type: string | null;
  media_product_type: string | null;
  permalink: string | null;
  posted_at: string | null;
  like_count: number | null;
  comments_count: number | null;
  view_count: number | null;
  engagement: number | null;
  fetched_at: string;
};

export type Snapshot = {
  username: string;
  taken_on: string;
  followers_count: number | null;
  media_count: number | null;
  avg_engagement: number | null;
};

export type NewsRow = {
  link: string;
  title: string;
  source: string;
  published_at: string | null;
  summary: string;
};

/** Lo que el usuario enseña a cada agente: textos aprobados y correcciones convertidas en reglas. */
export type Example = { id: string; agent: string; task: string; content: string; created_at: string };
export type Rule = { id: string; agent: string; rule: string; created_at: string };

/** Evento guardado de un encargo (ver TraceEvent en engine.ts). */
export type RunEvent = {
  run_id: string;
  step: number;
  seq: number;
  agent: string;
  kind: string;
  name: string | null;
  detail: string | null;
  ok: boolean | null;
  ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  created_at: string;
};
export type RunSummary = Omit<Run, "state"> & {
  title: string;
  brand: string;
  rating: string | null;
  review: { approved?: boolean; corrected?: boolean; skipped?: boolean; problems?: string[] } | null;
  tool_errors: number;
  /** Lo que pidió la persona (el principio). */
  request: string | null;
  /** Agentes que participaron, por orden de entrada (vacío si es anterior al seguimiento). */
  agents: string[];
};
export type TraceStats = {
  runs: number;
  failed: number;
  cost_usd: number;
  rated_up: number;
  rated_down: number;
  corrected_by_lupa: number;
  per_agent: { agent: string; calls: number; cost_usd: number; ms: number }[];
  per_tool: { name: string; calls: number; errors: number; ms: number; cost_usd: number }[];
};

export type Spend = { runs: number; cost_usd: number; input_tokens: number; output_tokens: number };

export interface Store {
  createThread(t: { title: string; brand: string }): Promise<Thread>;
  getThread(id: string): Promise<Thread | null>;
  listThreads(limit?: number): Promise<Thread[]>;
  deleteThread(id: string): Promise<void>;
  touchThread(id: string): Promise<void>;
  addMessages(messages: NewMessage[]): Promise<void>;
  listMessages(threadId: string): Promise<Message[]>;
  /** Últimos mensajes de usuario y de Atlas, del más antiguo al más reciente. */
  history(threadId: string, limit: number): Promise<{ role: "user" | "assistant"; content: string }[]>;
  createRun(threadId: string, state: unknown, activity: string): Promise<Run>;
  getRun(id: string): Promise<Run | null>;
  updateRun(id: string, patch: RunPatch): Promise<void>;
  runningRuns(threadId?: string): Promise<Run[]>;
  spend(sinceIso: string): Promise<Spend>;
  /** Gasto por agente (lo que piensan) y por herramienta (voz, búsquedas, comprobaciones…). */
  spendBreakdown(sinceIso: string): Promise<{ agentes: { agente: string; coste_usd: number }[]; herramientas: { herramienta: string; usos: number; coste_usd: number }[] }>;

  getProfile(username: string): Promise<IgProfile | null>;
  /** Inserta o actualiza el perfil sin tocar el seguimiento ni la fecha de alta. */
  saveProfile(p: IgProfileInput): Promise<IgProfile>;
  setProfileError(username: string, message: string): Promise<void>;
  /** false si el perfil no existe. */
  setTracked(username: string, tracked: boolean): Promise<boolean>;
  listProfiles(opts?: { trackedOnly?: boolean }): Promise<IgProfile[]>;
  /** keepExisting: no pisa publicaciones ya guardadas (p. ej. las de hashtag, que no traen autor). */
  savePosts(posts: IgPost[], opts?: { keepExisting?: boolean }): Promise<void>;
  saveSnapshot(s: Snapshot): Promise<void>;
  /** Del más reciente al más antiguo. */
  snapshots(username: string, limit: number): Promise<Snapshot[]>;
  /** Fecha e interacción de las últimas publicaciones guardadas de una cuenta. */
  postTimes(username: string, limit: number): Promise<{ posted_at: string | null; engagement: number | null }[]>;
  getHashtag(tag: string): Promise<{ hashtag: string; hashtag_id: string } | null>;
  countHashtagsSince(sinceIso: string): Promise<number>;
  /** Alta del hashtag o, si ya existe, actualiza la fecha de la última consulta. */
  saveHashtag(tag: string, hashtagId: string): Promise<void>;
  saveNews(items: NewsRow[]): Promise<void>;
  /** Borra perfiles, publicaciones e histórico cuyo usuario o id empieza por `prefix`. Devuelve los perfiles borrados. */
  deleteIgByPrefix(prefix: string): Promise<number>;

  addRunEvents(runId: string, step: number, events: Omit<RunEvent, "run_id" | "step" | "seq" | "created_at">[]): Promise<void>;
  listRunEvents(runId: string): Promise<RunEvent[]>;
  /** Del más reciente al más antiguo; con `sinceIso`, solo los creados desde entonces. */
  listRuns(limit?: number, sinceIso?: string): Promise<RunSummary[]>;
  traceStats(sinceIso: string): Promise<TraceStats>;
  listTasks(): Promise<Task[]>;
  getTask(id: string): Promise<Task | null>;
  createTask(t: TaskInput): Promise<Task>;
  updateTask(id: string, patch: Partial<TaskInput> & { last_run_at?: string; last_thread_id?: string }): Promise<void>;
  deleteTask(id: string): Promise<void>;
  /** Crea las tareas por defecto la primera vez (aunque luego se borren, no vuelven). */
  seedTasks(defaults: TaskInput[]): Promise<number>;
  getMessage(id: string): Promise<Message | null>;
  /** Mezcla `patch` en el meta del mensaje (valoración, revisión…). */
  updateMessageMeta(id: string, patch: Record<string, unknown>): Promise<void>;
  addExample(e: { agent: string; task: string; content: string }): Promise<Example>;
  listExamples(agent?: string): Promise<Example[]>;
  deleteExample(id: string): Promise<void>;
  addRule(agent: string, rule: string): Promise<Rule>;
  listRules(agent?: string): Promise<Rule[]>;
  deleteRule(id: string): Promise<void>;

  createDraft(d: NewDraft): Promise<Draft>;
  getDraft(id: string): Promise<Draft | null>;
  /** Del más reciente al más antiguo. */
  listDrafts(filter?: { brand?: string; runId?: string }): Promise<Draft[]>;
  /**
   * Cambia el contenido y sube la versión, solo si sigue en `version` y se puede editar.
   * Devuelve el guion nuevo, o null si alguien lo ha cambiado, montado o descartado mientras tanto.
   */
  editDraft(id: string, version: number, patch: DraftContent): Promise<Draft | null>;
  /** Guarda la comprobación solo si sigue siendo la de esa versión. */
  saveDraftReview(id: string, review: DraftReview): Promise<void>;
  /** Cambia de estado solo si está en `version` y en uno de los estados `from`. Evita montar dos veces. */
  moveDraft(id: string, version: number, from: DraftStatus[], to: DraftStatus): Promise<boolean>;
  setDraft(id: string, patch: { status?: DraftStatus; piece_id?: string | null; error?: string | null }): Promise<void>;
  /** Al arrancar: los que se quedaron a medio montar vuelven a poder aprobarse. Devuelve cuántos. */
  recoverDrafts(): Promise<number>;
  /** Todas las versiones de un guion, de la más reciente a la primera. */
  listDraftVersions(id: string): Promise<DraftVersion[]>;
  /** Las fuentes que tenía un guion en una versión (null si es anterior a guardarlas). */
  draftVersionEvidence(id: string, version: number): Promise<Evidence[] | null>;
  listPieceMeta(brand: string): Promise<PieceMeta[]>;
  setPieceMeta(brand: string, m: PieceMeta): Promise<void>;
  /** Suma un coste posterior al encargo (montar una pieza, comprobarla otra vez) y lo apunta en su seguimiento. */
  addRunCost(runId: string, usd: number, event: { agent: string; name: string; detail: string; ok: boolean; ms: number }): Promise<void>;
}

export type DraftContent = { title: string; spec: PieceSpec; datos: Dato[]; evidence?: Evidence[]; updated_by: Draft["updated_by"] };
export type NewDraft = DraftContent & { brand: string; kind: DraftKind; evidence: Evidence[]; thread_id?: string | null; run_id?: string | null; origin?: string | null };
/** Estado de una pieza montada. Las que no tienen están «lista». */
export type PieceMeta = { piece_id: string; status: "lista" | "publicada" | "archivada"; published_on: string | null; link: string | null };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_threads (
  id TEXT PRIMARY KEY, brand TEXT NOT NULL, title TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES agent_threads(id) ON DELETE CASCADE,
  run_id TEXT, role TEXT NOT NULL, agent TEXT NOT NULL, content TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_messages_thread_idx ON agent_messages(thread_id);
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES agent_threads(id) ON DELETE CASCADE,
  status TEXT NOT NULL, state TEXT NOT NULL, activity TEXT, steps INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0, model TEXT, error TEXT,
  created_at TEXT NOT NULL, completed_at TEXT
);
CREATE TABLE IF NOT EXISTS ig_profiles (
  username TEXT PRIMARY KEY, ig_id TEXT, name TEXT, biography TEXT, website TEXT,
  profile_picture_url TEXT, followers_count INTEGER, follows_count INTEGER, media_count INTEGER,
  stats TEXT NOT NULL DEFAULT '{}', tracked INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  fetched_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ig_posts (
  id TEXT PRIMARY KEY, username TEXT, hashtag TEXT, caption TEXT, media_type TEXT,
  media_product_type TEXT, permalink TEXT, posted_at TEXT, like_count INTEGER,
  comments_count INTEGER, view_count INTEGER, engagement REAL, fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ig_posts_username_idx ON ig_posts(username, posted_at);
CREATE TABLE IF NOT EXISTS ig_profile_snapshots (
  username TEXT NOT NULL REFERENCES ig_profiles(username) ON DELETE CASCADE,
  taken_on TEXT NOT NULL, followers_count INTEGER, media_count INTEGER, avg_engagement REAL,
  PRIMARY KEY (username, taken_on)
);
CREATE TABLE IF NOT EXISTS ig_hashtag_searches (
  hashtag TEXT PRIMARY KEY, hashtag_id TEXT NOT NULL,
  first_searched_at TEXT NOT NULL, last_searched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_run_events (
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE, step INTEGER NOT NULL, seq INTEGER NOT NULL,
  agent TEXT NOT NULL, kind TEXT NOT NULL, name TEXT, detail TEXT, ok INTEGER, ms INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, created_at TEXT NOT NULL,
  PRIMARY KEY (run_id, step, seq)
);
CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL, brand TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL, weekday INTEGER, monthday INTEGER, time TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, last_run_at TEXT, last_thread_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS piece_drafts (
  id TEXT PRIMARY KEY, brand TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  spec TEXT NOT NULL, datos TEXT NOT NULL, evidence TEXT NOT NULL, review TEXT,
  status TEXT NOT NULL, version INTEGER NOT NULL, updated_by TEXT NOT NULL,
  thread_id TEXT, run_id TEXT, piece_id TEXT, error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS piece_drafts_brand_idx ON piece_drafts(brand, status);
CREATE TABLE IF NOT EXISTS piece_draft_versions (
  draft_id TEXT NOT NULL REFERENCES piece_drafts(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  title TEXT NOT NULL, spec TEXT NOT NULL, datos TEXT NOT NULL, review TEXT,
  updated_by TEXT NOT NULL, created_at TEXT NOT NULL, evidence TEXT, PRIMARY KEY (draft_id, version)
);
CREATE TABLE IF NOT EXISTS piece_meta (
  brand TEXT NOT NULL, piece_id TEXT NOT NULL, status TEXT NOT NULL,
  published_on TEXT, link TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (brand, piece_id)
);
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agent_examples (
  id TEXT PRIMARY KEY, agent TEXT NOT NULL, task TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_rules (
  id TEXT PRIMARY KEY, agent TEXT NOT NULL, rule TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS radar_news (
  link TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, published_at TEXT,
  summary TEXT NOT NULL, fetched_at TEXT NOT NULL
);
`;

type Row = Record<string, unknown>;
type Value = string | number | null;
const now = () => new Date().toISOString();
const v = (x: unknown): Value => (x === undefined || x === null ? null : typeof x === "boolean" ? (x ? 1 : 0) : (x as Value));
const json = (s: unknown, fallback: unknown) => {
  try {
    return typeof s === "string" ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};

function toTask(r: Row): Task {
  return {
    ...(r as unknown as Task),
    weekday: r.weekday === null ? null : Number(r.weekday),
    monthday: r.monthday === null ? null : Number(r.monthday),
    enabled: r.enabled === 1,
  };
}

function toDraft(r: Row): Draft {
  return {
    ...(r as unknown as Draft),
    spec: json(r.spec, {}) as PieceSpec,
    datos: json(r.datos, []) as Dato[],
    evidence: json(r.evidence, []) as Evidence[],
    review: json(r.review, null) as DraftReview | null,
  };
}

function toMessage(r: Row): Message {
  return { ...(r as Omit<Message, "meta">), meta: json(r.meta, {}) as Record<string, unknown> };
}
function toRun(r: Row): Run {
  return { ...(r as Omit<Run, "state">), state: json(r.state, {}) };
}
function toProfile(r: Row): IgProfile {
  return { ...(r as Omit<IgProfile, "stats" | "tracked">), stats: json(r.stats, {}), tracked: r.tracked === 1 };
}

export class SqliteStore implements Store {
  db: DatabaseSync;

  /** `path` = fichero de la base, o ":memory:" para pruebas. */
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    // Columnas añadidas después de crear la tabla.
    if (!this.all("PRAGMA table_info(piece_drafts)").some((c) => c.name === "origin")) this.db.exec("ALTER TABLE piece_drafts ADD COLUMN origin TEXT");
    if (!this.all("PRAGMA table_info(piece_draft_versions)").some((c) => c.name === "evidence")) this.db.exec("ALTER TABLE piece_draft_versions ADD COLUMN evidence TEXT");
  }

  private all(sql: string, ...params: Value[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[];
  }
  private get(sql: string, ...params: Value[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }
  private run(sql: string, ...params: Value[]): number {
    return Number(this.db.prepare(sql).run(...params).changes);
  }

  async createThread(t: { title: string; brand: string }): Promise<Thread> {
    const row: Thread = { id: randomUUID(), brand: t.brand, title: t.title, created_at: now(), updated_at: now() };
    this.run("INSERT INTO agent_threads VALUES (?,?,?,?,?)", row.id, row.brand, row.title, row.created_at, row.updated_at);
    return row;
  }
  async getThread(id: string) {
    return (this.get("SELECT * FROM agent_threads WHERE id = ?", id) as Thread | undefined) ?? null;
  }
  async listThreads(limit = 40) {
    return this.all("SELECT * FROM agent_threads ORDER BY updated_at DESC LIMIT ?", limit) as Thread[];
  }
  async deleteThread(id: string) {
    this.run("DELETE FROM agent_threads WHERE id = ?", id);
  }
  async touchThread(id: string) {
    this.run("UPDATE agent_threads SET updated_at = ? WHERE id = ?", now(), id);
  }

  async addMessages(messages: NewMessage[]) {
    const stmt = this.db.prepare("INSERT INTO agent_messages VALUES (?,?,?,?,?,?,?,?)");
    for (const m of messages)
      stmt.run(randomUUID(), m.thread_id, v(m.run_id), m.role, m.agent, m.content, JSON.stringify(m.meta ?? {}), now());
  }
  async listMessages(threadId: string) {
    return this.all("SELECT * FROM agent_messages WHERE thread_id = ? ORDER BY rowid", threadId).map(toMessage);
  }
  async history(threadId: string, limit: number) {
    const rows = this.all(
      "SELECT role, content FROM agent_messages WHERE thread_id = ? AND role IN ('user','assistant') ORDER BY rowid DESC LIMIT ?",
      threadId,
      limit,
    ) as { role: "user" | "assistant"; content: string }[];
    return rows.reverse();
  }

  async createRun(threadId: string, state: unknown, activity: string): Promise<Run> {
    const id = randomUUID();
    this.run(
      "INSERT INTO agent_runs (id, thread_id, status, state, activity, created_at) VALUES (?,?,?,?,?,?)",
      id,
      threadId,
      "running",
      JSON.stringify(state),
      activity,
      now(),
    );
    return (await this.getRun(id))!;
  }
  async getRun(id: string) {
    const r = this.get("SELECT * FROM agent_runs WHERE id = ?", id);
    return r ? toRun(r) : null;
  }
  async updateRun(id: string, patch: RunPatch) {
    const entries = Object.entries(patch).filter(([, x]) => x !== undefined);
    if (!entries.length) return;
    const sets = entries.map(([k]) => `${k} = ?`).join(", ");
    const values = entries.map(([k, x]) => (k === "state" ? JSON.stringify(x) : v(x)));
    this.run(`UPDATE agent_runs SET ${sets} WHERE id = ?`, ...values, id);
  }
  async runningRuns(threadId?: string) {
    const rows = threadId
      ? this.all("SELECT * FROM agent_runs WHERE status = 'running' AND thread_id = ? ORDER BY created_at", threadId)
      : this.all("SELECT * FROM agent_runs WHERE status = 'running' ORDER BY created_at");
    return rows.map(toRun);
  }
  async spend(sinceIso: string): Promise<Spend> {
    const r = this.get(
      "SELECT COUNT(*) runs, COALESCE(SUM(cost_usd),0) cost_usd, COALESCE(SUM(input_tokens),0) input_tokens, COALESCE(SUM(output_tokens),0) output_tokens FROM agent_runs WHERE created_at >= ?",
      sinceIso,
    )!;
    return { runs: Number(r.runs), cost_usd: Number(r.cost_usd), input_tokens: Number(r.input_tokens), output_tokens: Number(r.output_tokens) };
  }

  async spendBreakdown(sinceIso: string) {
    const rows = (sql: string) => this.all(sql, sinceIso);
    return {
      agentes: rows(`SELECT e.agent agente, COALESCE(SUM(e.cost_usd),0) coste_usd FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id WHERE r.created_at >= ? AND e.kind IN ('modelo','revision') GROUP BY e.agent ORDER BY coste_usd DESC`)
        .map((r) => ({ agente: String(r.agente), coste_usd: Number(r.coste_usd) })),
      herramientas: rows(`SELECT e.name herramienta, COUNT(*) usos, COALESCE(SUM(e.cost_usd),0) coste_usd FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id WHERE r.created_at >= ? AND e.kind = 'herramienta' AND e.cost_usd > 0 GROUP BY e.name ORDER BY coste_usd DESC`)
        .map((r) => ({ herramienta: String(r.herramienta), usos: Number(r.usos), coste_usd: Number(r.coste_usd) })),
    };
  }
  async getProfile(username: string) {
    const r = this.get("SELECT * FROM ig_profiles WHERE username = ?", username);
    return r ? toProfile(r) : null;
  }
  async saveProfile(p: IgProfileInput): Promise<IgProfile> {
    this.run(
      `INSERT INTO ig_profiles (username, ig_id, name, biography, website, profile_picture_url, followers_count,
         follows_count, media_count, stats, last_error, fetched_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?,?)
       ON CONFLICT(username) DO UPDATE SET ig_id = excluded.ig_id, name = excluded.name,
         biography = excluded.biography, website = excluded.website, profile_picture_url = excluded.profile_picture_url,
         followers_count = excluded.followers_count, follows_count = excluded.follows_count,
         media_count = excluded.media_count, stats = excluded.stats, last_error = NULL, fetched_at = excluded.fetched_at`,
      p.username,
      v(p.ig_id),
      v(p.name),
      v(p.biography),
      v(p.website),
      v(p.profile_picture_url),
      v(p.followers_count),
      v(p.follows_count),
      v(p.media_count),
      JSON.stringify(p.stats ?? {}),
      v(p.fetched_at),
      now(),
    );
    return (await this.getProfile(p.username))!;
  }
  async setProfileError(username: string, message: string) {
    this.run("UPDATE ig_profiles SET last_error = ? WHERE username = ?", message, username);
  }
  async setTracked(username: string, tracked: boolean) {
    return this.run("UPDATE ig_profiles SET tracked = ? WHERE username = ?", tracked ? 1 : 0, username) > 0;
  }
  async listProfiles(opts?: { trackedOnly?: boolean }) {
    const where = opts?.trackedOnly ? "WHERE tracked = 1" : "";
    return this.all(
      `SELECT * FROM ig_profiles ${where} ORDER BY tracked DESC, followers_count IS NULL, followers_count DESC LIMIT 300`,
    ).map(toProfile);
  }
  async savePosts(posts: IgPost[], opts?: { keepExisting?: boolean }) {
    const conflict = opts?.keepExisting
      ? "DO NOTHING"
      : `DO UPDATE SET username = excluded.username, caption = excluded.caption, media_type = excluded.media_type,
           media_product_type = excluded.media_product_type, permalink = excluded.permalink, posted_at = excluded.posted_at,
           like_count = excluded.like_count, comments_count = excluded.comments_count, view_count = excluded.view_count,
           engagement = excluded.engagement, fetched_at = excluded.fetched_at`;
    const stmt = this.db.prepare(`INSERT INTO ig_posts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) ${conflict}`);
    for (const p of posts)
      stmt.run(
        p.id,
        v(p.username),
        v(p.hashtag),
        v(p.caption),
        v(p.media_type),
        v(p.media_product_type),
        v(p.permalink),
        v(p.posted_at),
        v(p.like_count),
        v(p.comments_count),
        v(p.view_count),
        v(p.engagement),
        p.fetched_at,
      );
  }
  async saveSnapshot(s: Snapshot) {
    this.run(
      `INSERT INTO ig_profile_snapshots VALUES (?,?,?,?,?)
       ON CONFLICT(username, taken_on) DO UPDATE SET followers_count = excluded.followers_count,
         media_count = excluded.media_count, avg_engagement = excluded.avg_engagement`,
      s.username,
      s.taken_on,
      v(s.followers_count),
      v(s.media_count),
      v(s.avg_engagement),
    );
  }
  async snapshots(username: string, limit: number) {
    return this.all(
      "SELECT * FROM ig_profile_snapshots WHERE username = ? ORDER BY taken_on DESC LIMIT ?",
      username,
      limit,
    ) as Snapshot[];
  }
  async postTimes(username: string, limit: number) {
    return this.all("SELECT posted_at, engagement FROM ig_posts WHERE username = ? ORDER BY posted_at DESC LIMIT ?", username, limit) as { posted_at: string | null; engagement: number | null }[];
  }
  async getHashtag(tag: string) {
    return (this.get("SELECT hashtag, hashtag_id FROM ig_hashtag_searches WHERE hashtag = ?", tag) as
      | { hashtag: string; hashtag_id: string }
      | undefined) ?? null;
  }
  async countHashtagsSince(sinceIso: string) {
    return Number(this.get("SELECT COUNT(*) n FROM ig_hashtag_searches WHERE last_searched_at >= ?", sinceIso)!.n);
  }
  async saveHashtag(tag: string, hashtagId: string) {
    this.run(
      `INSERT INTO ig_hashtag_searches VALUES (?,?,?,?)
       ON CONFLICT(hashtag) DO UPDATE SET last_searched_at = excluded.last_searched_at`,
      tag,
      hashtagId,
      now(),
      now(),
    );
  }
  async deleteIgByPrefix(prefix: string) {
    const n = prefix.length;
    this.run("DELETE FROM ig_posts WHERE substr(id, 1, ?) = ? OR substr(username, 1, ?) = ?", n, prefix, n, prefix);
    this.run("DELETE FROM ig_profile_snapshots WHERE substr(username, 1, ?) = ?", n, prefix);
    return this.run("DELETE FROM ig_profiles WHERE substr(username, 1, ?) = ?", n, prefix);
  }
  async addRunEvents(runId: string, step: number, events: Omit<RunEvent, "run_id" | "step" | "seq" | "created_at">[]) {
    const at = now();
    events.forEach((e, seq) =>
      this.run(
        "INSERT OR REPLACE INTO agent_run_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        runId, step, seq, e.agent, e.kind, v(e.name), v(e.detail), v(e.ok), v(e.ms), v(e.input_tokens), v(e.output_tokens), v(e.cost_usd), at,
      ),
    );
  }
  async listRunEvents(runId: string): Promise<RunEvent[]> {
    return this.all("SELECT * FROM agent_run_events WHERE run_id = ? ORDER BY step, seq", runId).map((r) => ({
      ...(r as unknown as RunEvent),
      ok: r.ok === null ? null : r.ok === 1,
    }));
  }
  async listRuns(limit = 50, sinceIso = ""): Promise<RunSummary[]> {
    return this.all(
      `SELECT r.id, r.thread_id, r.status, r.activity, r.steps, r.input_tokens, r.output_tokens, r.cost_usd, r.model, r.error, r.created_at, r.completed_at,
        t.title, t.brand,
        (SELECT m.meta FROM agent_messages m WHERE m.run_id = r.id AND m.role = 'assistant' ORDER BY m.rowid DESC LIMIT 1) final_meta,
        (SELECT COUNT(*) FROM agent_run_events e WHERE e.run_id = r.id AND e.kind = 'herramienta' AND e.ok = 0) tool_errors,
        (SELECT json_group_array(agent) FROM (SELECT e.agent FROM agent_run_events e WHERE e.run_id = r.id GROUP BY e.agent ORDER BY MIN(e.step * 1000 + e.seq))) agents,
        (SELECT substr(m.content, 1, 400) FROM agent_messages m WHERE m.thread_id = r.thread_id AND m.role = 'user' AND m.created_at <= r.created_at ORDER BY m.rowid DESC LIMIT 1) request
       FROM agent_runs r JOIN agent_threads t ON t.id = r.thread_id WHERE r.created_at >= ? ORDER BY r.created_at DESC LIMIT ?`,
      sinceIso,
      limit,
    ).map((r) => {
      const { final_meta, ...rest } = r as Record<string, unknown>;
      const meta = final_meta ? (JSON.parse(String(final_meta)) as { rating?: string; review?: RunSummary["review"] }) : {};
      return { ...(rest as unknown as RunSummary), tool_errors: Number(rest.tool_errors), agents: JSON.parse(String(rest.agents)) as string[], rating: meta.rating ?? null, review: meta.review ?? null };
    });
  }
  async traceStats(sinceIso: string): Promise<TraceStats> {
    const totals = this.get(
      `SELECT COUNT(*) runs, COALESCE(SUM(status = 'failed'),0) failed, COALESCE(SUM(cost_usd),0) cost_usd FROM agent_runs WHERE created_at >= ?`,
      sinceIso,
    )!;
    const metas = this.all(
      `SELECT m.meta FROM agent_messages m JOIN agent_runs r ON r.id = m.run_id WHERE m.role = 'assistant' AND r.created_at >= ?`,
      sinceIso,
    ).map((r) => JSON.parse(String(r.meta)) as { rating?: string; review?: { corrected?: boolean } });
    const perAgent = this.all(
      `SELECT e.agent, COUNT(*) calls, COALESCE(SUM(e.cost_usd),0) cost_usd, COALESCE(SUM(e.ms),0) ms FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id
       WHERE r.created_at >= ? AND e.kind IN ('modelo','revision') GROUP BY e.agent ORDER BY cost_usd DESC`,
      sinceIso,
    );
    const perTool = this.all(
      `SELECT e.name, COUNT(*) calls, COALESCE(SUM(e.ok = 0),0) errors, COALESCE(SUM(e.ms),0) ms, COALESCE(SUM(e.cost_usd),0) cost_usd FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id
       WHERE r.created_at >= ? AND e.kind = 'herramienta' GROUP BY e.name ORDER BY errors DESC, calls DESC`,
      sinceIso,
    );
    return {
      runs: Number(totals.runs),
      failed: Number(totals.failed),
      cost_usd: Number(totals.cost_usd),
      rated_up: metas.filter((m) => m.rating === "up").length,
      rated_down: metas.filter((m) => m.rating === "down").length,
      corrected_by_lupa: metas.filter((m) => m.review?.corrected).length,
      per_agent: perAgent.map((r) => ({ agent: String(r.agent), calls: Number(r.calls), cost_usd: Number(r.cost_usd), ms: Number(r.ms) })),
      per_tool: perTool.map((r) => ({ name: String(r.name), calls: Number(r.calls), errors: Number(r.errors), ms: Number(r.ms), cost_usd: Number(r.cost_usd) })),
    };
  }
  async listTasks(): Promise<Task[]> {
    return this.all("SELECT * FROM agent_tasks ORDER BY created_at").map(toTask);
  }
  async getTask(id: string) {
    const r = this.get("SELECT * FROM agent_tasks WHERE id = ?", id);
    return r ? toTask(r) : null;
  }
  async createTask(t: TaskInput): Promise<Task> {
    const id = randomUUID();
    this.run(
      "INSERT INTO agent_tasks (id, name, prompt, brand, frequency, weekday, monthday, time, enabled, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      id, t.name.trim(), t.prompt.trim(), t.brand ?? "", t.frequency, v(t.frequency === "semanal" ? t.weekday : null), v(t.frequency === "mensual" ? t.monthday : null), t.time, v(t.enabled ?? true), now(),
    );
    return (await this.getTask(id))!;
  }
  async updateTask(id: string, patch: Partial<TaskInput> & { last_run_at?: string; last_thread_id?: string }) {
    const allowed = ["name", "prompt", "brand", "frequency", "weekday", "monthday", "time", "enabled", "last_run_at", "last_thread_id"];
    const entries = Object.entries(patch).filter(([k, x]) => allowed.includes(k) && x !== undefined);
    if (!entries.length) return;
    this.run(`UPDATE agent_tasks SET ${entries.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`, ...entries.map(([, x]) => v(x)), id);
  }
  async deleteTask(id: string) {
    this.run("DELETE FROM agent_tasks WHERE id = ?", id);
  }
  async seedTasks(defaults: TaskInput[]) {
    if (this.get("SELECT value FROM app_meta WHERE key = 'tasks_seeded'")) return 0;
    for (const t of defaults) await this.createTask(t);
    this.run("INSERT INTO app_meta VALUES ('tasks_seeded', ?)", now());
    return defaults.length;
  }
  async getMessage(id: string) {
    const r = this.get("SELECT * FROM agent_messages WHERE id = ?", id);
    return r ? toMessage(r) : null;
  }
  async updateMessageMeta(id: string, patch: Record<string, unknown>) {
    const m = await this.getMessage(id);
    if (!m) throw new Error("Mensaje no encontrado");
    this.run("UPDATE agent_messages SET meta = ? WHERE id = ?", JSON.stringify({ ...m.meta, ...patch }), id);
  }
  async addExample(e: { agent: string; task: string; content: string }): Promise<Example> {
    const row: Example = { id: randomUUID(), agent: e.agent, task: e.task, content: e.content, created_at: now() };
    this.run("INSERT INTO agent_examples VALUES (?,?,?,?,?)", row.id, row.agent, row.task, row.content, row.created_at);
    return row;
  }
  async listExamples(agent?: string) {
    return (agent
      ? this.all("SELECT * FROM agent_examples WHERE agent = ? ORDER BY created_at DESC", agent)
      : this.all("SELECT * FROM agent_examples ORDER BY created_at DESC")) as Example[];
  }
  async deleteExample(id: string) {
    this.run("DELETE FROM agent_examples WHERE id = ?", id);
  }
  async addRule(agent: string, rule: string): Promise<Rule> {
    const row: Rule = { id: randomUUID(), agent, rule, created_at: now() };
    this.run("INSERT INTO agent_rules VALUES (?,?,?,?)", row.id, row.agent, row.rule, row.created_at);
    return row;
  }
  async listRules(agent?: string) {
    return (agent
      ? this.all("SELECT * FROM agent_rules WHERE agent = ? ORDER BY created_at", agent)
      : this.all("SELECT * FROM agent_rules ORDER BY created_at")) as Rule[];
  }
  async deleteRule(id: string) {
    this.run("DELETE FROM agent_rules WHERE id = ?", id);
  }
  async createDraft(d: NewDraft): Promise<Draft> {
    const id = randomUUID().slice(0, 8);
    const at = now();
    this.run(
      "INSERT INTO piece_drafts (id, brand, kind, title, spec, datos, evidence, status, version, updated_by, thread_id, run_id, origin, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'pendiente',1,?,?,?,?,?,?)",
      id, d.brand, d.kind, d.title, JSON.stringify(d.spec), JSON.stringify(d.datos), JSON.stringify(d.evidence), d.updated_by, d.thread_id ?? null, d.run_id ?? null, d.origin ?? null, at, at,
    );
    this.keepVersion(id);
    return (await this.getDraft(id))!;
  }
  async getDraft(id: string) {
    const r = this.get("SELECT * FROM piece_drafts WHERE id = ?", id);
    return r ? toDraft(r) : null;
  }
  async listDrafts(filter: { brand?: string; runId?: string } = {}) {
    return this.all(
      "SELECT * FROM piece_drafts WHERE (?1 IS NULL OR brand = ?1) AND (?2 IS NULL OR run_id = ?2) ORDER BY updated_at DESC, rowid DESC LIMIT 200",
      filter.brand ?? null, filter.runId ?? null,
    ).map(toDraft);
  }
  /** Guarda en el historial la versión actual del guion (con su última comprobación). */
  private keepVersion(id: string) {
    this.run(
      `INSERT INTO piece_draft_versions (draft_id, version, title, spec, datos, review, updated_by, created_at, evidence)
       SELECT id, version, title, spec, datos, review, updated_by, updated_at, evidence FROM piece_drafts WHERE id = ?
       ON CONFLICT (draft_id, version) DO UPDATE SET review = excluded.review, evidence = COALESCE(piece_draft_versions.evidence, excluded.evidence)`,
      id,
    );
  }
  async editDraft(id: string, version: number, p: DraftContent) {
    // Los guiones anteriores al historial se guardan aquí antes de cambiar.
    this.keepVersion(id);
    const changed = this.run(
      "UPDATE piece_drafts SET title = ?, spec = ?, datos = ?, evidence = COALESCE(?, evidence), updated_by = ?, version = version + 1, review = NULL, status = 'pendiente', error = NULL, updated_at = ? WHERE id = ? AND version = ? AND status IN ('pendiente', 'error')",
      p.title, JSON.stringify(p.spec), JSON.stringify(p.datos), p.evidence ? JSON.stringify(p.evidence) : null, p.updated_by, now(), id, version,
    );
    if (!changed) return null;
    this.keepVersion(id);
    return this.getDraft(id);
  }
  async saveDraftReview(id: string, review: DraftReview) {
    if (this.run("UPDATE piece_drafts SET review = ? WHERE id = ? AND version = ?", JSON.stringify(review), id, review.version)) this.keepVersion(id);
  }
  async moveDraft(id: string, version: number, from: DraftStatus[], to: DraftStatus) {
    return this.run(`UPDATE piece_drafts SET status = ?, updated_at = ? WHERE id = ? AND version = ? AND status IN (${from.map(() => "?").join(",")})`, to, now(), id, version, ...from) > 0;
  }
  async setDraft(id: string, patch: { status?: DraftStatus; piece_id?: string | null; error?: string | null }) {
    const entries = Object.entries(patch).filter(([k, x]) => ["status", "piece_id", "error"].includes(k) && x !== undefined);
    if (!entries.length) return;
    this.run(`UPDATE piece_drafts SET ${entries.map(([k]) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, ...entries.map(([, x]) => v(x)), now(), id);
  }
  async recoverDrafts() {
    return this.run("UPDATE piece_drafts SET status = 'error', error = 'El montaje se interrumpió al cerrar el programa. Vuelve a aprobarlo.' WHERE status = 'montando'");
  }
  async listDraftVersions(id: string) {
    this.keepVersion(id);
    return this.all("SELECT version, title, spec, datos, review, updated_by, created_at FROM piece_draft_versions WHERE draft_id = ? ORDER BY version DESC", id).map(
      (r) => ({ ...(r as unknown as DraftVersion), spec: json(r.spec, {}) as PieceSpec, datos: json(r.datos, []) as Dato[], review: json(r.review, null) as DraftReview | null }),
    );
  }
  async draftVersionEvidence(id: string, version: number) {
    const r = this.get("SELECT evidence FROM piece_draft_versions WHERE draft_id = ? AND version = ?", id, version);
    return r?.evidence ? (json(r.evidence, []) as Evidence[]) : null;
  }
  async listPieceMeta(brand: string) {
    return this.all("SELECT piece_id, status, published_on, link FROM piece_meta WHERE brand = ?", brand) as unknown as PieceMeta[];
  }
  async setPieceMeta(brand: string, m: PieceMeta) {
    this.run(
      `INSERT INTO piece_meta (brand, piece_id, status, published_on, link, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (brand, piece_id) DO UPDATE SET status = excluded.status, published_on = excluded.published_on, link = excluded.link, updated_at = excluded.updated_at`,
      brand, m.piece_id, m.status, m.published_on, m.link, now(),
    );
  }
  async addRunCost(runId: string, usd: number, e: { agent: string; name: string; detail: string; ok: boolean; ms: number }) {
    if (!this.run("UPDATE agent_runs SET cost_usd = cost_usd + ? WHERE id = ?", usd, runId)) return;
    const seq = Number(this.get("SELECT COALESCE(MAX(seq), -1) + 1 AS n FROM agent_run_events WHERE run_id = ? AND step = 999", runId)?.n ?? 0);
    this.run(
      "INSERT INTO agent_run_events (run_id, step, seq, agent, kind, name, detail, ok, ms, cost_usd, created_at) VALUES (?,999,?,?,'herramienta',?,?,?,?,?,?)",
      runId, seq, e.agent, e.name, e.detail.slice(0, 400), e.ok ? 1 : 0, e.ms, usd || null, now(),
    );
  }

  async saveNews(items: NewsRow[]) {
    const stmt = this.db.prepare("INSERT INTO radar_news VALUES (?,?,?,?,?,?) ON CONFLICT(link) DO NOTHING");
    for (const n of items) stmt.run(n.link, n.title, n.source, v(n.published_at), n.summary, now());
  }
}
