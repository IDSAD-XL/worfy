// The numbers of a week (worfy-insights ticket 08), by the form of src/shared/insights/week.ts. The database adds them up, for a run on the
// Free plan has 10 ms of CPU. The statements are those of the sums; everything the server writes with a Report is in ./store.ts.
//
// Reports come late: that about a Sunday on Monday at the earliest, that of a computer that was off days later. So a week is counted by the
// schedule on Monday, once more a week later, and in between when the owner asks.
import { FEATURE_IDS } from '../../src/shared/insights/schema'
import { mondayOf, weekOf, type Digest, type PromiseRow, type Week } from '../../src/shared/insights/week'
import { ACTIVE_DAYS, proposalOf, REPEAT_DAYS, WINDOW_DAYS, type Promised } from './promises'
import { MONTH_MAX } from './spend'
import { bestDiagnosis, dayBefore, monthOf, spentIn, whatWaits, type Database, type Result, type Statement } from './store'

/** Numbers that may still change are counted anew when they are older. */
const FRESH_MS = 600_000
/** Of a week further back some of the Diagnoses are deleted already (90 days). */
const COUNT_BACK_DAYS = 84
const TOP = 10
const TEMPLATE_MAX = 200

/** The first and the last day. */
interface Days {
  from: string
  to: string
}

type Installs = Omit<Digest['installs'], 'change'> & { before: number }
type Code = Record<'addedCode' | 'addedTests' | 'addedDocs' | 'deletedCode' | 'deletedTests' | 'deletedDocs' | 'branches' | 'tickets', number>

/** Who sent a Report, and what was merged. A row of code_days stands for each installation and day with a Report. */
const installsAndCode = (db: Database, { from, to }: Days): Statement =>
  db
    .prepare(
      `WITH sent AS (SELECT known, code_days.* FROM installs CROSS JOIN code_days ON code_days.install = installs.id AND code_days.day BETWEEN ?1 AND ?2),
         builds AS (SELECT max(build) AS build FROM sent WHERE known = 1 GROUP BY install)
       SELECT count(DISTINCT install) AS sent, (SELECT count(DISTINCT install) FROM sent WHERE known = 0) AS quarantined,
         (SELECT count(*) FROM installs WHERE known = 1 AND EXISTS (SELECT 1 FROM code_days WHERE install = installs.id AND day BETWEEN ?3 AND ?4)) AS before,
         max(build) AS newestBuild, (SELECT count(*) FROM builds WHERE build = (SELECT max(build) FROM builds)) AS onNewest,
         coalesce(sum(added_code), 0) AS addedCode, coalesce(sum(added_tests), 0) AS addedTests, coalesce(sum(added_docs), 0) AS addedDocs,
         coalesce(sum(deleted_code), 0) AS deletedCode, coalesce(sum(deleted_tests), 0) AS deletedTests, coalesce(sum(deleted_docs), 0) AS deletedDocs,
         coalesce(sum(branches), 0) AS branches, coalesce(sum(tickets), 0) AS tickets
       FROM sent WHERE known = 1`,
    )
    .bind(from, to, dayBefore(from, 7), dayBefore(from, 1))

/** The errors known installations had in the week, with their numbers of it. */
const HIT = `WITH hit AS (SELECT fingerprint, count(DISTINCT install) AS installs, sum(count) AS times
  FROM group_days JOIN installs ON installs.id = install AND installs.known = 1 WHERE day BETWEEN ?1 AND ?2 GROUP BY fingerprint)`

interface Sums {
  total: number
  new: number
  back: number
  fixed: number
  diagnoses: number
  rejected: number
  right: number
  wrong: number
  spent: number
  problem: string | null
}
const sums = (db: Database, { from, to }: Days, month: string): Statement =>
  db
    .prepare(
      `${HIT}
       SELECT count(*) AS total,
         coalesce(sum(NOT EXISTS (SELECT 1 FROM group_days AS earlier JOIN installs ON installs.id = earlier.install AND installs.known = 1
           WHERE earlier.fingerprint = hit.fingerprint AND earlier.day < ?1)), 0) AS new,
         (SELECT count(*) FROM issues WHERE back_day BETWEEN ?1 AND ?2) AS back,
         (SELECT count(*) FROM issues WHERE fixed_day BETWEEN ?1 AND ?2) AS fixed,
         (SELECT count(*) FROM diagnoses JOIN installs ON installs.id = install AND known = 1 WHERE day BETWEEN ?1 AND ?2) AS diagnoses,
         (SELECT count(*) FROM spend WHERE day BETWEEN ?1 AND ?2 AND result = 'quotes rejected') AS rejected,
         (SELECT count(*) FROM issues WHERE verdict = 'right' AND verdict_day BETWEEN ?1 AND ?2) AS right,
         (SELECT count(*) FROM issues WHERE verdict = 'wrong' AND verdict_day BETWEEN ?1 AND ?2) AS wrong,
         ${spentIn('?3')} AS spent,
         (SELECT value FROM settings WHERE name = 'promises_problem') AS problem
       FROM hit`,
    )
    .bind(from, to, month)

