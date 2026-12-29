// The queue of the issues (worfy-insights ticket 07). A run of the schedule does one job and leaves the rest to the next,
// ten minutes later: a run on the Free plan has 10 ms of CPU and 50 requests.
//
// A job that did not end well stays and is tried again in an hour (takeJob). So every step can come twice: a new issue
// is looked for before it is made again, a comment is written once by its key, and the rest writes the same as before.
import { GitHub, GitHubError } from './github'
import { bodyOf, markOf, numbersOf, readLines, titleOf, withFacts, type Facts } from './issues'
import {
  dayBefore,
  dropJob,
  factsOf,
  gitHubWorks,
  issueGone,
  issueMade,
  issueSynced,
  NOT_CLEANED,
  pauseGitHub,
  READING,
  readUpTo,
  releaseIssue,
  reserveIssue,
  storeLines,
  takeJob,
  type Database,
  type Job,
} from './store'

const HOUR_MS = 3_600_000
/** Issues read in one run. */
export const READ_PAGE = 30
/** Days between two comments with numbers, in an issue that has no place for them any more. */
const COMMENT_DAYS = 7

const timeOf = (ms: number): string => new Date(ms).toISOString()

export async function workOff(env: { DB: Database; GITHUB_TOKEN?: string; GITHUB_REPO?: string }, time: number): Promise<void> {
  const db = env.DB
  const now = timeOf(time)
  const later = timeOf(time + HOUR_MS)
  const today = now.slice(0, 10)
  const job = await takeJob(db, now, later)
  if (!job) return
  try {
    const github = new GitHub(env.GITHUB_TOKEN, env.GITHUB_REPO)
    if (job.fingerprint === READING) await readIssues(db, github, today)
    else if (job.issue?.number) await syncIssue(db, github, job, job.issue.number, today)
    else await makeIssue(db, github, job, today)
    await gitHubWorks(db)
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error
    // The reason and the status, without the repository: its name is nobody's business.
    console.error(`[insights] the issues wait: ${error.message}`)
    if (error.reason === 'token' || error.reason === 'limit') await pauseGitHub(db, later, error.reason === 'token' ? now : undefined)
  }
}

async function makeIssue(db: Database, github: GitHub, { fingerprint, issue }: Job, today: string): Promise<void> {
  const facts = await factsOf(db, fingerprint)
  // The owner has taken the installation out of the known ones since, or removed the error.
  if (!facts) return dropJob(db, fingerprint)
  // There is a row, but no number: GitHub was asked, and no answer came. The issue may be there.
  let number = issue && (await github.newest()).find(({ body }) => body?.includes(markOf(fingerprint)))?.number
  if (number === undefined) {
    await reserveIssue(db, fingerprint, today)
    try {
      number = await github.create({ title: titleOf(facts), body: bodyOf(fingerprint, facts) })
    } catch (error) {
      if (error instanceof GitHubError && error.reason !== 'lost') await releaseIssue(db, fingerprint)
      throw error
    }
  }
  await issueMade(db, fingerprint, number, today)
}

/** The change that puts the new facts into the issue; null when a person has left no place for them. */
async function changeOf(github: GitHub, number: number, facts: Facts): Promise<{ title?: string; body?: string } | null> {
  const { title, body } = await github.get(number)
  const updated = withFacts(body ?? '', facts)
  // A title of a person's own stays. The one the server made of a text that was not cleaned gets the text that came since.
  const old = facts.template !== NOT_CLEANED && title === titleOf({ ...facts, template: NOT_CLEANED })
  return updated === undefined ? null : { ...(old && { title: titleOf(facts) }), ...(updated !== body && { body: updated }) }
}

async function syncIssue(db: Database, github: GitHub, job: Job, number: number, today: string): Promise<void> {
  const { fingerprint, issue } = job
  if (!issue) return
  const { back, problem, told } = issue
  const recently = `${dayBefore(today, COMMENT_DAYS)}T00:00:00Z`
  let { commented } = issue
  try {
    const facts = issue.synced < today ? await factsOf(db, fingerprint) : undefined
    const change = facts && (await changeOf(github, number, facts))
    const patch = { ...change, ...(back !== null && { state: 'open' as const }) }
    if (Object.keys(patch).length > 0) await github.update(number, patch)
    if (back !== null) await github.comment(number, `Back again in build ${back}`, recently, `back-${issue.void}-${back}`)
    if (problem !== null && problem !== told) await github.comment(number, problem, recently)
    if (facts && change === null && (commented === null || commented <= dayBefore(today, COMMENT_DAYS))) {
      await github.comment(number, numbersOf(facts), recently, `numbers-${commented ?? 'first'}`)
      commented = today
    }
  } catch (error) {
    if (!(error instanceof GitHubError) || (error.status !== 404 && error.status !== 410)) throw error
    // One issue that is gone must not look like a token that is: this throws when it is the token.
    await github.answers()
    return issueGone(db, fingerprint)
  }
  await issueSynced(db, job, { synced: today, commented })
}

async function readIssues(db: Database, github: GitHub, today: string): Promise<void> {
  const since = await readUpTo(db)
  const issues = await github.changed(since, READ_PAGE)
  const lines = issues.filter(({ pull_request }) => pull_request === undefined).map(({ number, body }) => ({ number, ...readLines(body ?? '') }))
  const more = issues.length === READ_PAGE
  const last = issues.at(-1)?.updated_at
  // A whole page of one second would be read for ever.
  const upTo = more && last !== undefined && last === since ? timeOf(Date.parse(last) + 1_000).replace('.000Z', 'Z') : last
  await storeLines(db, lines, today, upTo, more)
}
