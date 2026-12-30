// What the person has filled in of each poll and not sent yet (worfy-live-blocks tickets 02 and 04).
//
// - Kept like the comments on quotes (../session/quote-store.ts): in memory at once, in this window's localStorage (ADR-0005)
//   WRITE_DELAY_MS after the last change and as the page goes. So it survives another Session, another Project and a restart.
//   It holds what the person typed, as the comments do, and never leaves this window: another Machine starts empty.
// - One entry per poll, `<Project>/<Node>/<Session>:<anchor>` (quoteKey, quoteAnchor): the anchor is the same in the live
//   events and in the transcript. An entry is there only while it holds an answer; one that does not read as one is none.
// - An entry goes once its answer is in the history (settlePolls), with its Node (dropGonePolls), and with a Session that is
//   not among the SESSIONS_KEPT ones of its Node changed last, unless its message waits still. An answer from elsewhere takes
//   away only what it says too: the rest stays in sight, «Filled in and not sent». An archived Node keeps its entries:
//   Resume brings it back.
// - A Session that gets another id takes its entries along (pollsRenamed).
// - An entry the storage refuses is kept in this window alone; the poll says so (useUnsaved), and each later write tries again.
import { create } from 'zustand'
import { z } from 'zod'
import type { Layout } from '../../shared/layout/types'
import { ownWords, type GivenAnswer, type PollAnswer } from '../../shared/polls/answer'
import type { Round } from '../../shared/polls/round'
import type { Polls, PollState } from './read-polls'

/** «Yes» or «No» to the advice, or the place of an option among the question's. */
export type PollPick = 'yes' | 'no' | number

export interface PollDraft {
  /** The button pressed for each question, by its number. */
  picks: Readonly<Record<number, PollPick>>
  /** The person's own words for each question. They count while no button is pressed, and stay in sight while one is. */
  words: Readonly<Record<number, string>>
  /** A poll answered in the chat is open again. */
  reopened: boolean
  /** A folded poll shows the message as it was written. */
  unfolded: boolean
  /** `now`: on its way to main; `sent`: main has it, and the chat shows it once the agent gets it. */
  sending: 'no' | 'now' | 'sent'
  /** The text main took, with the values Masking hid as placeholders; null before. */
  message: string | null
  /** Why the last answer did not go. */
  problem: string | null
  /** Left in the Session a /clear ended, and not changed since: the answers went on under the new id. */
  copy: boolean
  /** When it changed last, ms: which Sessions of a Node are kept. */
  at: number
}

export const EMPTY_DRAFT: PollDraft = { picks: {}, words: {}, reopened: false, unfolded: false, sending: 'no', message: null, problem: null, copy: false, at: 0 }

const PREFIX = 'worfy.polls:'

/** How long after the last change the storage is written, in ms. */
export const WRITE_DELAY_MS = 300

/** The Sessions of one Node whose polls are kept: the ones changed last; as many again that hold copies alone (PollDraft.copy). */
export const SESSIONS_KEPT = 3

const VERSION = 1
const byQuestion = <T extends z.ZodType>(value: T) => z.record(z.string().regex(/^\d{1,2}$/), value)
/**
 * An entry has `editing` too, the questions left open in worfy before ticket 13: it is not read, and written empty. That
 * version requires it: after a rollback it would find no answers, and a poll whose message waits open again. For the same
 * reason the questions answered «No» (ticket 14) stand in a list of their own: an earlier version refuses them in `picks`.
 */
const entrySchema = z.object({
  v: z.literal(VERSION),
  at: z.number(),
  picks: byQuestion(z.union([z.literal('yes'), z.number().int().nonnegative()])),
  no: z.array(z.number()).default([]),
  words: byQuestion(z.string()),
  reopened: z.boolean(),
  message: z.string().nullable(),
  copy: z.literal(true).optional(),
})

/** Whether the draft holds something a restart must not lose: an answer, or one that waits to go. */
const holdsAnswer = ({ picks, words, message }: PollDraft): boolean => message !== null || Object.keys(picks).length > 0 || Object.values(words).some((text) => text.trim() !== '')

function readStorage(): Record<string, PollDraft> {
  const drafts: Record<string, PollDraft> = {}
  try {
    const storage = globalThis.localStorage
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (!name?.startsWith(PREFIX)) continue
      try {
        const parsed = entrySchema.safeParse(JSON.parse(storage.getItem(name) ?? 'null'))
        if (!parsed.success) continue
        const { at, picks, no, words, reopened, message, copy = false } = parsed.data
        drafts[name.slice(PREFIX.length)] = { ...EMPTY_DRAFT, at, picks: { ...picks, ...Object.fromEntries(no.map((n) => [n, 'no' as const])) }, words, reopened, message, copy, sending: message === null ? 'no' : 'sent' }
      } catch {
        // Not JSON: nothing filled in.
      }
    }
  } catch {
    // An unreadable storage holds nothing.
  }
  return drafts
}

