import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite"
import type Sqlite from "better-sqlite3-multiple-ciphers"
import { dirname } from "node:path"
import { databaseKind, openCipher } from "./cipher.ts"
import { relayKey } from "./keys.ts"

type Prepared = StatementSync | Sqlite.Statement

interface RunResult {
  readonly changes: number
}

class Statement<Row, Parameters extends Array<SQLInputValue>> {
  readonly #statement: Prepared

  constructor(statement: Prepared) {
    this.#statement = statement
  }

  get(...parameters: Parameters): Row | null {
    const row = this.#statement.get(...parameters)
    return row === undefined ? null : (row as unknown as Row)
  }

  all(...parameters: Parameters): ReadonlyArray<Row> {
    return this.#statement.all(...parameters) as unknown as ReadonlyArray<Row>
  }

  iterate(...parameters: Parameters): Iterable<Row> {
    return this.#statement.iterate(...parameters) as Iterable<Row>
  }

  run(...parameters: Parameters): RunResult {
    const result = this.#statement.run(...parameters)
    return { changes: Number(result.changes) }
  }
}

export class Database {
  readonly #database: DatabaseSync | Sqlite.Database
  readonly encrypted: boolean
  readonly keyFile?: string
  // Compiling SQL costs more than running most of the relay's statements, and the store uses a fixed set.
  readonly #statements = new Map<string, Prepared>()

  constructor(path: string, options: { readonly initializeRelay?: boolean } = {}) {
    const kind = path === ":memory:" ? "plaintext" : databaseKind(path)
    this.encrypted = kind === "encrypted" || (kind === "new" && options.initializeRelay === true)
    const lower = (text: unknown) => (typeof text === "string" ? text.toLowerCase() : null)
    if (this.encrypted) {
      const key = relayKey(dirname(path), kind === "new")
      this.keyFile = key.path
      this.#database = openCipher(path, key, {
        fileMustExist: kind !== "new",
      })
      this.#database.function("cohall_lower", lower)
    } else {
      this.#database = new DatabaseSync(path)
      this.#database.exec("PRAGMA temp_store=MEMORY")
      this.#database.function("cohall_lower", lower)
    }
  }

  query<
    Row = Record<string, unknown>,
    Parameters extends Array<SQLInputValue> = Array<SQLInputValue>,
  >(sql: string): Statement<Row, Parameters> {
    const cached = this.#statements.get(sql)
    if (cached !== undefined) return new Statement(cached)
    const statement = this.#database.prepare(sql)
    this.#statements.set(sql, statement)
    return new Statement(statement)
  }

  exec(sql: string): void {
    this.#database.exec(sql)
  }

  transaction<Result>(operation: () => Result): () => Result {
    return () => {
      this.#database.exec("BEGIN IMMEDIATE")
      try {
        const result = operation()
        this.#database.exec("COMMIT")
        return result
      } catch (cause) {
        // SQLite rolls back by itself after errors such as a full disk.
        if (
          "isTransaction" in this.#database
            ? this.#database.isTransaction
            : this.#database.inTransaction
        )
          this.#database.exec("ROLLBACK")
        throw cause
      }
    }
  }

  // A WAL commit normally blocks the relay until the disk confirms it. Use this only for state that
  // workers resend or startup resets, because a power cut can drop it. The next durable commit
  // flushes these writes too, so the order on disk never changes.
  withoutSync<Result>(operation: () => Result): Result {
    this.#database.exec("PRAGMA synchronous = NORMAL")
    try {
      return operation()
    } finally {
      this.#database.exec("PRAGMA synchronous = FULL")
    }
  }

  close(): void {
    this.#database.close()
  }
}

// A separate SQLite lock lets online backups read the database and releases on process exit.
export const lockRelay = (path: string) => {
  const lock = new DatabaseSync(`${path}.lock`)
  try {
    lock.exec("BEGIN EXCLUSIVE")
    return lock
  } catch (cause) {
    lock.close()
    if (cause instanceof Error && "errcode" in cause && cause.errcode === 5)
      throw new Error(`Another Cohall relay is already using ${path}`, { cause })
    throw cause
  }
}
