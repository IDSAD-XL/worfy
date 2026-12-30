// The history part of the Codex driver (ADR-0094 item 2; worfy-multi-vendor ticket 22): the past
// threads of a Project's folder and their transcripts, from Codex's app-server, not from its rollout
// files (ticket 05). Each ask starts its own short-lived `codex app-server`, as the account part does
// (account.ts), and closes it after the answer: a list is asked with no Session open.
//
// - list(cwd): `thread/list` of the interactive sources (the terminal, `codex exec`, the app-server
//   clients, worfy among them), without the archived threads and the Subagents' ones, the newest first,
//   page by page. A thread is the Project's when its folder is the Project's folder or inside it
//   (isInsidePath, as for Claude's transcripts): on Windows the comparison takes either separator and
//   ignores case. So the folder is compared here, not by Codex's `cwd` filter, which matches a path
//   exactly. The origin comes from `originator`: worfy starts its threads with clientInfo.name
//   "worfy" (app-server.ts), any other names a terminal or another app.
// - read(id): `thread/read {includeTurns: true}`; Codex finds the thread by its id, so `cwd` is not
//   used (spec, "Decided without the owner", item 13). Its items become worfy's transcript entries
//   through the translation of a live Session (items.ts, ticket 20); the user's messages become the
//   notices a Claude transcript gives for them, and the items about Subagents (spawn_agent,
//   send_message, followup_task, wait, subAgentActivity) the `subagent` events of a Claude transcript
//   (ticket 40: the Flight Recorder reads a Codex Run's agents from them). Each entry has its item's time.
// - usage(id): `account/usage/read` with the thread (worfy-limits-ledger ticket 06): its groups summed per
//   model and for the thread (codexHistoryUsage). A `Turn` has no counts, so the history of Codex has the
//   sums of a thread only; the credit estimates (`estimatedUsageCreditsMicros`) are not taken.
// - An old turn (codexTurnReader, worfy-agent-turn ticket 04): `thread/read` as read(id), and the model of one turn with
//   Codex's start, end and duration of it (codexOldTurn), only when the person asks for it.
//
// worfy writes nothing into CODEX_HOME (ADR-0005): it only looks whether the folder exists, and no
// Codex is started when it does not: such a Codex has no threads.
import { agentTurns } from '../../../shared/agent-turn/model'
import type { AgentEvent } from '../../../shared/agent/events'
import type { AgentTurnAnswer, TurnQuestion } from '../../../shared/ipc/claude-home'
import { withoutModelLine } from '../../../shared/masking/model-line'
import { mainThreadEvents, type TranscriptEntry } from '../../../shared/transcript/parse'
import { isInsidePath, wholeTitle } from '../../claude-home/registry'
import type { HistoryPart, HistorySession, HistoryTokens, HistoryUsage } from '../history'
import { codexHomes, codexThere } from '../../storage/vendor-homes'
import { turnForWindow } from '../../usage/transcript-index/turns'
import { appCodexStarter, CODEX_ASK_TIMEOUT_MS, withCodex, type CodexAsk, type StartCodex } from './account'
import { CodexItems, cutOffResult, toolUse } from './items'
import type { GetAccountTokenUsageResponse } from './protocol/ts/v2/GetAccountTokenUsageResponse'
import type { Thread } from './protocol/ts/v2/Thread'
import type { ThreadItem } from './protocol/ts/v2/ThreadItem'
import type { ThreadListResponse } from './protocol/ts/v2/ThreadListResponse'
import type { ThreadReadResponse } from './protocol/ts/v2/ThreadReadResponse'
import type { ThreadSourceKind } from './protocol/ts/v2/ThreadSourceKind'
import type { ThreadUsage } from './protocol/ts/v2/ThreadUsage'
import type { Turn } from './protocol/ts/v2/Turn'
import { subagentEvent, subagentEvents, type SubagentEvent } from './subagent-events'

/** The sources a person starts a thread from; the Subagents' threads (`subAgent*`) are not Sessions of their own. */
export const HISTORY_SOURCE_KINDS: readonly ThreadSourceKind[] = ['cli', 'vscode', 'exec', 'appServer']

/** The threads one page of `thread/list` asks for. */
export const THREAD_PAGE = 100

