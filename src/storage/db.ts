import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SCHEMA_SQL } from "./schema.ts";

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  db.exec(SCHEMA_SQL);
  const cols = db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === "assigned_to_name")) {
    db.exec("ALTER TABLE work_items ADD COLUMN assigned_to_name TEXT");
  }
  const version = getMeta(db, "schema_version") ?? "0";
  const current = Number(version);
  if (current < 1) setMeta(db, "schema_version", "1");
  if (current < 2) setMeta(db, "schema_version", "2");
  if (current < 3) {
    const draftCols = db.prepare("PRAGMA table_info(draft_tasks)").all() as Array<{ name: string }>;
    if (!draftCols.some((c) => c.name === "review_status")) {
      db.exec("ALTER TABLE draft_tasks ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending'");
    }
    setMeta(db, "schema_version", "3");
  }
  if (current < 4) {
    const questionCols = db.prepare("PRAGMA table_info(questions)").all() as Array<{ name: string }>;
    const addQuestionCol = (name: string, ddl: string) => {
      if (!questionCols.some((col) => col.name === name)) db.exec(`ALTER TABLE questions ADD COLUMN ${ddl}`);
    };
    addQuestionCol("status", "status TEXT NOT NULL DEFAULT 'pending'");
    addQuestionCol("code", "code TEXT");
    addQuestionCol("asked_at", "asked_at TEXT");
    addQuestionCol("answered_at", "answered_at TEXT");
    addQuestionCol("posted_at", "posted_at TEXT");
    setMeta(db, "schema_version", "4");
  }
  if (current < 5) setMeta(db, "schema_version", "5");
  if (current < 6) setMeta(db, "schema_version", "6");
  if (current < 7) {
    const prCols = db.prepare("PRAGMA table_info(pull_requests)").all() as Array<{ name: string }>;
    const addPrCol = (name: string, ddl: string) => {
      if (!prCols.some((col) => col.name === name)) db.exec(`ALTER TABLE pull_requests ADD COLUMN ${ddl}`);
    };
    addPrCol("azure_pr_id", "azure_pr_id INTEGER");
    addPrCol("azure_repo_id", "azure_repo_id TEXT");
    addPrCol("azure_repo_name", "azure_repo_name TEXT");
    addPrCol("author_id", "author_id TEXT");
    addPrCol("author_name", "author_name TEXT");
    addPrCol("member_id", "member_id TEXT");
    addPrCol("source_branch", "source_branch TEXT");
    addPrCol("target_branch", "target_branch TEXT");
    addPrCol("is_draft", "is_draft INTEGER NOT NULL DEFAULT 0");
    addPrCol("merge_status", "merge_status TEXT");
    addPrCol("reviewers_json", "reviewers_json TEXT");
    addPrCol("work_items_json", "work_items_json TEXT");
    addPrCol("description", "description TEXT");
    addPrCol("updated_at", "updated_at TEXT");
    addPrCol("closed_at", "closed_at TEXT");
    addPrCol("fetched_at", "fetched_at TEXT");
    db.exec(`CREATE TABLE IF NOT EXISTS pr_reviews (
      pr_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      note TEXT,
      reviewed_at TEXT,
      reviewed_by TEXT
    )`);
    setMeta(db, "schema_version", "7");
  }
  if (current < 8) {
    const reviewCols = db.prepare("PRAGMA table_info(pr_reviews)").all() as Array<{ name: string }>;
    if (!reviewCols.some((col) => col.name === "posted_at")) {
      db.exec("ALTER TABLE pr_reviews ADD COLUMN posted_at TEXT");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS pr_analyses (
      pr_id TEXT PRIMARY KEY,
      verdict TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    setMeta(db, "schema_version", "8");
  }
}

export function getMeta(db: Db, key: string): string | undefined {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function withTransaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function dbExists(path: string): boolean {
  return existsSync(path);
}

export function all<T>(db: Db, sql: string, ...params: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function get<T>(db: Db, sql: string, ...params: SQLInputValue[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function run(db: Db, sql: string, ...params: SQLInputValue[]): void {
  db.prepare(sql).run(...params);
}

export function sqlv(value: unknown): SQLInputValue {
  if (value === undefined) return null;
  return value as SQLInputValue;
}
