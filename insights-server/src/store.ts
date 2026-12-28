// The database of the insights server: every SQL statement is here (worfy-insights ticket 04).
//
// A list goes into a statement as one JSON parameter, through json_each: D1 takes at most 100 bound
// parameters in a query. What belongs together goes into one batch, which D1 runs as one transaction.
import type { Diagnosis, Report } from '../../src/shared/insights/schema'

/**
 * The part of D1 the server uses. Written by hand and not taken from the types of Workers, so that the
 * typecheck of the repository reads this folder without its node_modules; test/worker-types.ts holds it
 * against the real types.
 */
export interface Result<T> {
  results: T[]
  meta: { changes: number }
}
export interface Statement {
  bind(...values: unknown[]): Statement
  all<T>(): Promise<Result<T>>
}
export interface Database {
  prepare(sql: string): Statement
  batch<T>(statements: Statement[]): Promise<Result<T>[]>
}

/** Requests and bytes of one installation in a day by UTC. */
export const REQUESTS_PER_DAY = 50
export const BYTES_PER_DAY = 1_000_000
/** New installations of everybody together in a day by UTC. */
export const REGISTRATIONS_PER_DAY = 20

/** The row of `limits` that counts the registrations. No installation has this id: theirs are UUIDs. */
const REGISTRATIONS = 'register'

/**
 * Counts a request, or refuses it: false when it would go over a limit. A refused request writes nothing,
 * so a client that keeps on sending does not eat the written rows of the day. One statement, so two
 * requests at once cannot both take the last place.
 */
async function count(db: Database, install: string, day: string, bytes: number, maxRequests: number, maxBytes: number): Promise<boolean> {
  const { results } = await db
    .prepare(
      `INSERT INTO limits (install, day, requests, bytes) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (install, day) DO UPDATE SET requests = requests + 1, bytes = bytes + excluded.bytes
         WHERE requests < ?4 AND bytes + excluded.bytes <= ?5
       RETURNING requests`,
    )
    .bind(install, day, bytes, maxRequests, maxBytes)
    .all()
  return results.length > 0
}

export const countRequest = (db: Database, install: string, day: string, bytes: number): Promise<boolean> =>
  count(db, install, day, bytes, REQUESTS_PER_DAY, BYTES_PER_DAY)

export const countRegistration = (db: Database, day: string): Promise<boolean> => count(db, REGISTRATIONS, day, 0, REGISTRATIONS_PER_DAY, 0)

export async function addInstall(db: Database, install: { id: string; tokenHash: string; platform: string; day: string }): Promise<void> {
  await db
    .prepare('INSERT INTO installs (id, token_hash, platform, created, last_seen) VALUES (?1, ?2, ?3, ?4, ?4)')
    .bind(install.id, install.tokenHash, install.platform, install.day)
    .all()
}

export async function installByTokenHash(db: Database, tokenHash: string): Promise<{ id: string; tokenHash: string } | undefined> {
  const { results } = await db.prepare('SELECT id, token_hash AS tokenHash FROM installs WHERE token_hash = ?1').bind(tokenHash).all<{ id: string; tokenHash: string }>()
  return results[0]
}

async function hasReport(db: Database, report: Report): Promise<boolean> {
  const { results } = await db.prepare('SELECT 1 FROM reports WHERE install = ?1 AND id = ?2').bind(report.install, report.id).all()
  return results.length > 0
}