/**
 * How many pages of `thread/list` a list reads at most.
 * shortcut: a Project's threads past the newest THREAD_PAGE × THREAD_PAGES of every folder are not
 * listed, redo with Codex's own `cwd` filter once it matches a folder by prefix and case.
 */
export const THREAD_PAGES = 20

/** The `originator` of the threads worfy starts (clientInfo.name of app-server.ts). */
const WORFY_ORIGINATOR = 'worfy'

/** Where a thread was started: in worfy, outside it, or null when Codex did not record it. */
export function originOf(thread: Thread): HistorySession['origin'] {
  if (typeof thread.originator !== 'string' || thread.originator === '') return null
  return thread.originator === WORFY_ORIGINATOR ? 'worfy' : 'external'
}

/**
 * The name a thread shows: its own, else its first message; null when it has neither. On one line and whole
 * (wholeTitle): the handlers that give it to a list cut it to the length of a Claude Session's title after
 * masking it (oneLineTitle, worfy-prompt-privacy ticket 10) — Codex's preview is the whole first message, which
 * would stretch every list that shows it (worfy-polish ticket 51).
 */
function titleOf(thread: Thread): string | null {
  const name = typeof thread.name === 'string' ? thread.name.trim() : ''
  if (name !== '') return wholeTitle(name)
  // The preview is the text the model got: without the line Masking added for it (worfy-habits ticket 04).
  const preview = typeof thread.preview === 'string' ? withoutModelLine(thread.preview.trim()) : ''
  return preview === '' ? null : wholeTitle(preview)
}

/**
 * The past Sessions among `threads` whose folder is `root` or inside it, by the rules of `platform`,
 * both paths in NFC (macOS hands out a name in NFD as often as in NFC).
 */
export function codexHistorySessions(threads: readonly Thread[], root: string, platform: NodeJS.Platform = process.platform): HistorySession[] {
  return threads.flatMap((thread) => {
    if (typeof thread.cwd !== 'string' || !isInsidePath(thread.cwd.normalize('NFC'), root.normalize('NFC'), platform)) return []
    return [{ id: thread.id, cwd: thread.cwd, title: titleOf(thread), updatedAt: typeof thread.updatedAt === 'number' ? thread.updatedAt * 1000 : null, origin: originOf(thread) }]
  })
}

/**
 * The text of a user's message: its text parts, and a skill it called by its `$name`; without the line Masking added
 * for the model (worfy-habits ticket 04).
 */
function userText(item: Extract<ThreadItem, { type: 'userMessage' }>): string {
  const text = item.content
    .flatMap((input) => {
      if (input.type === 'text') return [input.text]
      if (input.type === 'skill' && !item.content.some((each) => each.type === 'text' && each.text.includes(`$${input.name}`))) return [`$${input.name}`]
      return []
    })
    .join('\n')
  return withoutModelLine(text)
}

/** The skills a user's message calls, as its notice names them (worfy-live-blocks ticket 07). By the protocol: no recording of 0.166.0 has a `skill` input. */
function skillsCalled(item: Extract<ThreadItem, { type: 'userMessage' }>): { skills?: string[] } {
  const skills = item.content.flatMap((input) => (input.type === 'skill' ? [input.name] : []))
  return skills.length === 0 ? {} : { skills }
}

const isoOf = (seconds: number | null | undefined): string | undefined => (typeof seconds === 'number' ? new Date(seconds * 1000).toISOString() : undefined)
const isoOfMs = (ms: number | null | undefined): string | undefined => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined)

/** Whether Codex has no end of the item, whatever kind of tool it is: `inProgress` is the same word in each status. */
const unfinished = (item: ThreadItem): boolean => 'status' in item && item.status === 'inProgress'

/**
 * When the thread last gave a sign, in ms: the latest time of its turns and items; null when they have none. A turn's own
 * time is in whole seconds, so it counts to the end of its second. Not `thread.updatedAt`: Codex may move it when a thread
 * is resumed, and worfy resumes its Sessions after a restart.
 */
