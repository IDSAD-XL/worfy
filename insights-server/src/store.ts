// The database of the insights server (worfy-insights tickets 04, 07 and 09): every SQL statement is here, but for the sums of a week in
// ./digest.ts.
//
// A list goes into a statement as one JSON parameter, through json_each: D1 takes at most 100 bound
// parameters in a query. What belongs together goes into one batch, which D1 runs as one transaction.
import { ERRORS_MAX, type Answer, type Diagnosis, type ErrorGroup, type Report } from '../../src/shared/insights/schema'
import type { Facts, Lines, Verdict } from './issues'
import { CALL_MIN, CALLS_PER_DAY, MONTH_MAX } from './spend'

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

/** What stands for the template of an error whose texts worfy could not clean (src/main/insights/send.ts). */
export const NOT_CLEANED = '<not cleaned>'

/**
 * An error came back: a known installation had it in the build of `Fixed in` or a later one. It is not fixed any more, and
 * the issue has to say so. After a Report and after the reading of the issues, so the order of the two does not matter.
 * `which`: the fingerprints it is about, by the JSON ?1; ?2 is today.
 */
const comeBack = (which: string): string => `
  UPDATE issues SET back = groups.last_build, back_day = ?2, void = issues.fixed_in, fixed_in = NULL, tell_users = NULL, fixed_day = NULL, tell_day = coalesce(issues.tell_day, ?2)
  FROM groups WHERE groups.fingerprint = issues.fingerprint AND groups.known = 1 AND issues.fixed_in <= groups.last_build AND issues.fingerprint IN (${which})`
/** The issue has to be told something, whatever the day. */
const TO_TELL = '(issues.back IS NOT NULL OR (issues.problem IS NOT NULL AND issues.problem IS NOT issues.told))'

/** How often known installations had an error: the frequent ones get their issue first. */
const timesOf = (fingerprint: string): string =>
  `(SELECT coalesce(sum(count), 0) FROM group_days JOIN installs ON installs.id = install AND installs.known = 1 WHERE group_days.fingerprint = ${fingerprint})`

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
           -- A text that was not cleaned stands only until a cleaned one comes.
           template = iif(excluded.known > known OR template = '${NOT_CLEANED}', excluded.template, template),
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
        `INSERT INTO group_days (fingerprint, install, day, count, build)
         SELECT value ->> 'fingerprint', ?2, ?3, value ->> 'times', value ->> 'lastBuild' FROM json_each(?1) WHERE true
         ON CONFLICT (fingerprint, install, day) DO UPDATE SET count = count + excluded.count,
           build = max(coalesce(build, excluded.build), coalesce(excluded.build, build))`,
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
        `INSERT INTO code_days (install, day, added_code, added_tests, added_docs, deleted_code, deleted_tests, deleted_docs, branches, tickets, build)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT (install, day) DO UPDATE SET
           added_code = added_code + excluded.added_code, added_tests = added_tests + excluded.added_tests, added_docs = added_docs + excluded.added_docs,
           deleted_code = deleted_code + excluded.deleted_code, deleted_tests = deleted_tests + excluded.deleted_tests, deleted_docs = deleted_docs + excluded.deleted_docs,
           branches = branches + excluded.branches, tickets = tickets + excluded.tickets,
           build = max(coalesce(build, excluded.build), coalesce(excluded.build, build))`,
      )
      .bind(install, day, code.added.code, code.added.tests, code.added.docs, code.deleted.code, code.deleted.tests, code.deleted.docs, code.branches, code.tickets, app.build),
    db.prepare(comeBack("SELECT value ->> 'fingerprint' FROM json_each(?1)")).bind(errors, today),
    // What GitHub has to hear of. The sender does not wait for it: the schedule takes the jobs one by one. A new issue is for an
    // uncaught exception of main and for an error two installations had or one on two days: two rows of group_days. An error
    // that has its issue already gets new numbers.
    db
      .prepare(
        `INSERT INTO issue_jobs (fingerprint, times)
         SELECT groups.fingerprint, ${timesOf('groups.fingerprint')} FROM groups LEFT JOIN issues ON issues.fingerprint = groups.fingerprint
         WHERE groups.fingerprint IN (SELECT value ->> 'fingerprint' FROM json_each(?1))
           AND groups.known = 1 AND (SELECT known FROM installs WHERE id = ?2) = 1 AND coalesce(issues.gone, 0) = 0
           AND (issues.number IS NOT NULL OR groups.label = 'main-uncaught' OR
             (SELECT count(*) FROM group_days JOIN installs ON installs.id = group_days.install AND installs.known = 1
              WHERE group_days.fingerprint = groups.fingerprint) >= 2)
         ON CONFLICT (fingerprint) DO UPDATE SET times = excluded.times, fresh = 1`,
      )
      .bind(errors, install),
  ]
  try {
    await db.batch(statements)
  } catch (error) {
    if (!(await hasReport(db, report))) throw error
  }
}

