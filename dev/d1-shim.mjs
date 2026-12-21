// Minimal Cloudflare D1 stand-in over node:sqlite, for local tests only.
import { DatabaseSync } from 'node:sqlite';

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.db, this.sql, args); }
  _run() {
    const s = this.db.prepare(this.sql);
    if (/^\s*(select|with)/i.test(this.sql)) return { results: s.all(...this.args), meta: {} };
    const r = s.run(...this.args);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async all() { return this._run(); }
  async run() { return this._run(); }
  async first() { return this._run().results[0] ?? null; }
}

export function createD1(file = ':memory:') {
  const db = new DatabaseSync(file);
  return {
    raw: db,
    prepare: sql => new Stmt(db, sql),
    async batch(stmts) {
      db.exec('BEGIN');
      try { const out = stmts.map(s => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
}