export function lastSign(turns: readonly Turn[]): number | null {
  const times = turns.flatMap((turn) => [
    ...[turn.startedAt, turn.completedAt].flatMap((at) => (typeof at === 'number' ? [at * 1000 + 999] : [])),
    ...turn.items.flatMap(({ startedAtMs, completedAtMs }) => [startedAtMs, completedAtMs].flatMap((at) => (typeof at === 'number' ? [at] : []))),
  ])
  return times.length === 0 ? null : times.reduce((a, b) => Math.max(a, b))
}

/**
 * How many of the first turns of the thread nothing runs of any more (worfy-polish ticket 601): worfy started the thread,
 * and these gave no sign since the worfy that reads it started, at `startedAt`. A Codex worfy runs ends with worfy, so what
 * they left open is cut off, whatever turns came after. Null for `startedAt`: not known, and a thread of a terminal says
 * nothing by its age: its turn may be a long quiet command.
 * shortcut: a thread of worfy that a terminal or another running worfy resumed, whose command there is quiet since before
 * worfy started, reads as cut off until its next item, redo when `thread/read` tells which process holds a turn.
 */
function deadTurns(thread: Thread, startedAt: number | null): number {
  const turns = thread.turns ?? []
  if (startedAt === null || originOf(thread) !== 'worfy' || lastSign(turns) === null) return 0
  const since = turns.findIndex((turn) => (lastSign([turn]) ?? -Infinity) >= startedAt)
  return since < 0 ? turns.length : since
}

/** Whether Codex recorded no end of the turn: it runs, or its process was killed (mayRun). */
export const openTurn = (turn: Turn): boolean => turn.status === 'inProgress' || (turn.status === 'interrupted' && typeof turn.completedAt !== 'number' && (turn.error ?? null) === null)

/**
 * Whether the turn may still run. Only the Codex that runs a turn knows it as `inProgress`: worfy reads the thread by an
 * app-server of its own, which gives a turn whose end is not recorded as `interrupted`, with no end time and no error
 * (codex-messages/threads.jsonl), so one that works in a terminal reads as one that was killed. Such a turn runs while it is
 * the last of the thread and the thread is not `dead`, all its turns (deadTurns); the turn inside a `/review` runs as long
 * as the review, its root, does.
 */
function mayRun(turns: readonly Turn[], turn: Turn, dead: boolean): boolean {
  if (dead) return false
  const root = turns.find(({ id }) => id === turn.rootTurnId) ?? turn
  const last = turns.at(-1)
  return openTurn(turn) && openTurn(root) && (turn === last || root === last)
}

/**
 * The end of a turn that failed or was interrupted, as the live chat gives it (its `result`, items.ts): why it stopped. Without it
 * the person's message stands with nothing under it (worfy-polish ticket 529). A turn that completed needs none, one that may
 * still run has none yet (mayRun), and the inner turn of a `/review` gets none: nothing completes it, so Codex names it
 * interrupted though the review went well (codex-messages/threads.jsonl).
 */
function turnEnd(thread: Thread, turn: Turn, items: CodexItems, dead: boolean): AgentEvent[] {
  if ((turn.status !== 'failed' && turn.status !== 'interrupted') || mayRun(thread.turns, turn, dead)) return []
  const root = turn.rootTurnId === turn.id ? undefined : thread.turns.find(({ id }) => id === turn.rootTurnId)
  if (root?.items.some(({ type }) => type === 'enteredReviewMode') === true) return []
  return items.take({ method: 'turn/completed', params: { threadId: thread.id, turn } })
}

/**
 * The transcript entries of a thread read with its turns: per item, the events a live Session gives
 * when the item completes (items.ts), each with the item's id and the item's own time — its start for
 * a message of the user and a tool call, its end for the rest — else the time its turn started. The
 * items about Subagents give `subagent` events (subagentEvents), which the Flight Recorder builds an
 * agent's spans from (worfy-multi-vendor ticket 40).
 *
 * A tool call Codex never ended (`inProgress`: worfy, Codex or an Interrupt cut it off) has no result (worfy-polish
 * ticket 504): in a turn that may still run (mayRun) it is a call that still works, in any other a call that was cut off,
 * whose end says so (cutOffResult). Either way a restart counts it among the calls that may or may not have run.
 *
 * A turn that failed or was interrupted ends with its `result` (turnEnd), at the time it ended. An interrupted one ends the
 * Subagents still open before it, as in the live chat (LiveSubagents), and so does the last turn before worfy started, though
 * the thread went on since (deadTurns): Codex records no end of a Subagent that worked on after its turn.
 *
 * `startedAt` is when the worfy that reads the thread started, in ms (deadTurns); null when it is not known.
 */