/** Days for which an installation is told that an error it sent is fixed. */
const TELL_FIXED_DAYS = 90

type FixedRow = { fingerprint: string; fixedIn: number; tellUsers: string | null }
type AnswerGroup = Answer['groups'][number]
const DIAGNOSIS_BY: readonly string[] = ['local', 'server', 'off'] satisfies Answer['diagnosis'][]

/**
 * The answer to a stored Report: its own errors in their order, then the errors this installation sent earlier that are fixed.
 * A repeated Report gets the same answer unless a person has changed something in between.
 */
export async function answerTo(db: Database, report: Report, today: string): Promise<Answer> {
  const fingerprints = JSON.stringify(report.errors.map(({ fingerprint }) => fingerprint))
  const [groups, settings, installs, fixes] = (await db.batch<unknown>([
    db.prepare('SELECT fingerprint FROM groups WHERE first_report = ?2 AND fingerprint IN (SELECT value FROM json_each(?1))').bind(fingerprints, report.id),
    db.prepare("SELECT name, value FROM settings WHERE name IN ('stop', 'diagnosis')"),
    db.prepare('SELECT known, diagnosis FROM installs WHERE id = ?1').bind(report.install),
    db
      .prepare(
        `SELECT fingerprint, fixed_in AS fixedIn, tell_users AS tellUsers FROM issues
         WHERE fixed_in IS NOT NULL AND EXISTS (SELECT 1 FROM group_days WHERE fingerprint = issues.fingerprint AND install = ?1 AND day >= ?2)
         ORDER BY fixed_day DESC, fixed_in DESC, fingerprint LIMIT ${ERRORS_MAX}`,
      )
      .bind(report.install, dayBefore(today, TELL_FIXED_DAYS)),
  ])) as [Result<{ fingerprint: string }>, Result<{ name: string; value: string }>, Result<{ known: number; diagnosis: string | null }>, Result<FixedRow>]

  const setting = (name: string): string | undefined => settings.results.find((row) => row.name === name)?.value
  const by = installs.results[0]?.diagnosis ?? setting('diagnosis') ?? 'off'
  const { vendors } = report.app
  // Who has Codex alone has no model of its own to look with.
  const diagnosis = !DIAGNOSIS_BY.includes(by) ? 'off' : by === 'local' && vendors.length === 1 && vendors[0] === 'codex' ? 'server' : (by as Answer['diagnosis'])
  const known = installs.results[0]?.known === 1
  if (diagnosis === 'server' && known) await queueCauses(db, report)
  // Whoever looks for no causes does not take the place of one that does.
  const asked = diagnosis !== 'off' && known ? await askForDiagnoses(db, report, fingerprints, diagnosis, today) : new Set<string>()

  const first = new Set(groups.results.map(({ fingerprint }) => fingerprint))
  const fixed = new Map(
    fixes.results.map(({ fingerprint, fixedIn, tellUsers }): [string, AnswerGroup] => [fingerprint, { fingerprint, state: 'fixed', fixedIn, ...(tellUsers !== null && { tellUsers }) }]),
  )
  const own = report.errors.map(
    ({ fingerprint }): AnswerGroup => ({
      ...(fixed.get(fingerprint) ?? { fingerprint, state: first.has(fingerprint) ? 'new' : 'known' }),
      ...(asked.has(fingerprint) && { diagnose: true }),
    }),
  )
  for (const { fingerprint } of own) fixed.delete(fingerprint)
  // The schema takes no more than ERRORS_MAX: what goes first is an answer that asks for nothing and tells nothing.
  const rank = ({ state, diagnose }: AnswerGroup): number => (state === 'fixed' || diagnose ? 0 : state === 'new' ? 1 : 2)
  const all = [...own, ...fixed.values()]
  const answered = all.length > ERRORS_MAX ? all.sort((a, b) => rank(a) - rank(b)).slice(0, ERRORS_MAX) : all
  return { groups: answered, diagnosis, ...(setting('stop') === '1' && { stop: true }) }
}

