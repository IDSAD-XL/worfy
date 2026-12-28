// A stand-in for D1 over node:sqlite, with the real migrations: the tests of the server run in the suite of the
// repository, without the node_modules of this folder. It holds the server to three rules of D1 that SQLite
// does not have: a batch is one transaction, a query takes at most 100 parameters, and none is undefined.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { Database, Result, Statement } from '../src/store'

const MIGRATIONS = join(import.meta.dirname, '..', 'migrations')
const PARAMETERS_MAX = 100

class LocalStatement implements Statement {
  constructor(
    private readonly db: LocalD1,
    readonly sql: string,
    readonly values: unknown[] = [],
  ) {}

  bind(...values: unknown[]): Statement {
    if (values.length > PARAMETERS_MAX) throw new Error('D1_ERROR: too many SQL variables')
    if (values.includes(undefined)) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported")
    return new LocalStatement(this.db, this.sql, values)
  }

  async all<T>(): Promise<Result<T>> {
    return this.db.execute<T>(this)
  }
}

export class LocalD1 implements Database {
  readonly sqlite = new DatabaseSync(':memory:')
  /** Set to make every query fail, as D1 does over its daily limit. */
  broken: Error | undefined

  constructor() {
    for (const file of readdirSync(MIGRATIONS).sort()) this.sqlite.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  }

  prepare(sql: string): Statement {
    return new LocalStatement(this, sql)
  }

  async batch<T>(statements: Statement[]): Promise<Result<T>[]> {
    this.sqlite.exec('BEGIN')
    try {
      const results = statements.map((statement) => this.execute<T>(statement as LocalStatement))
      this.sqlite.exec('COMMIT')
      return results
    } catch (error) {
      this.sqlite.exec('ROLLBACK')
      throw error
    }
  }

  execute<T>(statement: LocalStatement): Result<T> {
    if (this.broken) throw this.broken
    const before = this.changes()
    const results = this.sqlite.prepare(statement.sql).all(...(statement.values as SQLInputValue[])) as T[]
    return { results, meta: { changes: this.changes() - before } }
  }

  /** Rows written since the start, the rows of indexes not counted. */
  changes(): number {
    return Number(this.sqlite.prepare('SELECT total_changes() AS n').get()?.['n'])
  }

  /** Every row of every table, for a comparison or a search. */
  dump(): Record<string, unknown[]> {
    const tables = this.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]
    return Object.fromEntries(tables.map(({ name }) => [name, this.sqlite.prepare(`SELECT * FROM ${name}`).all().map((row) => ({ ...row }))]))
  }
}
