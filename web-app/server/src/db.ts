import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface ChatMessage {
  id: string;
  authorName: string;
  department: string;
  text: string;
  isQuestion: boolean;
  isAnswered: boolean;
  createdAt: string;
}

interface MessageRow {
  id: string;
  author_name: string;
  department: string;
  text: string;
  is_question: number;
  is_answered: number;
  is_deleted: number;
  created_at: string;
}

function toMessage(r: MessageRow): ChatMessage {
  return {
    id: r.id,
    authorName: r.author_name,
    department: r.department,
    text: r.text,
    isQuestion: r.is_question === 1,
    isAnswered: r.is_answered === 1,
    createdAt: r.created_at,
  };
}

export class Store {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        author_name TEXT NOT NULL,
        department TEXT NOT NULL,
        text TEXT NOT NULL,
        is_question INTEGER NOT NULL DEFAULT 0,
        is_answered INTEGER NOT NULL DEFAULT 0,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_created ON messages (created_at);
      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  insertMessage(m: ChatMessage): void {
    this.db
      .prepare(
        `INSERT INTO messages (id, author_name, department, text, is_question, is_answered, is_deleted, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(m.id, m.authorName, m.department, m.text, m.isQuestion ? 1 : 0, m.isAnswered ? 1 : 0, m.createdAt);
  }

  /** Mensagens não removidas, mais antigas primeiro, retornando as `limit` mais recentes. */
  listMessages(limit = 200): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT *, rowid AS rid FROM messages WHERE is_deleted = 0 ORDER BY created_at DESC, rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, rid ASC`,
      )
      .all(limit) as unknown as MessageRow[];
    return rows.map(toMessage);
  }

  getMessage(id: string): ChatMessage | null {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ? AND is_deleted = 0').get(id) as unknown as
      | MessageRow
      | undefined;
    return r ? toMessage(r) : null;
  }

  toggleAnswered(id: string): ChatMessage | null {
    this.db
      .prepare('UPDATE messages SET is_answered = 1 - is_answered WHERE id = ? AND is_deleted = 0')
      .run(id);
    return this.getMessage(id);
  }

  softDelete(id: string): boolean {
    const res = this.db.prepare('UPDATE messages SET is_deleted = 1 WHERE id = ? AND is_deleted = 0').run(id);
    return Number(res.changes) > 0;
  }

  getState(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as unknown as
      | { value: string }
      | undefined;
    return r ? r.value : null;
  }

  setState(key: string, value: string | null): void {
    if (value === null) {
      this.db.prepare('DELETE FROM app_state WHERE key = ?').run(key);
      return;
    }
    this.db
      .prepare('INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  close(): void {
    this.db.close();
  }
}
