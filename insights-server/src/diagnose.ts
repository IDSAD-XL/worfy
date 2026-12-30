// Looks for the cause of an error with a model (worfy-insights ticket 09): one error in a run of the schedule. The files of worfy come from
// its public repository at the commit of the build, the question goes to Anthropic with the key of the owner, and only an answer
// whose quotes stand where it says becomes a cause.
//
// Taking a job moves its next try an hour ahead, so a run that breaks off leaves it to a later one, three times at most.
import { diagnosisSchema, type Diagnosis } from '../../src/shared/insights/schema'
import { quotesStand, type Given } from '../../src/shared/insights/quotes'
import { UPDATE_REPO } from '../../src/shared/ipc/update'
import { AnthropicError, ask, HAIKU, requestOf, SONNET, type ModelAnswer } from './anthropic'
import { chooseFiles, piecesOf, type SourceIndex } from './sources'
import { costOf, reserveOf } from './spend'
import { addDiagnosis, causesWork, dayBefore, pauseCauses, reserve, settle, takeCause, waitWithCause, type Database } from './store'

const HOUR_MS = 3_600_000
const SOURCES_TIMEOUT_MS = 30_000

/** The file at a commit; undefined when it was not there. */
async function readSource(commit: string, path: string): Promise<string | undefined> {
  const response = await fetch(`https://raw.githubusercontent.com/${UPDATE_REPO}/${commit}/${path}`, { signal: AbortSignal.timeout(SOURCES_TIMEOUT_MS) })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`${response.status}`)
  return response.text()
}

async function readSources(version: string, paths: readonly string[]): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const commit = /\+([0-9a-f]{7,40})/.exec(version)?.[1]
  if (commit === undefined) return files
  for (const path of paths) {
    const text = await readSource(commit, path)
    if (text !== undefined) files.set(path, text)
  }
  return files
}

type Found = Pick<Diagnosis, 'outcome' | 'cause' | 'source' | 'log'>
const NOTHING: Found = { outcome: 'not-found', cause: '', source: [], log: [] }
const foundSchema = diagnosisSchema.pick({ outcome: true, cause: true, source: true, log: true })

/** The cause in the form of a Diagnosis; undefined when a quote of it stands nowhere. The API checks no lengths. */
function causeOf({ cause, source, log }: ModelAnswer, given: Given): Found | undefined {
  if (cause.trim() === '' || !quotesStand({ source, log }, given)) return undefined
  const cut = (quote: string): string => quote.slice(0, 300)
  return foundSchema.safeParse({
    outcome: 'cause',
    cause: cause.trim().slice(0, 600),
    source: source.slice(0, 3).map((each) => ({ ...each, quote: cut(each.quote) })),
    log: log.slice(0, 3).map(cut),
  }).data
}

/** The first day of the next month. */
const nextMonth = (today: string): string => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10)

/** Does one job, if there is one and a call can be paid for. Whether a model was asked: else the run has room for the issues. */
export async function findCause(env: { DB: Database; ANTHROPIC_API_KEY?: string; SOURCES?: SourceIndex }, time: number): Promise<boolean> {
  const db = env.DB
  const now = new Date(time).toISOString()
  const today = now.slice(0, 10)
  const job = await takeCause(db, now, new Date(time + HOUR_MS).toISOString())
  if (!job) return false
  const { fingerprint, build, install, weak, error, version } = job
  const started = Date.now()
  const end = (found: Found, model: string, tokens: number, call?: Parameters<typeof settle>[1]): Promise<void> =>
    addDiagnosis(
      db,
      { v: 1, id: crypto.randomUUID(), install, fingerprint, build, model, ...found, tokens, ms: Math.max(Date.now() - started, 0), ...(weak && { weak: true }) },
      today,
      // Without a call the smaller model would get no more to read either.
      { call, again: !weak && call !== undefined && found.outcome === 'not-found' },
    )

  let files: Map<string, string>
  try {
    files = await readSources(version, env.SOURCES ? chooseFiles(error, env.SOURCES) : [])
  } catch (failure) {
    const status = failure instanceof Error && /^\d{3}$/.test(failure.message) ? failure.message : 'no answer'
    console.error(`[insights] a cause waits, the sources did not come: ${status}`)
    return false
  }
  if (files.size === 0) {
    await end(NOTHING, 'none', 0)
    return false
  }

  const request = requestOf(weak ? HAIKU : SONNET, error, piecesOf(files, error))
  const { model } = request
  const call = { day: today, id: crypto.randomUUID() }
  const full = await reserve(db, { ...call, fingerprint, model, microdollars: reserveOf(request) })
  if (full !== undefined) {
    // A run at the same moment took the last call of the day, or this question may cost more than is left of the month.
    await waitWithCause(db, fingerprint, full === 'day' ? '' : nextMonth(today))
    return false
  }
  try {
    const { answer, usage } = await ask(env.ANTHROPIC_API_KEY?.trim() ?? '', request)
    const found = answer?.outcome === 'cause' ? causeOf(answer, { files, log: [...(error.context ?? []), ...error.examples] }) : NOTHING
    const result = answer === undefined ? 'no answer' : found === undefined ? 'quotes rejected' : found.outcome === 'cause' ? 'cause' : 'not found'
    await end(found ?? NOTHING, model, usage.input + usage.output, { ...call, microdollars: costOf(model, usage), result })
    await causesWork(db)
  } catch (failure) {
    if (!(failure instanceof AnthropicError)) throw failure
    // The reason and the status: the text of Anthropic may name the owner's organization.
    console.error(`[insights] the causes wait: ${failure.message}`)
    // What was lost may have cost money: its reserve stays.
    if (failure.reason !== 'lost') await settle(db, { ...call, microdollars: 0, result: 'refused' })
    if (failure.reason === 'stopped') {
      // The pause alone holds the error, so that it is asked about at once when the owner ends the pause.
      await waitWithCause(db, fingerprint, '')
      await pauseCauses(db, dayBefore(today, -1), now)
    }
  }
  return true
}