export function codexTranscript(thread: Thread, startedAt: number | null = null): TranscriptEntry[] {
  // Only item/completed and the end of a turn go in: the context is asked for a turn's init, which a read never gives.
  const items = new CodexItems({ threadId: () => thread.id, cwd: () => thread.cwd, version: () => thread.cliVersion, model: () => thread.model ?? '', preset: () => '' })
  const turns = thread.turns ?? []
  const before = deadTurns(thread, startedAt)
  const dead = before === turns.length
  /** The Subagents that run at the entry being read, each with its last start. */
  const open = new Map<string, SubagentEvent>()
  return turns.flatMap((turn: Turn, index) => {
    const turnStart = isoOf(turn.startedAt)
    const entry = (item: ThreadItem, event: AgentEvent, ms: number | null | undefined): TranscriptEntry => {
      const timestamp = isoOfMs(ms) ?? turnStart
      return { uuid: item.id, ...(timestamp === undefined ? {} : { timestamp }), sidechain: false, event }
    }
    const entries = turn.items.flatMap((item) => {
      if (item.type === 'userMessage') return [entry(item, { type: 'notice', kind: 'user', text: userText(item), ...skillsCalled(item) }, item.startedAtMs)]
      const ofSubagents = subagentEvents(item)
      if (ofSubagents !== null) {
        for (const { event } of ofSubagents) {
          if (event.phase === 'started') open.set(event.taskId, { ...event, description: event.description ?? open.get(event.taskId)?.description ?? null })
          else open.delete(event.taskId)
        }
        return ofSubagents.map(({ at, event }) => entry(item, event, at))
      }
      const use = unfinished(item) ? toolUse(item) : null
      if (use !== null) {
        return [entry(item, use, item.startedAtMs), ...(mayRun(turns, turn, dead) ? [] : cutOffResult(item).map((event) => entry(item, event, item.completedAtMs ?? item.startedAtMs)))]
      }
      const events = items.take({ method: 'item/completed', params: { threadId: thread.id, turnId: turn.id, item, completedAtMs: 0 } })
      return events.map((event) => entry(item, event, event.type === 'tool_use' ? item.startedAtMs : (item.completedAtMs ?? item.startedAtMs)))
    })
    const timestamp = isoOf(turn.completedAt) ?? entries.at(-1)?.timestamp ?? turnStart
    const end = turnEnd(thread, turn, items, dead)
    const over = end.some((event) => event.type === 'result' && event.interrupted) || index === before - 1
    const left = over ? [...open.values()].map(({ taskId, toolUseId, description }) => subagentEvent('finished', taskId, toolUseId ?? taskId, { description, status: 'stopped' })) : []
    if (over) open.clear()
    return [...entries, ...[...left, ...end].map((event): TranscriptEntry => ({ uuid: turn.id, ...(timestamp === undefined ? {} : { timestamp }), sidechain: false, event }))]
  })
}

/** A count of a usage group: the protocol types it bigint, JSON gives a number; null when Codex gives none. */
function countOf(value: bigint | number | null): number | null {
  const count = typeof value === 'bigint' ? Number(value) : value
  return typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null
}

/** The sum of two counts; unknown when either is. */
const sum = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b)

const TOKEN_KEYS = ['input', 'output', 'cacheRead'] as const

/**
 * The tokens of a thread from its usage groups (one per model, reasoning effort and speed): summed per model
 * and for the thread. Codex's `inputTokens` holds the whole prompt, the cached part with it (as
 * `thread/tokenUsage/updated` gives it, items.ts), so `input` is what the cache did not give. A count Codex
 * gives as null makes every sum it goes into unknown: a model's and the thread's.
 */