/**
 * The errors of the Report whose cause this installation is to look for: one installation a day for each, and none when a known
 * one has sent a Diagnosis of this build already, also one that found nothing. The server needs the lines of the log once for a build,
 * unless it can do nothing with those it has.
 */
async function askForDiagnoses(db: Database, { app, install }: Report, fingerprints: string, by: Answer['diagnosis'], today: string): Promise<Set<string>> {
  const wanted = `FROM json_each(?1) AS sent WHERE NOT ${hasDiagnosis('sent.value', '?2')}
    AND NOT (?5 = 'server' AND EXISTS (SELECT 1 FROM diagnose_jobs WHERE fingerprint = sent.value AND coalesce(build, 0) >= coalesce(?2, 0) AND ${HAS_REPORT}))`
  const [, mine] = await db.batch<{ fingerprint: string }>([
    db.prepare(`INSERT INTO diagnose_days (fingerprint, day, install) SELECT sent.value, ?3, ?4 ${wanted} ON CONFLICT DO NOTHING`).bind(fingerprints, app.build, today, install, by),
    db
      .prepare(`SELECT sent.value AS fingerprint ${wanted} AND EXISTS (SELECT 1 FROM diagnose_days WHERE fingerprint = sent.value AND day = ?3 AND install = ?4)`)
      .bind(fingerprints, app.build, today, install, by),
  ])
  return new Set(mine?.results.map(({ fingerprint }) => fingerprint))
}

/** Whether a known installation has a Diagnosis of this error in this build. */
const hasDiagnosis = (fingerprint: string, build: string): string => `EXISTS (
    SELECT 1 FROM diagnoses JOIN installs ON installs.id = diagnoses.install AND installs.known = 1
    WHERE diagnoses.fingerprint = ${fingerprint} AND diagnoses.json ->> 'build' IS ${build})`

/**
 * Stores a Diagnosis, once. One of a known installation goes into the issue in the next run, also when its numbers were written today; before
 * there is an issue it waits here. Nobody else looks for the cause in this build then: only `again` lets the smaller model try. `call`: what it cost.
 */
export async function addDiagnosis(db: Database, diagnosis: Diagnosis, today: string, { call, again = false }: { call?: Call; again?: boolean } = {}): Promise<void> {
  const { install, id, fingerprint, build } = diagnosis
  const known = 'EXISTS (SELECT 1 FROM installs WHERE id = ?2 AND known = 1)'
  await db.batch([
    db
      .prepare('INSERT INTO diagnoses (install, id, day, fingerprint, json) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING')
      .bind(install, id, today, fingerprint, JSON.stringify(diagnosis)),
    db.prepare(`UPDATE diagnose_jobs SET step = ?4 WHERE fingerprint = ?1 AND build IS ?3 AND ${known}`).bind(fingerprint, install, build, again ? 'again' : 'ended'),
    db.prepare(`UPDATE issues SET synced = '' WHERE fingerprint = ?1 AND number IS NOT NULL AND gone = 0 AND ${known}`).bind(fingerprint, install),
    db
      .prepare(`INSERT INTO issue_jobs (fingerprint, times) SELECT fingerprint, ${timesOf('?1')} FROM issues WHERE fingerprint = ?1 AND gone = 0 AND ${known}
         ON CONFLICT (fingerprint) DO UPDATE SET fresh = 1`)
      .bind(fingerprint, install),
    ...(call ? [settled(db, call)] : []),
  ])
}

/** How many days a row is kept, by the day in it: on the day after the last one it goes. */
const KEPT: { table: string; key: string; days: number }[] = [
  { table: 'reports', key: 'install, id', days: 90 },
  { table: 'diagnoses', key: 'install, id', days: 90 },
  { table: 'group_days', key: 'fingerprint, install, day', days: 400 },
  { table: 'usage_days', key: 'feature, install, day', days: 400 },
  { table: 'code_days', key: 'install, day', days: 400 },
  { table: 'limits', key: 'install, day', days: 7 },
  { table: 'diagnose_days', key: 'fingerprint, day', days: 7 },
  // As long as the Report it needs.
  { table: 'diagnose_jobs', key: 'fingerprint', days: 90 },
  { table: 'spend', key: 'day, id', days: 400 },
]
export const CLEAN_ROWS = 5_000
/** Portions of one table in one night. A deleted row counts as a written one: the rest waits for the next night. */
const CLEAN_PORTIONS = 3

/** The day `days` days before the given one. */
export function dayBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