/** The drafts by poll: `<Project>/<Node>/<Session>:<anchor>`. */
export const usePollDrafts = create<Record<string, PollDraft>>(readStorage)

/** The entries whose last write the storage refused. */
const useRefused = create<{ keys: ReadonlySet<string> }>(() => ({ keys: new Set() }))

/** Whether what `key` holds is in this window alone: the storage did not take it. */
export const useUnsaved = (key: string): boolean => useRefused(({ keys }) => keys.has(key))

const pending = new Set<string>()
/** An entry that went to another key, and that key: it leaves the storage once the other is in it. */
const movedTo = new Map<string, string>()
/** The polls whose answer is on its way to main: where each is now (followPoll). */
const onTheirWay = new Set<{ key: string }>()
/** The Session the view of a live Session keeps its polls under: a resumed one's is the id it resumes, not its temporary one. */
const liveSessions = new Map<string, string>()
let timer: ReturnType<typeof setTimeout> | null = null

/** Writes every entry that changed since its last write, now, and the ones the storage refused before. */
export function flushPolls(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  const refused = new Set<string>()
  const drafts = usePollDrafts.getState()
  const keys = [...new Set([...pending, ...useRefused.getState().keys])]
  pending.clear()
  const holds = (key: string): boolean => drafts[key] !== undefined && holdsAnswer(drafts[key])
  for (const key of keys.filter(holds)) {
    const { at, picks, words, reopened, message, copy } = drafts[key]!
    const no = Object.keys(picks).map(Number).filter((n) => picks[n] === 'no')
    movedTo.delete(key)
    try {
      globalThis.localStorage.setItem(PREFIX + key, JSON.stringify({ v: VERSION, at, picks: no.reduce(without, picks), ...(no.length > 0 ? { no } : {}), words, editing: {}, reopened, message, ...(copy ? { copy } : {}) }))
    } catch (error) {
      refused.add(key)
      console.error('[polls] could not keep the answers to a poll', error)
    }
  }
  for (const key of keys) {
    if (holds(key)) continue
    // After a restart the answers are under the old id or under the new one, never under none.
    if (refused.has(movedTo.get(key) ?? '')) {
      pending.add(key)
      continue
    }
    movedTo.delete(key)
    try {
      globalThis.localStorage.removeItem(PREFIX + key)
    } catch {
      // No storage: nothing is there.
    }
  }
  if (refused.size > 0 || useRefused.getState().keys.size > 0) useRefused.setState({ keys: refused })
}

function writeLater(...keys: string[]): void {
  for (const key of keys) pending.add(key)
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(flushPolls, WRITE_DELAY_MS)
}

/** `<Project>/<Node>/<Session>` of a poll, and `<Project>/<Node>/` of either. No id of a Session has a colon. */
const sessionOf = (key: string): string => key.slice(0, key.indexOf(':', key.lastIndexOf('/')))
const nodeOf = (key: string): string => key.slice(0, key.lastIndexOf('/') + 1)

export const pollKey = (session: string, anchor: string): string => `${session}:${anchor}`

export const pollDraft = (key: string): PollDraft => usePollDrafts.getState()[key] ?? EMPTY_DRAFT

/** Takes the drafts of `keys` away, here and in the storage. */
function drop(keys: readonly string[]): void {
  if (keys.length === 0) return
  const gone = new Set(keys)
  usePollDrafts.setState((all) => Object.fromEntries(Object.entries(all).filter(([key]) => !gone.has(key))), true)
  writeLater(...keys)
}

export function changePoll(key: string, change: Partial<PollDraft> | ((now: PollDraft) => Partial<PollDraft>)): void {
  usePollDrafts.setState((all) => {
    const now = all[key] ?? EMPTY_DRAFT
    return { [key]: { ...now, ...(typeof change === 'function' ? change(now) : change), copy: false, at: Date.now() } }
  })
  writeLater(key)
  // The Sessions of this Node past SESSIONS_KEPT, the ones changed longest ago, go; a message that waits keeps its poll.
  // Those with copies alone are counted apart: several /clear push out nothing the person filled in elsewhere.
  const node = nodeOf(key)
  const all = Object.entries(usePollDrafts.getState())
  const newest = new Map<string, { at: number; copies: boolean }>()
  for (const [each, draft] of all) {
    if (nodeOf(each) !== node || !holdsAnswer(draft)) continue
    const known = newest.get(sessionOf(each))
    newest.set(sessionOf(each), { at: Math.max(draft.at, known?.at ?? 0), copies: draft.copy && known?.copies !== false })
  }
  const sessions = [...newest].sort(([, a], [, b]) => b.at - a.at)
  const old = new Set([true, false].flatMap((copies) => sessions.filter(([, each]) => each.copies === copies).slice(SESSIONS_KEPT).map(([session]) => session)))
  if (old.size > 0) drop(all.flatMap(([each, draft]) => (old.has(sessionOf(each)) && draft.message === null ? [each] : [])))
}