type Top = Digest['errors']['top'][number]
const topErrors = (db: Database, { from, to }: Days): Statement =>
  db
    .prepare(
      `${HIT}
       SELECT top.*, (SELECT number FROM issues WHERE fingerprint = top.fingerprint AND gone = 0) AS issue,
         coalesce((SELECT CASE WHEN json ->> 'outcome' <> 'cause' THEN 'not found' WHEN json ->> 'weak' IS NULL THEN 'likely' ELSE 'weak' END
           ${bestDiagnosis('top.fingerprint')}), 'not looked for') AS cause
       FROM (SELECT fingerprint, label, template, installs, times FROM hit JOIN groups USING (fingerprint) ORDER BY installs DESC, times DESC, fingerprint LIMIT ${TOP}) AS top
       ORDER BY installs DESC, times DESC, fingerprint`,
    )
    .bind(from, to)

type Used = Digest['features']['used'][number]
const features = (db: Database, { from, to }: Days): Statement =>
  db
    .prepare(
      `SELECT feature, sum(days >= 2) AS installs FROM (
         SELECT feature, count(*) AS days FROM json_each(?3) CROSS JOIN installs CROSS JOIN usage_days
           ON usage_days.feature = json_each.value AND usage_days.install = installs.id AND usage_days.day BETWEEN ?1 AND ?2
         WHERE installs.known = 1 GROUP BY feature, installs.id)
       GROUP BY feature ORDER BY installs DESC, feature`,
    )
    .bind(from, to, JSON.stringify(FEATURE_IDS))

/** `days` after the day in a column. */
const after = (day: string, days: number): string => `date(${day}, '+${days} days')`

interface PromiseSums {
  promise: string
  active: number
  got: number
}
/**
 * The promises that may stand in the week. The days of an installation start with its first Report of the build, on the day of the release at the
 * earliest; nothing it did before them counts, nor what it did behind them. An error of the build before counts neither: on the day of an update
 * both may have had some. `until`: the last day that is over.
 */
const promises = (db: Database, { from, to }: Days, until: string): Statement => {
  const window = (table: string): string => `${table}.day BETWEEN begun.day AND min(${after('begun.day', WINDOW_DAYS - 1)}, ?3)`
  return db
    .prepare(
      `WITH promise AS (
         SELECT key, value, value ->> 'released' AS released, value ->> 'build' AS build FROM json_each((SELECT value FROM settings WHERE name = 'promises'))
         WHERE released <= ?2 AND ${after('released', REPEAT_DAYS - 1)} >= ?1),
       begun AS (
         SELECT key, install, min(day) AS day FROM promise CROSS JOIN installs CROSS JOIN code_days ON code_days.install = installs.id AND day BETWEEN released AND ?3
         WHERE known = 1 AND code_days.build >= promise.build GROUP BY key, install),
       reported AS (
         SELECT key, count(*) AS days FROM begun CROSS JOIN code_days ON code_days.install = begun.install AND ${window('code_days')} GROUP BY key, begun.install)
       SELECT value AS promise,
         (SELECT count(*) FROM reported WHERE key = promise.key AND days >= ${ACTIVE_DAYS}) AS active,
         CASE value ->> 'measure' WHEN 'feature' THEN
           (SELECT count(*) FROM (SELECT 1 FROM begun CROSS JOIN usage_days
              ON usage_days.feature = value ->> 'feature' AND usage_days.install = begun.install AND ${window('usage_days')}
            WHERE begun.key = promise.key GROUP BY begun.install HAVING count(*) >= 2))
         ELSE
           (SELECT coalesce(sum(count), 0) FROM begun CROSS JOIN group_days
              ON group_days.fingerprint = value ->> 'fingerprint' AND group_days.install = begun.install AND ${window('group_days')}
            WHERE begun.key = promise.key AND group_days.build >= promise.build)
         END AS got
       FROM promise ORDER BY key`,
    )
    .bind(from, to, until)
}

interface Proposed {
  week: string
  id: string
}
/** The promises that have their proposal in an earlier week, as the owner could read it there. One that is looked at has its last day in the two weeks before. */
const proposed = (db: Database, from: string): Statement =>
  db
    .prepare(
      `SELECT week, value ->> 'id' AS id FROM weeks CROSS JOIN json_each(weeks.json, '$.promises.list')
       WHERE week >= ?1 AND week < ?2 AND value ->> 'proposal' <> 'NOT ENOUGH DATA'`,
    )
    .bind(weekOf(dayBefore(from, REPEAT_DAYS - WINDOW_DAYS)), weekOf(from))

const daysFrom = (first: string, last: string): number => Math.round((Date.parse(last) - Date.parse(first)) / 86_400_000) + 1

/** The row of a promise; undefined when it has its proposal in an earlier week. One before its last day was about an earlier release under the same id. */
function promiseRow({ promise, active, got }: PromiseSums, earlier: Proposed[], today: string, until: string): PromiseRow | undefined {
  const promised = JSON.parse(promise) as Promised
  const last = dayBefore(promised.released, 1 - WINDOW_DAYS)
  const over = last <= until
  if (earlier.some(({ week, id }) => id === promised.id && week >= weekOf(last))) return undefined
  return {
    id: promised.id,
    measure: promised.measure,
    ...(promised.measure === 'feature' ? { subject: promised.feature, promised: promised.target } : { subject: promised.fingerprint, promised: promised.atMost }),
    got,
    active,
    day: Math.min(daysFrom(promised.released, today), WINDOW_DAYS),
    proposal: over ? proposalOf(promised, { active, got }) : null,
  }
}