/** Stores a Report and adds it to the sums of its day, once: a Report that is stored already changes nothing. */
export async function addReport(db: Database, report: Report, today: string): Promise<void> {
  if (await hasReport(db, report)) return
  const { install, id, day, app, code } = report
  const errors = JSON.stringify(
    report.errors.map(({ fingerprint, rules, kind, label, template, count: times, firstBuild, lastBuild }) => ({
      fingerprint,
      rules,
      kind,
      label,
      template,
      times,
      firstBuild,
      lastBuild,
    })),
  )
  const statements = [
    // Without ON CONFLICT: when the same Report came twice at once, the second transaction fails here as a whole.
    db.prepare('INSERT INTO reports (install, id, day, json) VALUES (?1, ?2, ?3, ?4)').bind(install, id, day, JSON.stringify(report)),
    db.prepare('UPDATE installs SET last_seen = ?2, last_build = max(coalesce(last_build, ?3), coalesce(?3, last_build)) WHERE id = ?1').bind(install, today, app.build),
    // Whoever sends an error first writes its row, a stranger too. So a Report of a known installation takes over a row
    // the quarantine brought (`excluded.known > known`), and the quarantine leaves the row of a known one alone (the last
    // WHERE). The row is written in any case: this costs no row more. A bare column name is the row as it was.
    // `WHERE true`: without it SQLite reads the ON of ON CONFLICT as the ON of a join.
    db
      .prepare(
        `INSERT INTO groups (fingerprint, rules, kind, label, template, first_build, last_build, first_day, last_day, first_report, known)
         SELECT value ->> 'fingerprint', value ->> 'rules', value ->> 'kind', value ->> 'label', value ->> 'template',
                value ->> 'firstBuild', value ->> 'lastBuild', ?2, ?2, ?3, (SELECT known FROM installs WHERE id = ?4)
         FROM json_each(?1) WHERE true
         ON CONFLICT (fingerprint) DO UPDATE SET
           rules = iif(excluded.known > known, excluded.rules, rules),
           kind = iif(excluded.known > known, excluded.kind, kind),
           label = iif(excluded.known > known, excluded.label, label),
           template = iif(excluded.known > known, excluded.template, template),
           first_build = iif(excluded.known > known, excluded.first_build,
             min(coalesce(first_build, excluded.first_build), coalesce(excluded.first_build, first_build))),
           last_build = iif(excluded.known > known, excluded.last_build,
             max(coalesce(last_build, excluded.last_build), coalesce(excluded.last_build, last_build))),
           first_day = iif(excluded.known > known, excluded.first_day, min(first_day, excluded.first_day)),
           last_day = iif(excluded.known > known, excluded.last_day, max(last_day, excluded.last_day)),
           known = excluded.known
         WHERE excluded.known >= known`,
      )
      .bind(errors, day, id, install),
    db
      .prepare(
        `INSERT INTO group_days (fingerprint, install, day, count)
         SELECT value ->> 'fingerprint', ?2, ?3, value ->> 'times' FROM json_each(?1) WHERE true
         ON CONFLICT (fingerprint, install, day) DO UPDATE SET count = count + excluded.count`,
      )
      .bind(errors, install, day),
    // A Feature that was not used gives no row.
    db
      .prepare(
        `INSERT INTO usage_days (feature, install, day, count)
         SELECT key, ?2, ?3, value FROM json_each(?1) WHERE value > 0
         ON CONFLICT (feature, install, day) DO UPDATE SET count = count + excluded.count`,
      )
      .bind(JSON.stringify(report.usage), install, day),
    db
      .prepare(
        `INSERT INTO code_days (install, day, added_code, added_tests, added_docs, deleted_code, deleted_tests, deleted_docs, branches, tickets)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT (install, day) DO UPDATE SET
           added_code = added_code + excluded.added_code, added_tests = added_tests + excluded.added_tests, added_docs = added_docs + excluded.added_docs,
           deleted_code = deleted_code + excluded.deleted_code, deleted_tests = deleted_tests + excluded.deleted_tests, deleted_docs = deleted_docs + excluded.deleted_docs,
           branches = branches + excluded.branches, tickets = tickets + excluded.tickets`,
      )
      .bind(install, day, code.added.code, code.added.tests, code.added.docs, code.deleted.code, code.deleted.tests, code.deleted.docs, code.branches, code.tickets),
  ]
  try {
    await db.batch(statements)
  } catch (error) {
    if (!(await hasReport(db, report))) throw error
  }
}

/** The fingerprints this Report brought first, and whether the owner has stopped the sending. */
export async function answerFacts(db: Database, report: Report): Promise<{ first: Set<string>; stop: boolean }> {
  const [groups, settings] = await db.batch<{ value: string }>([
    db
      .prepare('SELECT fingerprint AS value FROM groups WHERE first_report = ?2 AND fingerprint IN (SELECT value FROM json_each(?1))')
      .bind(JSON.stringify(report.errors.map(({ fingerprint }) => fingerprint)), report.id),
    db.prepare("SELECT value FROM settings WHERE name = 'stop'"),
  ])
  return { first: new Set(groups?.results.map(({ value }) => value)), stop: settings?.results[0]?.value === '1' }
}

/** Stores a Diagnosis, once. */
export async function addDiagnosis(db: Database, diagnosis: Diagnosis, today: string): Promise<void> {
  await db
    .prepare('INSERT INTO diagnoses (install, id, day, fingerprint, json) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING')
    .bind(diagnosis.install, diagnosis.id, today, diagnosis.fingerprint, JSON.stringify(diagnosis))
    .all()
}

/** How many days a row is kept, by the day in it: on the day after the last one it goes. */
const KEPT: { table: string; key: string; days: number }[] = [
  { table: 'reports', key: 'install, id', days: 90 },
  { table: 'diagnoses', key: 'install, id', days: 90 },
  { table: 'group_days', key: 'fingerprint, install, day', days: 400 },
  { table: 'usage_days', key: 'feature, install, day', days: 400 },
  { table: 'code_days', key: 'install, day', days: 400 },
  { table: 'limits', key: 'install, day', days: 7 },
]
export const CLEAN_ROWS = 5_000
/** Portions of one table in one night. A deleted row counts as a written one: the rest waits for the next night. */
const CLEAN_PORTIONS = 3

/** The day `days` days before the given one. */
export function dayBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

/** Deletes what is older than its term, a portion at a time. */
export async function clean(db: Database, today: string): Promise<void> {
  for (const { table, key, days } of KEPT) {
    for (let portion = 0; portion < CLEAN_PORTIONS; portion += 1) {
      const { meta } = await db
        .prepare(`DELETE FROM ${table} WHERE (${key}) IN (SELECT ${key} FROM ${table} WHERE day < ?1 LIMIT ${CLEAN_ROWS})`)
        .bind(dayBefore(today, days))
        .all()
      if (meta.changes < CLEAN_ROWS) break
    }
  }
}