/** Main took the answer as `message`. Written at once: after a crash it must not stand there to be sent again. */
export function markSent(key: string, message: string): void {
  changePoll(key, { sending: 'sent', message, reopened: false, unfolded: false })
  flushPolls()
}

/** An answer of `key` is being sent. `key()` is where its poll is by then: the Session may get another id meanwhile. `stop` ends it. */
export function followPoll(key: string): { key: () => string; stop: () => void } {
  const poll = { key }
  onTheirWay.add(poll)
  return { key: () => poll.key, stop: () => void onTheirWay.delete(poll) }
}

/**
 * The person took `message` out of the queue of `session`: the poll it answers is open again, with the same answers.
 * `inWords`: whether the poll of an anchor was answered in the chat meanwhile, so it has to be opened over that.
 */
export function answerCameBack(session: string, message: string, inWords: (anchor: string) => boolean): void {
  const [key] = Object.entries(usePollDrafts.getState()).find(([key, draft]) => sessionOf(key) === session && draft.sending === 'sent' && draft.message === message) ?? []
  if (key !== undefined) changePoll(key, { sending: 'no', message: null, reopened: inWords(key.slice(session.length + 1)) })
}

/**
 * The view of the live Session `sessionId` keeps its polls under `session`. What was filled in under the same Session on
 * another Node of the Project comes along: Resume of an older conversation makes a new Node (src/main/agent/node-sessions.ts,
 * liveNode). Writes the storage refused are tried again.
 */
export function noteLivePolls(sessionId: string, session: string): void {
  liveSessions.set(sessionId, session)
  const project = session.slice(0, session.indexOf('/') + 1)
  const id = session.slice(session.lastIndexOf('/'))
  const elsewhere = Object.keys(usePollDrafts.getState()).map(sessionOf).filter((each) => each !== session && each.startsWith(project) && each.endsWith(id))
  movePolls(new Set(elsewhere), () => session, true)
  if (useRefused.getState().keys.size > 0) timer ??= setTimeout(flushPolls, WRITE_DELAY_MS)
}

/** The Session `sessionId` of the Project as its polls name it, on whichever Node they were filled in; `session` without any. */
export function knownSession(projectId: string, sessionId: string, session: string): string {
  const known = Object.keys(usePollDrafts.getState()).map(sessionOf)
  return known.includes(session) ? session : (known.find((each) => each.startsWith(`${projectId}/`) && each.endsWith(`/${sessionId}`)) ?? session)
}

/**
 * main renamed the live Session `from` to `to`: what was filled in goes to the new id. `sameConversation` false: a `/clear`
 * began another one. The chat still shows the round, so the answers go along, and an answer on its way or in the queue with
 * them; the Session they were filled in keeps a copy that is not sent.
 */
export function pollsRenamed(from: string, to: string, sameConversation: boolean): void {
  const viewed = liveSessions.get(from)
  liveSessions.delete(from)
  const sessions = [...Object.keys(usePollDrafts.getState()), ...[...onTheirWay].map(({ key }) => key)].map(sessionOf).filter((session) => session.endsWith(`/${from}`) || session === viewed)
  movePolls(new Set(sessions), (session) => `${nodeOf(session)}${to}`, sameConversation)
}

/** The answers of two drafts of one poll, of each question the later ones: words that came after a press take it back, as they do where both are typed in one poll. */
function together(one: PollDraft, other: PollDraft): Pick<PollDraft, 'picks' | 'words' | 'at'> {
  const [older, newer] = one.at <= other.at ? [one, other] : [other, one]
  const pressed = Object.entries(older.picks).filter(([n]) => (newer.words[Number(n)] ?? '').trim() === '')
  return { picks: { ...Object.fromEntries(pressed), ...newer.picks }, words: { ...older.words, ...newer.words }, at: newer.at }
}

/** Takes the polls of `sessions` to where `target` says; without `sameConversation` each leaves a copy. */
function movePolls(sessions: ReadonlySet<string>, target: (session: string) => string, sameConversation: boolean): void {
  const drafts = { ...usePollDrafts.getState() }
  const changed: string[] = []
  for (const session of sessions) {
    const next = target(session)
    if (next === session) continue
    for (const poll of onTheirWay) if (sessionOf(poll.key) === session) poll.key = pollKey(next, poll.key.slice(session.length + 1))
    for (const key of Object.keys(drafts).filter((each) => sessionOf(each) === session)) {
      const moved = pollKey(next, key.slice(session.length + 1))
      const draft = drafts[key]!
      const there = drafts[moved]
      drafts[moved] = { ...(there === undefined ? draft : { ...there, ...together(draft, there) }), copy: false }
      if (sameConversation) {
        delete drafts[key]
        for (const [first, then] of movedTo) if (then === key) movedTo.set(first, moved)
        movedTo.set(key, moved)
      } else drafts[key] = { ...draft, sending: 'no', message: null, copy: true }
      changed.push(key, moved)
    }
  }
  if (changed.length === 0) return
  usePollDrafts.setState(drafts, true)
  writeLater(...changed)
}