/** Counts the week that starts on this Monday, as it stands at `time`. */
async function count(db: Database, from: string, time: number): Promise<Digest> {
  const days = { from, to: dayBefore(from, -6) }
  const counted = new Date(time).toISOString()
  const now = counted.slice(0, 10)
  // Of a week that goes on: today, which is not over.
  const today = now < days.to ? now : days.to
  const until = now <= days.to ? dayBefore(now, 1) : days.to
  const month = monthOf(today)
  const [first, second, top, used, promised, earlier] = (await db.batch<unknown>([
    installsAndCode(db, days),
    sums(db, days, month),
    topErrors(db, days),
    features(db, days),
    promises(db, { from, to: today }, until),
    proposed(db, from),
  ])) as [Result<Installs & Code>, Result<Sums>, Result<Top>, Result<Used>, Result<PromiseSums>, Result<Proposed>]
  const { sent, before, quarantined, newestBuild, onNewest, ...code } = first.results[0]!
  const { total, new: fresh, back, fixed, diagnoses, rejected, right, wrong, spent, problem } = second.results[0]!
  return {
    week: weekOf(from),
    counted,
    installs: { sent, change: sent - before, quarantined, newestBuild, onNewest },
    errors: { total, new: fresh, back, fixed, top: top.results.map((error) => ({ ...error, template: Array.from(error.template).slice(0, TEMPLATE_MAX).join('') })) },
    features: { used: used.results, nobody: FEATURE_IDS.filter((id) => !used.results.some(({ feature }) => feature === id)) },
    code: {
      added: { code: code.addedCode, tests: code.addedTests, docs: code.addedDocs },
      deleted: { code: code.deletedCode, tests: code.deletedTests, docs: code.deletedDocs },
      branches: code.branches,
      tickets: code.tickets,
    },
    promises: {
      problem: problem === null ? null : `promises.json was not read: ${problem}`,
      list: promised.results.map((row) => promiseRow(row, earlier.results, today, until)).filter((row) => row !== undefined),
    },
    diagnoses: { total: diagnoses, rejected, right, wrong },
    server: { month, spent, limit: MONTH_MAX, waits: await whatWaits(db) },
  }
}

/** Counts a week and puts its numbers in place of those it had. What the schedule has counted once stays in the list. */
async function countAndKeep(db: Database, from: string, time: number, scheduled: boolean): Promise<Digest> {
  const digest = await count(db, from, time)
  await db
    .prepare(
      `INSERT INTO weeks (week, counted, scheduled, json) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (week) DO UPDATE SET counted = excluded.counted, scheduled = max(scheduled, excluded.scheduled), json = excluded.json`,
    )
    .bind(digest.week, digest.counted, Number(scheduled), JSON.stringify(digest))
    .all()
  return digest
}

/** The weeks the schedule has counted, the newest first. */
async function weeksOf(db: Database): Promise<string[]> {
  const { results } = await db.prepare('SELECT week FROM weeks WHERE scheduled = 1 ORDER BY week DESC').all<{ week: string }>()
  return results.map(({ week }) => week)
}

const mondayBefore = (time: number, weeks: number): string => dayBefore(mondayOf(weekOf(new Date(time).toISOString().slice(0, 10)))!, 7 * weeks)

/** The run of a Monday: the week that has ended, and the one before it for the last time. One that was missed stays missing, so that the owner sees it. */
export async function countWeeks(db: Database, time: number): Promise<void> {
  const before = mondayBefore(time, 2)
  if ((await weeksOf(db)).includes(weekOf(before))) await countAndKeep(db, before, time, true)
  await countAndKeep(db, mondayBefore(time, 1), time, true)
}

/** The numbers of the week that starts on this Monday, by default of the last one that has ended; undefined when there are none and none can be counted. */
export async function weekFrom(db: Database, monday: string | undefined, time: number): Promise<Week | undefined> {
  const running = mondayBefore(time, 0)
  const from = monday ?? mondayBefore(time, 1)
  if (from > running) return undefined
  const { results } = await db.prepare('SELECT counted, json FROM weeks WHERE week = ?1').bind(weekOf(from)).all<{ counted: string; json: string }>()
  const [kept] = results
  // A week after its end no Report of it is waited for.
  const stands = kept && (kept.counted >= dayBefore(from, -14) || Date.parse(kept.counted) > time - FRESH_MS)
  const tooOld = from < dayBefore(running, COUNT_BACK_DAYS)
  if (!kept && tooOld) return undefined
  const digest = kept && (stands || tooOld) ? (JSON.parse(kept.json) as Digest) : await countAndKeep(db, from, time, false)
  return { ...digest, running: weekOf(running), weeks: await weeksOf(db) }
}
