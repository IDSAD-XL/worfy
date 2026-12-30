// One question to a model on this computer about one error of worfy (worfy-insights ticket 06), and what of its answer is a
// Diagnosis. The request is a oneShot of Claude Code (src/main/vendors/one-shot.ts) in the folder of the packet: it reads that
// folder and the sources alone (src/main/vendors/claude/read-guard.ts), and has no shell, no network, no MCP server, no
// transcript and none of the person's settings.
//
// A cause whose quotes do not all stand where it says is "not found" (src/shared/insights/quotes.ts). The model read only
// cleaned texts, but it knows where its folders lie, so the cause and the lines of the log are cleaned again. A quote of the
// source is not: it stands in a public file word for word, and cleaned it would not be found there any more.
import { randomUUID } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { quotesStand } from '../../../shared/insights/quotes'
import { outboxDiagnosisSchema, TEXT_MAX, type OutboxDiagnosis } from '../../../shared/insights/schema'
import type { OneShot } from '../../vendors/one-shot'
import type { Cleaner } from '../clean'
import { lineCleanedAgain } from '../send'
import type { Packet } from './packet'
import { CAUSE_SCHEMA, causeAnswerSchema, causePrompt, READS_MAX, type CauseAnswer } from './prompt'
import { isSourcePath } from './source'

export const ANSWER_MS = 5 * 60_000
const CAUSE_MAX = 600
const QUOTES_MAX = 3

export interface Question {
  oneShot: OneShot
  /** By its whole id: the model behind a short name changes. */
  model: string
  /** This model is asked because a larger one found nothing. */
  weak: boolean
  /** The folder with `packet`, and the one with the sources. */
  folder: string
  sources: string
  packet: Packet
  cleaner: Cleaner
  build: number | null
  signal: AbortSignal
}

type Found = Pick<OutboxDiagnosis, 'outcome' | 'cause' | 'source' | 'log'>
const NOTHING: Found = { outcome: 'not-found', cause: '', source: [], log: [] }

/** The file the model names, by its path from the folder of the sources; a whole path is cut to that. */
function sourcePath(named: string, sources: string): string {
  const path = named.replaceAll('\\', '/')
  const root = `${sources.replaceAll('\\', '/')}/`
  return path.startsWith(root) ? path.slice(root.length) : path.replace(/^\.\//, '')
}

/** A file of the sources; undefined for one that is not there under this very name: a link, or a name in another case. */
async function readSource(sources: string, path: string): Promise<string | undefined> {
  if (!isSourcePath(path)) return undefined
  try {
    const file = join(await realpath(sources), ...path.split('/'))
    return (await realpath(file)) === file ? await readFile(file, 'utf8') : undefined
  } catch {
    return undefined
  }
}

/** The number Read and Grep put before a line, which a model may copy. */
const unnumbered = (quote: string): string => quote.replace(/^\s*\d+(?:\u2192|\t|[:|] ?)/gm, '')

const QUOTATION_MARKS = /[`"\u201c\u201d\u00ab\u00bb]|(?<![\p{L}\p{N}])['\u2018\u2019]|['\u2018\u2019](?![\p{L}\p{N}])/gu

/** What of a cause may be told: without quotation marks, which hide all between them, and with the names of files alone. */
const cleanCause = (cause: string, cleaner: Cleaner): string =>
  cleaner
    .clean(cause.replace(QUOTATION_MARKS, '').replace(/(?<![\w./\\-])(?:src|harness|docs\/features)\/(?:[\w.-]+\/)*([\w-]+\.\w+)/g, '$1').replace(/\s+/g, ' ').trim())
    .text.slice(0, CAUSE_MAX)

async function causeOf(answer: CauseAnswer, { sources, packet, cleaner }: Question): Promise<Found> {
  const source = answer.source.map(({ file, line, quote }) => ({ file: sourcePath(file, sources), line, quote: unnumbered(quote) }))
  const files = new Map<string, string>()
  for (const { file } of source) {
    const text = await readSource(sources, file)
    if (text !== undefined) files.set(file, text)
  }
  if (answer.cause.trim() === '' || !quotesStand({ source, log: answer.log }, { files, log: [...packet.log, ...packet.group.examples] })) return NOTHING
  return {
    outcome: 'cause',
    cause: cleanCause(answer.cause, cleaner),
    source: source.slice(0, QUOTES_MAX).map((each) => ({ ...each, quote: each.quote.slice(0, TEXT_MAX) })),
    log: answer.log.slice(0, QUOTES_MAX).map((quote) => lineCleanedAgain(quote, cleaner)),
  }
}

/** Asks once. Rejects when no answer comes in ANSWER_MS, or `signal` ends it. */
export async function askForCause(question: Question): Promise<OutboxDiagnosis> {
  const { oneShot, model, weak, folder, sources, packet, build, signal } = question
  const started = performance.now()
  const until = AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)])
  const ended = new Promise<never>((_, reject) => {
    const end = (): void => reject(new Error('the call was ended'))
    if (until.aborted) end()
    else until.addEventListener('abort', end, { once: true })
  })
  const request = oneShot(causePrompt(packet.group, sources), {
    cwd: folder,
    readFolders: [sources],
    readOnlyTools: ['Read', 'Glob', 'Grep'],
    maxReads: READS_MAX,
    ephemeral: true,
    isolated: true,
    model,
    outputSchema: CAUSE_SCHEMA,
    signal: until,
  })
  // Its own failure after the end has nobody to tell.
  request.catch(() => undefined)
  const { structured, usage } = await Promise.race([request, ended])
  const answer = causeAnswerSchema.safeParse(structured).data
  const about = {
    v: 1,
    id: randomUUID(),
    fingerprint: packet.group.fingerprint,
    build,
    model,
    tokens: usage === undefined ? 0 : usage.input + usage.output,
    ms: Math.round(performance.now() - started),
    ...(weak ? { weak: true } : {}),
  }
  const found = answer?.outcome === 'cause' ? await causeOf(answer, question) : NOTHING
  // A path longer than the schema lets through is no file of worfy.
  return outboxDiagnosisSchema.safeParse({ ...about, ...found }).data ?? outboxDiagnosisSchema.parse({ ...about, ...NOTHING })
}