/** Drops the polls of the Nodes of `projectId` that were in `before` and are not in `after`. A Node absent from both is left alone, as drafts.ts does. */
export function dropGonePolls(projectId: string, before: Layout | undefined, after: Layout): void {
  const now = new Set(after.nodes.map((node) => node.id))
  const gone = new Set((before?.nodes ?? []).filter((node) => !now.has(node.id)).map((node) => `${projectId}/${node.id}/`))
  if (gone.size > 0) drop(Object.keys(usePollDrafts.getState()).filter((key) => gone.has(nodeOf(key))))
}

/** Forgets what memory holds, so the next read is from the storage: for tests, as a restart. */
export function forgetPollsInMemory(): void {
  flushPolls()
  pending.clear()
  movedTo.clear()
  onTheirWay.clear()
  liveSessions.clear()
  useRefused.setState({ keys: new Set() })
  usePollDrafts.setState(readStorage(), true)
}

type Question = Round['questions'][number]

/** What the draft answers to `question`; null: nothing yet. */
export function givenTo({ n, options }: Question, { picks, words }: Pick<PollDraft, 'picks' | 'words'>): GivenAnswer | null {
  const pick = picks[n]
  if (pick === 'yes' || pick === 'no') return { kind: pick }
  const option = pick === undefined ? undefined : options[pick]
  if (option !== undefined) return { kind: 'option', letter: option.letter, label: option.label }
  const text = words[n] ?? ''
  return text.trim() === '' ? null : { kind: 'own', text }
}

/** Whether the poll shows its questions to answer; else it is folded to a line. */
export const isOpen = (state: PollState, draft: Pick<PollDraft, 'sending' | 'reopened'>): boolean => draft.sending !== 'sent' && (state.kind === 'open' || (state.kind === 'chat' && state.last && draft.reopened))

/** `record` without question `n`. */
export const without = <T>(record: Readonly<Record<number, T>>, n: number): Record<number, T> =>
  Object.fromEntries(Object.entries(record).filter(([each]) => Number(each) !== n))

/** The draft as the answers of the whole round, the questions left out among them. */
export const answersOf = ({ questions }: Pick<Round, 'questions'>, draft: Pick<PollDraft, 'picks' | 'words'>): PollAnswer[] =>
  questions.map((question) => ({ n: question.n, title: question.title, given: givenTo(question, draft) }))

/** An answer as the message holds it: its own words without the space around them. */
const asSent = (given: GivenAnswer | null | undefined): string => JSON.stringify(given?.kind === 'own' ? { ...given, text: ownWords(given.text) } : given)

/** What is filled in and is in no answer that went: `answers` are the ones the history has, null without. */
export const unsentOf = (round: Pick<Round, 'questions'>, draft: PollDraft, answers: readonly PollAnswer[] | null): PollAnswer[] =>
  answersOf(round, draft).filter(({ given }, at) => given !== null && asSent(given) !== asSent(answers?.[at]?.given))

/** The history has the answers of these polls of `session`: what was filled in for them is not kept any more, but for what no answer says. */
export function settlePolls(session: string, polls: Polls): void {
  const drafts = usePollDrafts.getState()
  const settled = [...polls].flatMap(([anchor, { round, state }]) => {
    const key = pollKey(session, anchor)
    const draft = drafts[key]
    if (draft === undefined || state.kind !== 'answered' || draft.sending === 'now' || !holdsAnswer(draft)) return []
    return (draft.message === null ? unsentOf(round, draft, state.answers).length === 0 : state.said.includes(draft.message)) ? [key] : []
  })
  drop(settled)
}

/** «Yes» for every question that has advice and no answer yet: «Yes to all advice». */
export function yesToAll({ questions }: Pick<Round, 'questions'>, draft: Pick<PollDraft, 'picks' | 'words'>): PollDraft['picks'] {
  const empty = questions.filter((question) => question.advice !== '' && givenTo(question, draft) === null)
  return { ...draft.picks, ...Object.fromEntries(empty.map(({ n }) => [n, 'yes' as const])) }
}

// A quit or a reload goes before the timer fires: the answers are written as the page goes.
globalThis.addEventListener?.('pagehide', flushPolls)
globalThis.addEventListener?.('beforeunload', flushPolls)
