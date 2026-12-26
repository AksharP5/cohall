import { expect, it } from "vitest"
import { Database } from "./database.ts"

it("reports the SQLite error when SQLite already rolled the transaction back", () => {
  const database = new Database(":memory:")
  try {
    database.exec("CREATE TABLE files (data BLOB)")
    const { page_count: pages } = database
      .query<{ readonly page_count: number }, []>("PRAGMA page_count")
      .get()!
    database.exec(`PRAGMA max_page_count = ${pages + 3}`)
    const insert = database.query<never, [Uint8Array]>("INSERT INTO files VALUES (?)")
    expect(
      database.transaction(() => {
        insert.run(new Uint8Array(1_000))
        insert.run(new Uint8Array(1_000_000))
      }),
    ).toThrow("database or disk is full")
    expect(database.query("SELECT COUNT(*) AS count FROM files").get()).toEqual({ count: 0 })
  } finally {
    database.close()
  }
})

it("keeps later writes durable after a write that skips the disk sync", () => {
  const database = new Database(":memory:")
  const synchronous = () => database.query("PRAGMA synchronous").get()
  try {
    const durable = synchronous()
    expect(database.withoutSync(synchronous)).not.toEqual(durable)
    expect(synchronous()).toEqual(durable)
    expect(() =>
      database.withoutSync(() => {
        throw new Error("disk full")
      }),
    ).toThrow("disk full")
    expect(synchronous()).toEqual(durable)
  } finally {
    database.close()
  }
})