export function codexHistoryUsage(usage: ThreadUsage): HistoryUsage {
  const total: HistoryTokens = { input: 0, output: 0, cacheRead: 0 }
  const models = new Map<string | null, HistoryUsage['models'][number]>()
  for (const group of usage.groups) {
    const prompt = countOf(group.inputTokens)
    const cacheRead = countOf(group.cachedInputTokens)
    const counts: HistoryTokens = { input: prompt === null || cacheRead === null ? null : Math.max(0, prompt - cacheRead), output: countOf(group.outputTokens), cacheRead }
    const model = typeof group.model === 'string' && group.model !== '' ? group.model : null
    const sums = models.get(model) ?? { model, input: 0, output: 0, cacheRead: 0 }
    models.set(model, sums)
    for (const key of TOKEN_KEYS) {
      sums[key] = sum(sums[key], counts[key])
      total[key] = sum(total[key], counts[key])
    }
  }
  return { total, models: [...models.values()] }
}

export interface CodexHistoryOptions {
  /** appCodexStarter by default; tests start the fake. */
  start?: StartCodex
  /** The folders Codex keeps its threads in (src/main/storage/vendor-homes.ts); those of the Machine by default. */
  codexHomes?: () => Promise<readonly string[]>
  /** The rules paths compare by; process.platform by default. */
  platform?: NodeJS.Platform
  /**
   * When the worfy that asks started, in ms (deadTurns); the start of this process by default, by the clock of the wall:
   * `process.uptime()` may leave the sleep of the computer out, and a start worked out from it would come too late.
   */
  startedAt?: number
}

/** Every thread `thread/list` gives of a started app-server, of any folder: the newest first, THREAD_PAGES pages at most. */
export async function listCodexThreads(ask: CodexAsk): Promise<Thread[]> {
  const all: Thread[] = []
  let cursor: string | null = null
  for (let page = 0; page < THREAD_PAGES; page++) {
    const answer: ThreadListResponse = await ask.request<ThreadListResponse, 'thread/list'>(
      'thread/list',
      { limit: THREAD_PAGE, sortKey: 'updated_at', sortDirection: 'desc', sourceKinds: [...HISTORY_SOURCE_KINDS], archived: false, ...(cursor === null ? {} : { cursor }) },
      CODEX_ASK_TIMEOUT_MS,
    )
    all.push(...answer.data)
    cursor = answer.nextCursor ?? null
    if (cursor === null) break
  }
  return all
}

/** The history part of the Codex driver over `options`. */
export function codexHistoryPart(options: CodexHistoryOptions = {}): HistoryPart {
  const start = options.start ?? appCodexStarter
  const homes = options.codexHomes ?? codexHomes
  const platform = options.platform ?? process.platform
  return {
    async list(cwd) {
      if (!(await codexThere(homes))) return []
      return codexHistorySessions(await withCodex(start, undefined, listCodexThreads), cwd, platform)
    },
    async read(id) {
      if (!(await codexThere(homes))) throw new Error(`Codex has no thread ${id}: it has no home folder`)
      const answer = await withCodex(start, undefined, (ask) => ask.request<ThreadReadResponse, 'thread/read'>('thread/read', { threadId: id, includeTurns: true }, CODEX_ASK_TIMEOUT_MS))
      return codexTranscript(answer.thread, options.startedAt ?? performance.timeOrigin)
    },
    async usage(id) {
      if (!(await codexThere(homes))) throw new Error(`Codex has no thread ${id}: it has no home folder`)
      const answer = await withCodex(start, undefined, (ask) => ask.request<GetAccountTokenUsageResponse, 'account/usage/read'>('account/usage/read', { threadId: id }, CODEX_ASK_TIMEOUT_MS))
      return answer.threadUsage === null || answer.threadUsage === undefined ? null : codexHistoryUsage(answer.threadUsage)
    },
  }
}

/** The history part of the app's Codex driver. */
export const codexHistory: HistoryPart = codexHistoryPart()

/** No turn of a Codex Session: not there, or not its. */
const NO_CODEX_TURN: AgentTurnAnswer = { found: false, vendor: 'codex', turn: null, next: null, subagents: [] }

/** The Codex turn that holds the item `id`. */
const codexTurnOf = (thread: Thread, id: string | undefined): Turn | undefined => (id === undefined ? undefined : (thread.turns ?? []).find((turn) => turn.items.some((item) => item.id === id)))