/** Deletes what is older than its term, a portion at a time, and the jobs nobody would take. */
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
  // takeJob passes over a job of an error without an issue that no known installation has any more: the owner removed the issue by
  // hand after its days were deleted. The next Report of the error asks for an issue anew.
  await db.prepare(`DELETE FROM issue_jobs WHERE times = 0 AND fingerprint <> '${READING}' AND NOT EXISTS (SELECT 1 FROM issues WHERE issues.fingerprint = issue_jobs.fingerprint)`).all()
}

// ---- the issues at GitHub (ticket 07) ----

/** New issues of everybody together in a day by UTC. */
export const ISSUES_PER_DAY = 5
/** The job that reads what people wrote into the issues. */
export const READING = ''

export interface Job {
  fingerprint: string
  /** How often GitHub has refused it. */
  tries: number
  /** The row of `issues`; undefined when GitHub was never asked. */
  issue:
    | { number: number | null; synced: string; commented: string | null; void: number | null; back: number | null; problem: string | null; told: string | null; tellDay: string | null }
    | undefined
}

/** Puts the reading of the issues into the queue. */
export async function askToRead(db: Database): Promise<void> {
  await db.prepare('INSERT INTO issue_jobs (fingerprint) VALUES (?1) ON CONFLICT DO NOTHING').bind(READING).all()
}

/**
 * Takes one job that can be done now, and moves its next try to `later`: so a run that breaks off, or is refused, leaves it to a
 * later one, and two runs at once do not take the same. First what an issue has to be told, then the reading, then an issue whose
 * making has no answer yet, then new ones, the frequent errors first and those last that were refused three times, then new numbers, once a day for an
 * issue. An issue without an answer counts for the day of its last try.
 *
 * It runs 144 times a day, so it reads every issue there is and of the errors that wait for one only the first, by their index. An error
 * keeps its `times` when it has an issue: the owner may remove the issue from the table while new numbers wait.
 */
export async function takeJob(db: Database, now: string, later: string): Promise<Job | undefined> {
  const { results } = await db
    .prepare(
      `WITH today AS (SELECT count(*) AS made FROM issues WHERE created = ?3)
       UPDATE issue_jobs SET after = ?2, fresh = 0 WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name = 'github_pause' AND value > ?1) AND fingerprint = (
         SELECT fingerprint FROM (
           SELECT issues.fingerprint, synced, CASE WHEN ${TO_TELL} THEN 0 WHEN number IS NULL THEN 2 ELSE 4 END AS turn
           FROM today CROSS JOIN issues CROSS JOIN issue_jobs ON issue_jobs.fingerprint = issues.fingerprint
           WHERE after <= ?1 AND iif(number IS NULL, made - (created = ?3) < ${ISSUES_PER_DAY}, ${TO_TELL} OR synced < ?3)
           UNION ALL
           SELECT fingerprint, '', 1 FROM issue_jobs WHERE fingerprint = '${READING}' AND after <= ?1
           UNION ALL
           SELECT * FROM (
             SELECT fingerprint, '', 3 FROM today CROSS JOIN issue_jobs
             WHERE made < ${ISSUES_PER_DAY} AND times > 0 AND after <= ?1 AND NOT EXISTS (SELECT 1 FROM issues WHERE issues.fingerprint = issue_jobs.fingerprint)
             ORDER BY tries > 2, times DESC, fingerprint LIMIT 1))
         ORDER BY turn, synced, fingerprint LIMIT 1)
       RETURNING fingerprint, tries`,
    )
    .bind(now, later, now.slice(0, 10))
    .all<Pick<Job, 'fingerprint' | 'tries'>>()
  const [job] = results
  if (!job) return undefined
  const issues = await db
    .prepare('SELECT number, synced, commented, void, back, problem, told, tell_day AS tellDay FROM issues WHERE fingerprint = ?1')
    .bind(job.fingerprint)
    .all<NonNullable<Job['issue']>>()
  return { ...job, issue: issues.results[0] }
}

/** GitHub has refused the job itself. */
export async function putOff(db: Database, fingerprint: string, until: string): Promise<void> {
  await db.prepare('UPDATE issue_jobs SET after = ?2, tries = tries + 1 WHERE fingerprint = ?1').bind(fingerprint, until).all()
}

