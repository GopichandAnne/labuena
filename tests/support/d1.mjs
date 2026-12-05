// A small in-memory stand-in for Cloudflare D1, built on node:sqlite, with the
// project's real migrations applied. It implements the parts of the D1 API that
// drizzle-orm uses, so server code can be tested without a Worker runtime.
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../../backend/drizzle/", import.meta.url);

const toSqlite = (value) => (value === undefined ? null : typeof value === "boolean" ? Number(value) : value);

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params.map(toSqlite);
  }
  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }
  async all() {
    const statement = this.db.prepare(this.sql);
    return { results: statement.all(...this.params), success: true, meta: {} };
  }
  async first(column) {
    const [row] = (await this.all()).results;
    return row === undefined ? null : column ? row[column] : row;
  }
  async raw() {
    const statement = this.db.prepare(this.sql);
    statement.setReturnArrays(true);
    return statement.all(...this.params);
  }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
  }
}

export class TestD1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
  }
  static async create({ migrate = true } = {}) {
    const d1 = new TestD1();
    if (migrate) {
      for (const name of (await readdir(MIGRATIONS)).filter((file) => file.endsWith(".sql")).sort()) {
        d1.db.exec(await readFile(new URL(name, MIGRATIONS), "utf8"));
      }
    }
    return d1;
  }
  prepare(sql) {
    return new Statement(this.db, sql);
  }
  /** Like D1, runs every statement in one transaction. */
  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.all());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  async exec(sql) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }
}
