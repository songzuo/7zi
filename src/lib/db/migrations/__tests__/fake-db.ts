import Database from 'better-sqlite3'

export interface FakeDb {
  raw: Database.Database
  execLog: string[]
  exec(sql: string, params?: unknown[]): void
  queryRows<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[]
  prepare(sql: string): Database.Statement
}

export function createFakeDb(): FakeDb {
  const raw = new Database(':memory:')
  const execLog: string[] = []
  const fake = {
    raw,
    execLog,
    exec(sql: string, params?: unknown[]) {
      execLog.push(sql)
      sql.replace(/\r/g, '').split(';').map(s => s.trim()).filter(Boolean).forEach(s => {
        if (s.startsWith('--')) return
        if (params && params.length) raw.prepare(s).run(...params)
        else raw.exec(s)
      })
    },
    queryRows(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).all(...params)
    },
    prepare(sql: string) {
      return raw.prepare(sql)
    },
  } as FakeDb
  return fake
}