/** Ends a job. It stays for a Report that came since it was taken, for what the issue has to be told, and when `rest` says so; then it can be taken at once. */
const ended = (db: Database, fingerprint: string, rest = false): Statement[] => [
  db
    .prepare(`DELETE FROM issue_jobs WHERE fingerprint = ?1 AND fresh = 0 AND ?2 = 0 AND NOT EXISTS (SELECT 1 FROM issues WHERE fingerprint = ?1 AND ${TO_TELL})`)
    .bind(fingerprint, Number(rest)),
  db.prepare("UPDATE issue_jobs SET after = '', tries = 0 WHERE fingerprint = ?1").bind(fingerprint),
]

export async function endJob(db: Database, fingerprint: string): Promise<void> {
  await db.batch(ended(db, fingerprint))
}

/** The Diagnosis of an error that counts: a cause before none, of the larger model, of the newest build. */
export const bestDiagnosis = (fingerprint: string): string =>
  `FROM diagnoses JOIN installs ON installs.id = diagnoses.install AND installs.known = 1 WHERE diagnoses.fingerprint = ${fingerprint}
   ORDER BY json ->> 'outcome' = 'cause' DESC, json ->> 'weak' IS NULL DESC, json ->> 'build' DESC, day DESC LIMIT 1`

/** What an issue says of an error, from known installations only; undefined when none of them has sent it. */
export async function factsOf(db: Database, fingerprint: string): Promise<Facts | undefined> {
  const [groups, platforms, errors, diagnoses] = (await db.batch<unknown>([
    db.prepare('SELECT label, template, first_build AS firstBuild, last_build AS lastBuild FROM groups WHERE fingerprint = ?1 AND known = 1').bind(fingerprint),
    db
      .prepare(
        `SELECT platform, count(DISTINCT install) AS installs, sum(count) AS times FROM group_days JOIN installs ON installs.id = install AND known = 1
         WHERE fingerprint = ?1 GROUP BY platform ORDER BY installs DESC, platform`,
      )
      .bind(fingerprint),
    // The example of the last Report that has one. A Report without its texts still names the functions.
    db
      .prepare(
        `SELECT error.value ->> 'functions' AS functions, error.value ->> '$.examples[0]' AS example
         FROM (SELECT install, day FROM group_days JOIN installs ON installs.id = install AND known = 1 WHERE fingerprint = ?1 ORDER BY day DESC LIMIT 20) AS sent
           JOIN reports ON reports.install = sent.install AND reports.day = sent.day
           JOIN json_each(reports.json, '$.errors') AS error
         WHERE error.value ->> 'fingerprint' = ?1 ORDER BY example IS NULL, sent.day DESC LIMIT 1`,
      )
      .bind(fingerprint),
    db
      .prepare(
        `SELECT json ${bestDiagnosis('?1')}`,
      )
      .bind(fingerprint),
  ])) as [
    Result<Pick<Facts, 'label' | 'template' | 'firstBuild' | 'lastBuild'>>,
    Result<{ platform: string; installs: number; times: number }>,
    Result<{ functions: string; example: string | null }>,
    Result<{ json: string }>,
  ]
  const group = groups.results[0]
  if (!group || platforms.results.length === 0) return undefined
  const [error] = errors.results
  const [diagnosis] = diagnoses.results
  return {
    ...group,
    functions: error ? (JSON.parse(error.functions) as string[]) : [],
    example: error?.example ?? undefined,
    times: platforms.results.reduce((sum, { times }) => sum + times, 0),
    platforms: platforms.results,
    diagnosis: diagnosis && (JSON.parse(diagnosis.json) as Diagnosis),
  }
}

/** Before GitHub is asked for a new issue: the row that says so, and takes one of the places of the day. */
export async function reserveIssue(db: Database, fingerprint: string, today: string): Promise<void> {
  await db.prepare('INSERT INTO issues (fingerprint, created) VALUES (?1, ?2) ON CONFLICT (fingerprint) DO UPDATE SET created = excluded.created').bind(fingerprint, today).all()
}

/** GitHub has refused to make it, so there is none and the place is free. */
export async function releaseIssue(db: Database, fingerprint: string): Promise<void> {
  await db.prepare('DELETE FROM issues WHERE fingerprint = ?1 AND number IS NULL').bind(fingerprint).all()
}

/** What a person wrote into an issue, and what its labels say of the cause. */
type Written = Lines & { number: number; verdict: Verdict }

/** The issue is there, with the numbers of today. */
export async function issueMade(db: Database, fingerprint: string, number: number, today: string): Promise<void> {
  await db.batch([db.prepare('UPDATE issues SET number = ?2, synced = ?3 WHERE fingerprint = ?1').bind(fingerprint, number, today), ...ended(db, fingerprint)])
}