/**
 * The turn `question` names of a thread read with its turns (worfy-agent-turn ticket 04): the model of the turn
 * (src/shared/agent-turn/model.ts) over its transcript entries, with Codex's own times of the turn — its start and its
 * end, and in its section's result how long it took and how it ended — which its items alone do not give. A turn of
 * worfy that is part of a Codex turn (a message steered into it) takes the start only when it is the first, and the end
 * and the result only when it is the last. A Subagent of Codex has no transcript: it is one lane with no steps.
 * `startedAt`: as codexTranscript takes it.
 */
export function codexOldTurn(thread: Thread, question: TurnQuestion, startedAt: number | null = null): AgentTurnAnswer {
  const entries = codexTranscript(thread, startedAt)
  // Without the ends of the turns: Codex's own, with their times, go on below, and a `result` among the events means a live Session there.
  const turns = agentTurns(mainThreadEvents(entries.filter(({ event }) => event.type !== 'result')), { vendor: 'codex' })
  const prompt = (at: number | null): TranscriptEntry | undefined => entries.find((entry) => entry.event.type === 'notice' && entry.event.kind === 'user' && entry.timestamp !== undefined && Date.parse(entry.timestamp) === at)
  const at = 'at' in question ? question.at : (() => {
    const entry = entries.find((each) => each.uuid === question.uuid && each.event.type === 'notice')
    return entry?.timestamp === undefined ? null : Date.parse(entry.timestamp)
  })()
  if (at === null) return NO_CODEX_TURN
  const index = turns.findIndex((turn) => turn.prompt !== null && turn.start !== null && turn.start >= at)
  const turn = turns[index]
  if (turn === undefined) return NO_CODEX_TURN
  const next = turns[index + 1]?.start ?? null
  const own = codexTurnOf(thread, prompt(turn.start)?.uuid)
  const timed = { ...turn, sections: [...turn.sections] }
  if (own !== undefined) {
    const first = own.items.find((item) => item.type === 'userMessage')?.id === prompt(turn.start)?.uuid
    const last = next === null || codexTurnOf(thread, prompt(next)?.uuid) !== own
    if (first && typeof own.startedAt === 'number') timed.start = own.startedAt * 1000
    if (last && typeof own.completedAt === 'number') {
      timed.end = own.completedAt * 1000
      const section = timed.sections.at(-1)
      if (section !== undefined && own.status !== 'inProgress') {
        const durationMs = own.durationMs ?? (timed.start === null ? 0 : timed.end - timed.start)
        timed.sections[timed.sections.length - 1] = { ...section, end: timed.end, result: { subtype: own.status, isError: own.status === 'failed', durationMs, interrupted: own.status === 'interrupted' } }
      }
    }
  }
  return { found: true, vendor: 'codex', turn: turnForWindow(timed), next, subagents: turn.subagents.map(({ taskId }) => ({ taskId, agentId: null, turns: null })) }
}

/** What reads an old turn of a Codex Session: a short `codex app-server`, at each ask. */
export interface CodexTurnReader {
  turn(id: string, question: TurnQuestion): Promise<AgentTurnAnswer>
}

/** No Codex to read a turn from. */
export const NO_CODEX_TURNS: CodexTurnReader = { turn: async () => NO_CODEX_TURN }

/**
 * The reader of old turns of Codex threads over `options` (worfy-agent-turn ticket 04): `thread/read` with the turns, as
 * read() of the history part, then the turn (codexOldTurn). It starts a process: the window asks only at the person's
 * ask (`claudeHome.agentTurn`), never for a subscription.
 */
export function codexTurnReader(options: CodexHistoryOptions = {}): CodexTurnReader {
  const start = options.start ?? appCodexStarter
  const homes = options.codexHomes ?? codexHomes
  return {
    async turn(id, question) {
      if (!(await codexThere(homes))) return NO_CODEX_TURN
      const answer = await withCodex(start, undefined, (ask) => ask.request<ThreadReadResponse, 'thread/read'>('thread/read', { threadId: id, includeTurns: true }, CODEX_ASK_TIMEOUT_MS))
      return codexOldTurn(answer.thread, question, options.startedAt ?? performance.timeOrigin)
    },
  }
}

/** The app's reader of old Codex turns. */
export const appCodexTurns: CodexTurnReader = codexTurnReader()
