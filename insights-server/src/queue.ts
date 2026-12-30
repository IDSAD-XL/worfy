// The queue of the issues (worfy-insights ticket 07). A run of the schedule does one job and leaves the rest to the next,
// ten minutes later: a run on the Free plan has 10 ms of CPU and 50 requests.
//
// A job that did not end well stays and is tried again in an hour (takeJob), one that GitHub refuses again and again later and later.
// So every step can come twice: a new issue is looked for before it is made again, a comment is written once by its key, and the
// rest writes the same as before.
import { GitHub, GitHubError, type Issue } from './github'
import { bodyOf, hasMark, markOf, numbersOf, readLines, titleOf, verdictOf, withFacts, type Facts } from './issues'
import {
  dayBefore,
  endJob,
  factsOf,
  gitHubWorks,
  issueFound,
  issueGone,
  issueMade,
  issueSynced,
  NOT_CLEANED,
  pauseGitHub,
  putOff,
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
const DAY_MS = 24 * HOUR_MS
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
    // A job may end without a request, and then says nothing of the token.
    if (github.answered) await gitHubWorks(db)
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error
    // The reason and the status, without the repository: its name is nobody's business.
    console.error(`[insights] the issues wait: ${error.message}`)
    if (error.reason === 'limit') await pauseGitHub(db, later, undefined)
    if (error.reason === 'token' || error.reason === 'rights') await pauseGitHub(db, later, now)
    if (error.reason === 'other') await putOff(db, job.fingerprint, timeOf(time + Math.min(HOUR_MS * 2 ** job.tries, DAY_MS)))
  }
}

/** What a person has put into an issue: the two lines and the labels. */
const writtenIn = ({ number, body, labels }: Issue) => ({ number, verdict: verdictOf(labels), ...readLines(body ?? '') })

async function makeIssue(db: Database, github: GitHub, { fingerprint, issue }: Job, today: string): Promise<void> {
  const facts = await factsOf(db, fingerprint)
  // The owner has taken the installation out of the known ones since, or removed the error.
  if (!facts) return endJob(db, fingerprint)
  // There is a row, but no number: GitHub was asked, and no answer came. The issue may be there.
  const found = issue && (await github.newest()).find(({ body }) => hasMark(body ?? '', markOf(fingerprint)))
  if (found) return issueFound(db, fingerprint, writtenIn(found), today)
  await reserveIssue(db, fingerprint, today)
  let number: number
  try {
    number = await github.create({ title: titleOf(facts), body: bodyOf(fingerprint, facts) })
  } catch (error) {
    if (error instanceof GitHubError && error.reason !== 'lost') await releaseIssue(db, fingerprint)
    throw error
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
  const start = (day: string): string => `${day}T00:00:00Z`
  // Since when a comment of an earlier try may be there.
  const since = start(issue.tellDay ?? today)
  let { commented } = issue
  try {
    const facts = issue.synced < today ? await factsOf(db, fingerprint) : undefined
    const change = facts && (await changeOf(github, number, facts))
    const patch = { ...change, ...(back !== null && { state: 'open' as const }) }
    if (Object.keys(patch).length > 0) await github.update(number, patch)
    if (back !== null) await github.comment(number, `Back again in build ${back}`, since, `back-${issue.void}-${back}`)
    if (problem !== null && problem !== told) await github.comment(number, problem, since)
    if (facts && change === null && (commented === null || commented <= dayBefore(today, COMMENT_DAYS))) {
      await github.comment(number, numbersOf(facts), start(dayBefore(today, COMMENT_DAYS)), `numbers-${commented ?? 'first'}`)
      commented = today
    }
  } catch (error) {
    if (!(error instanceof GitHubError) || error.reason !== 'token') throw error
    // One issue that is gone, or may not be changed, must not look like a token that is: this throws when it is the token.
    await github.answers()
    if (error.status !== 404 && error.status !== 410) throw new GitHubError('other', error.status)
    return issueGone(db, fingerprint)
  }
  await issueSynced(db, job, { today, commented })
}

async function readIssues(db: Database, github: GitHub, today: string): Promise<void> {
  const since = await readUpTo(db)
  const issues = await github.changed(since, READ_PAGE)
  const more = issues.length === READ_PAGE
  const last = issues.at(-1)?.updated_at
  // A whole page of one second would be read for ever.
  const upTo = more && last !== undefined && last === since ? timeOf(Date.parse(last) + 1_000).replace('.000Z', 'Z') : last
  await storeLines(db, issues.map(writtenIn), today, upTo, more)
}