/** The issue is there since an earlier try: its numbers are old, and what a person wrote into it was not read. */
export async function issueFound(db: Database, fingerprint: string, written: Written, today: string): Promise<void> {
  await db.batch([db.prepare('UPDATE issues SET number = ?2 WHERE fingerprint = ?1').bind(fingerprint, written.number), ...taken(db, [written], today), ...ended(db, fingerprint, true)])
}

/** The issue has what `job` found. When only a comment was due, the numbers that came since the issue got its own today are written tomorrow. */
export async function issueSynced(db: Database, { fingerprint, issue }: Job, now: { today: string; commented: string | null }): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE issues SET synced = ?2, commented = ?3, back = iif(back IS ?4, NULL, back), told = ?5, tell_day = iif(back IS ?4 AND problem IS ?5, NULL, tell_day)
         WHERE fingerprint = ?1`,
      )
      .bind(fingerprint, now.today, now.commented, issue?.back ?? null, issue?.problem ?? null),
    ...ended(db, fingerprint, issue?.synced === now.today),
  ])
}

export async function issueGone(db: Database, fingerprint: string): Promise<void> {
  await db.batch([
    db.prepare('UPDATE issues SET gone = 1, fixed_in = NULL, tell_users = NULL, fixed_day = NULL, back = NULL, problem = NULL WHERE fingerprint = ?1').bind(fingerprint),
    db.prepare('DELETE FROM issue_jobs WHERE fingerprint = ?1').bind(fingerprint),
  ])
}

/** Up to where the issues are read, a time of GitHub. */
export async function readUpTo(db: Database): Promise<string | undefined> {
  const { results } = await db.prepare("SELECT value FROM settings WHERE name = 'issues_since'").all<{ value: string }>()
  return results[0]?.value
}

const SET = 'INSERT INTO settings (name, value) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET value = excluded.value'

/** Takes over what people wrote into these issues. */
function taken(db: Database, issues: Written[], today: string): Statement[] {
  const json = JSON.stringify(issues)
  const holds = 'written.fixed_in > coalesce(issues.void, 0)'
  return [
    db
      .prepare(
        `UPDATE issues SET problem = written.problem, tell_day = iif(written.problem IS NULL, issues.tell_day, coalesce(issues.tell_day, ?2)),
           fixed_in = iif(${holds}, written.fixed_in, NULL), tell_users = iif(${holds}, written.tell_users, NULL),
           fixed_day = iif(${holds}, iif(written.fixed_in IS issues.fixed_in, issues.fixed_day, ?2), NULL),
           verdict = written.verdict, verdict_day = iif(written.verdict IS issues.verdict, issues.verdict_day, iif(written.verdict IS NULL, NULL, ?2))
         FROM (SELECT value ->> 'number' AS number, value ->> 'fixedIn' AS fixed_in, value ->> 'tellUsers' AS tell_users, value ->> 'problem' AS problem, value ->> 'verdict' AS verdict
               FROM json_each(?1)) AS written
         WHERE issues.number = written.number AND issues.gone = 0`,
      )
      .bind(json, today),
    db.prepare(comeBack("SELECT fingerprint FROM issues WHERE number IN (SELECT value ->> 'number' FROM json_each(?1))")).bind(json, today),
  ]
}

/** Stores what people wrote into a page of issues; `more`: the next page waits. */
export async function storeLines(db: Database, issues: Written[], today: string, upTo: string | undefined, more: boolean): Promise<void> {
  await db.batch([
    ...taken(db, issues, today),
    db.prepare(`INSERT INTO issue_jobs (fingerprint, times) SELECT fingerprint, ${timesOf('issues.fingerprint')} FROM issues WHERE ${TO_TELL} ON CONFLICT DO NOTHING`),
    ...(upTo === undefined ? [] : [db.prepare(SET).bind('issues_since', upTo)]),
    ...ended(db, READING, more),
  ])
}

/** No request to GitHub before `until`. `failed`: since when the token does not work, the first time stays. */
export async function pauseGitHub(db: Database, until: string, failed: string | undefined): Promise<void> {
  await db.batch([
    db.prepare(SET).bind('github_pause', until),
    ...(failed === undefined ? [] : [db.prepare("INSERT INTO settings (name, value) VALUES ('github_failed', ?1) ON CONFLICT DO NOTHING").bind(failed)]),
  ])
}

export async function gitHubWorks(db: Database): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE name IN ('github_pause', 'github_failed')").all()
}

/** Who looks for the causes of what an installation sends: its own setting, else that of all. */
const LOOKS = "coalesce(installs.diagnosis, (SELECT value FROM settings WHERE name = 'diagnosis'), 'off')"
const LOOKED_FOR = `installs.known = 1 AND ${LOOKS} <> 'off'`

/**
 * What waits because a key of the owner is refused, or its money is spent. No cause does while the server looks for none: the search is off
 * for everybody, or each installation looks itself and has no question here. One with Codex alone has: its questions come here all the same.
 */
export async function whatWaits(db: Database): Promise<('issues' | 'causes')[]> {
  const asks = `(${LOOKS} = 'server' OR EXISTS (SELECT 1 FROM diagnose_jobs WHERE install = installs.id AND ${TO_ASK}))`
  const { results } = await db
    .prepare(`SELECT name FROM settings WHERE name = 'github_failed' OR (name = 'diagnose_failed' AND EXISTS (SELECT 1 FROM installs WHERE ${LOOKED_FOR} AND ${asks}))`)
    .all<{ name: string }>()
  const names = results.map(({ name }) => name)
  return [...(names.includes('github_failed') ? (['issues'] as const) : []), ...(names.includes('diagnose_failed') ? (['causes'] as const) : [])]
}

// ---- the causes (ticket 09) ----

export interface CauseJob {
  fingerprint: string
  build: number | null
  install: string
  /** The smaller model is to be asked. */
  weak: boolean
  /** As the Report with the lines of the log had it, and the version of worfy that sent it. */
  error: ErrorGroup
  version: string
}

/** Tries of one question that ended without an answer. */
const CAUSE_TRIES = 3
/** A model is still to be asked. */
const TO_ASK = `step IN ('ask', 'ask-weak') AND tries < ${CAUSE_TRIES}`

/** Whether the installation of a job is still a known one, and its Report still here. */
const HAS_REPORT =
  'EXISTS (SELECT 1 FROM installs JOIN reports ON reports.install = installs.id WHERE installs.id = diagnose_jobs.install AND installs.known = 1 AND reports.id = diagnose_jobs.report)'

/**
 * The errors of a stored Report of a known installation that a model is to be asked about: those with lines of the log, once for a build, and
 * those the larger model found nothing for on an earlier day. The same Report again changes nothing. A job without its installation or its Report
 * gives its place away.
 */
async function queueCauses(db: Database, { id, install, day, app, errors }: Report): Promise<void> {
  const fingerprints = (list: ErrorGroup[]): string => JSON.stringify(list.map(({ fingerprint }) => fingerprint))
  await db.batch([
    db
      .prepare(
        `INSERT INTO diagnose_jobs (fingerprint, build, install, report, day) SELECT value, ?2, ?3, ?4, ?5 FROM json_each(?1) WHERE NOT ${hasDiagnosis('value', '?2')}
         ON CONFLICT (fingerprint) DO UPDATE SET build = excluded.build, install = excluded.install, report = excluded.report, day = excluded.day, step = 'ask', after = '', tries = 0
           WHERE coalesce(excluded.build, 0) > coalesce(build, 0) OR NOT ${HAS_REPORT}`,
      )
      .bind(fingerprints(errors.filter(({ context }) => context?.length)), app.build, install, id, day),
    db
      .prepare("UPDATE diagnose_jobs SET step = 'ask-weak', after = '', tries = 0 WHERE step = 'again' AND build IS ?2 AND day < ?3 AND fingerprint IN (SELECT value FROM json_each(?1))")
      .bind(fingerprints(errors), app.build, day),
  ])
}

/** The calls of the day ?1. */
const CALLS = '(SELECT count(*) FROM spend WHERE day = ?1)'
/** What the calls of a month cost, by its name: `2027-02`. */
export const spentIn = (month: string): string => `(SELECT coalesce(sum(microdollars), 0) FROM spend WHERE day BETWEEN ${month} || '-01' AND ${month} || '-31')`
/** Whether the day ?1 has a call left, and the month this much money. */
const canPay = (microdollars: string, month: string): string =>
  `${CALLS} < ${CALLS_PER_DAY} AND ${spentIn(month)} + ${microdollars} <= ${MONTH_MAX}`
/** The month of a day or a time. */
export const monthOf = (time: string): string => time.slice(0, 7)

/**
 * Takes one job as takeJob does. None for an installation the owner has taken out of the known ones since, or switched off; and none at all
 * while no call is left of the day or no money of the month, so that the sources are not loaded for nothing.
 */
export async function takeCause(db: Database, now: string, later: string): Promise<CauseJob | undefined> {
  const { results } = await db
    .prepare(
      `UPDATE diagnose_jobs SET after = ?3, tries = tries + 1
       WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name = 'diagnose_pause' AND value > ?2) AND ${canPay('?4', '?5')} AND fingerprint = (
         SELECT fingerprint FROM diagnose_jobs JOIN installs ON installs.id = install
         WHERE ${TO_ASK} AND after <= ?2 AND ${LOOKED_FOR}
         ORDER BY after, day, fingerprint LIMIT 1)
       RETURNING fingerprint, build, install, report, step`,
    )
    .bind(now.slice(0, 10), now, later, CALL_MIN, monthOf(now))
    .all<Pick<CauseJob, 'fingerprint' | 'build' | 'install'> & { report: string; step: string }>()
  const [job] = results
  if (!job) return undefined
  const { fingerprint, build, install, report, step } = job
  const { results: sent } = await db
    .prepare(
      `SELECT error.value AS error, reports.json ->> '$.app.version' AS version FROM reports JOIN json_each(reports.json, '$.errors') AS error
       WHERE install = ?1 AND reports.id = ?2 AND error.value ->> 'fingerprint' = ?3`,
    )
    .bind(install, report, fingerprint)
    .all<{ error: string; version: string }>()
  const [found] = sent
  // The owner may have removed the Report.
  return found && { fingerprint, build, install, weak: step === 'ask-weak', error: JSON.parse(found.error) as ErrorGroup, version: found.version }
}

/** There is no money for it, or no key: this try does not count. An answer that was lost does. */
export async function waitWithCause(db: Database, fingerprint: string, until: string): Promise<void> {
  await db.prepare('UPDATE diagnose_jobs SET after = ?2, tries = max(tries - 1, 0) WHERE fingerprint = ?1').bind(fingerprint, until).all()
}

/** No model is asked before `until`. `failed`: since when, the first time stays. */
export async function pauseCauses(db: Database, until: string, failed: string): Promise<void> {
  await db.batch([db.prepare(SET).bind('diagnose_pause', until), db.prepare("INSERT INTO settings (name, value) VALUES ('diagnose_failed', ?1) ON CONFLICT DO NOTHING").bind(failed)])
}

export async function causesWork(db: Database): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE name IN ('diagnose_pause', 'diagnose_failed')").all()
}

/** A row of `spend`. */
export interface Call {
  day: string
  id: string
  microdollars: number
  result: string
}

/**
 * Takes the most a call can cost out of the money of the month, and one of the calls of the day; `day` or `month` when that is full. One
 * statement, so two runs at once cannot both take the last of it.
 */
export async function reserve(db: Database, { day, id, fingerprint, model, microdollars }: Omit<Call, 'result'> & { fingerprint: string; model: string }): Promise<'day' | 'month' | undefined> {
  const [taken, today] = await db.batch<{ calls: number }>([
    db
      .prepare(
        `INSERT INTO spend (day, id, fingerprint, model, microdollars) SELECT ?1, ?2, ?3, ?4, ?5
         WHERE ${canPay('?5', '?6')} RETURNING 1 AS calls`,
      )
      .bind(day, id, fingerprint, model, microdollars, monthOf(day)),
    db.prepare(`SELECT ${CALLS} AS calls`).bind(day),
  ])
  if (taken!.results.length > 0) return undefined
  return today!.results[0]!.calls >= CALLS_PER_DAY ? 'day' : 'month'
}

const settled = (db: Database, { day, id, microdollars, result }: Call): Statement =>
  db.prepare('UPDATE spend SET microdollars = ?3, result = ?4 WHERE day = ?1 AND id = ?2').bind(day, id, microdollars, result)

/** Puts the real price in place of what was taken. */
export async function settle(db: Database, call: Call): Promise<void> {
  await settled(db, call).all()
}

// ---- promises.json (ticket 08) ----

/** The file of today, by its schema (./promises.ts). */
export async function keepPromises(db: Database, json: string): Promise<void> {
  await db.batch([db.prepare(SET).bind('promises', json), db.prepare("DELETE FROM settings WHERE name = 'promises_problem'")])
}

export async function promisesNotRead(db: Database, reason: string): Promise<void> {
  await db.prepare(SET).bind('promises_problem', reason).all()
}
