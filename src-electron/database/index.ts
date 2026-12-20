import Database from 'better-sqlite3';
import { SCHEMA, COLUMN_MIGRATIONS, RETIRED_TABLES } from './schema';

export class DatabaseManager {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('foreign_keys = ON');
  }

  async init(): Promise<void> {
    this.db.exec(SCHEMA);
    // Column additions: "duplicate column" means it is already there.
    for (const sql of COLUMN_MIGRATIONS) {
      try { this.db.prepare(sql).run(); } catch { /* already there */ }
    }
    // Tables an imported AI DJ library carries that this app has no use for.
    for (const table of RETIRED_TABLES) this.db.exec(`DROP TABLE IF EXISTS ${table}`);
  }

  async exec(sql: string): Promise<void> { this.db.exec(sql); }

  async run(sql: string, params: any[] = []): Promise<void> { this.db.prepare(sql).run(...params); }

  async all<T>(sql: string, params: any[] = []): Promise<T[]> { return this.db.prepare(sql).all(...params) as T[]; }

  async get<T>(sql: string, params: any[] = []): Promise<T | undefined> {
    return (this.db.prepare(sql).get(...params) || undefined) as T | undefined;
  }

  close(): void { this.db.close(); }
}
