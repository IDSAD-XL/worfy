// What moves with the Assistant from one Machine of a pair to the other (worfy-assistant-home ticket 05; ADR-0129), and what
// is done with the files that hold it. docs/features/assistant.md has the table of what moves and what stays.
//
// - setOf() reads it on the Machine the Assistant leaves, which has stopped by then; takeSet() puts it in the place of what
//   the other Machine has, turned to its point of view (turn, ids.ts). Each file is written whole and the same set can be
//   taken any number of times, so a move that broke off between two of them is simply made anew. What the process holds of
//   the files is read anew, or the next change would write the old state over the new one.
// - What is of a Project no Linked machine sees (the Demo project) does not go, and is not written over (portion.ts). No
//   text goes with a token in it (redacted.ts).
// - The messages of Slack and Jira of no Project are the Assistant's, so they go along; the old home lets go of its own once
//   the other one has them (HomeMove.look). Limits and Health are of their Machine.
// - whole() finds what a set of a newer worfy has and this one does not know: it would be lost here, so nothing is taken.
// - keepBefore() puts what the second Machine had of its own aside before it enters a pair. Nobody deletes it.
// - dropForeign(), once there is no pair: what names a Project or an item of the other Machine goes.
//
// Of the newer files (worfy-polish 556–573): `starts` of window.json moves with it. Of assistant/jira-sites.json only how far
// each site was checked goes along. assistant/partner-items.json is what one Machine knows of the other: PartnerItems drops
// it once the Assistant does not work here. assistant/chat-steps/ stays, for the other Machine never sees more of a step than its
// name: the answers keep their strips where they were given.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { attentionItemSchema, type AttentionItem } from '../../../shared/assistant/attention'
import { assistantScheduleChoiceSchema, SOURCE_CHECK_KINDS, type AssistantScheduleChoice, type AssistantScheduleSettings } from '../../../shared/assistant/schedule/settings'
import { dailyWakeLimitOf, dailyWakeLimitSchema, type AssistantSettings } from '../../../shared/assistant/settings'
import { readAgain, readJsonFile, writeJsonFile } from '../../storage/json-file'
import { removeFile } from '../../storage/remove'
import type { AttentionCore } from '../core/attention-core'
import { attentionFileSchema } from '../core/store'
import type { Duties } from '../duties/duties'
import { assistantMemoryPath, assistantMemorySchema, type AssistantMemory } from '../duties/memory'
import type { ProposalBook } from '../proposals/book'
import { CHECK_MARKS_FILE, checkMarksSchema, type CheckScheduler } from '../schedule/scheduler'
import { chatStateFile, chatStatePath } from '../session/chat-store'
import { movedJiraSitesSchema, type JiraSites } from '../sources/jira-sites'
import { WAKE_FILE } from '../wake/loop'
import { wakeStateSchema } from '../wake/planner'
import { windowStateFile, windowStatePath, windowStateSchema, type WindowState } from '../window/store'
import type { AssistantWindow } from '../window/view'
import { turn } from './ids'
import type { Left } from './left'
import { FOREIGN, itemsOutOfList, leftIn, localAmong, localIn, memoryWith, memoryWithout, ofLocal, wakeWith, wakeWithout, windowWith, windowWithout, type AssistantFiles, type IsLocal } from './portion'
import { memoryRedacted, messageRedacted, windowRedacted } from './redacted'
import { scheduleInForce } from './serve'

export const movedSetSchema = z.object({
  memory: assistantMemorySchema,
  window: windowStateSchema,
  /** Absent: the Assistant decided on no wake yet. */
  wake: wakeStateSchema.optional(),
  /** The messages of outside sources of no Project, and the keys of all that were taken (AttentionCore.messages). */
  messages: z.object({ items: z.array(attentionItemSchema), seen: z.record(z.string(), z.number()) }),
  /** Of the outside sources; the CI of the main branches each Machine reads for itself. */
  marks: checkMarksSchema,
  jira: movedJiraSitesSchema.optional(),
  dailyWakeLimit: dailyWakeLimitSchema,
  /** In force, each field given: one left out would keep what the other Machine has. */
  assistantSchedule: assistantScheduleChoiceSchema,
})
export type MovedSet = z.output<typeof movedSetSchema>

/** What holds the state of the Assistant on this Machine. */
export interface SetParts {
  /** worfy's data root. */
  root: string
  settings: { get(): AssistantSettings & AssistantScheduleSettings; set(patch: { assistant?: { dailyWakeLimit: number }; assistantSchedule?: AssistantScheduleChoice }): unknown }
  duties: Pick<Duties, 'reload'>
  proposals: Pick<ProposalBook, 'reload'>
  window: Pick<AssistantWindow, 'reload' | 'cardsShown'>
  /** The attention core: it holds the messages. */
  messages: Pick<AttentionCore, 'messages' | 'takeMessages'>
  checks: Pick<CheckScheduler, 'marksOf' | 'takeMarks'>
  jira: Pick<JiraSites, 'moved' | 'goOn'>
  /** The Projects of this Machine as they are now; `localOnly`: no Linked machine sees it. */
  projects(): readonly { id: string; localOnly?: boolean }[]
  /** The Project of a Schedule of this Machine. */
  projectOfSchedule?(scheduleId: string): string | null
}

const memoryOf = (root: string): AssistantMemory => readAgain(() => readJsonFile(assistantMemoryPath(root), assistantMemorySchema)) ?? { duties: {}, rules: [], items: {} }
const windowOf = (root: string): WindowState => readAgain(() => windowStateFile(windowStatePath(root)).read())
const wakeOf = (root: string) => readAgain(() => readJsonFile(join(root, WAKE_FILE), wakeStateSchema))
const filesOf = (root: string) => ({ memory: memoryOf(root), window: windowOf(root), wake: wakeOf(root) }) satisfies AssistantFiles
const isLocalIn = ({ projects }: Pick<SetParts, 'projects'>): IsLocal => localAmong(projects())

/** What moves, as this Machine keeps and names it. Throws while a file of it cannot be read. */
export function setOf(parts: SetParts): MovedSet {
  const { root, settings, checks, jira } = parts
  const { memory, window, wake } = filesOf(root)
  const [sites, isLocal] = [jira.moved(), isLocalIn(parts)]
  const [messages, stays] = [parts.messages.messages(isLocal), ofLocal(isLocal, parts.projectOfSchedule)]
  return {
    memory: memoryRedacted(memoryWithout(memory, stays)),
    window: windowRedacted(windowWithout(window, stays), memory.proposals),
    ...(wake === undefined ? {} : { wake: wakeWithout(wake, stays) }),
    messages: { ...messages, items: messages.items.map(messageRedacted) },
    marks: checks.marksOf(SOURCE_CHECK_KINDS),
    ...(sites === null ? {} : { jira: sites }),
    dailyWakeLimit: dailyWakeLimitOf(settings.get()),
    assistantSchedule: scheduleInForce(settings.get()),
  }
}

/**
 * What setOf() leaves here, for the note beside the record (left.ts). `joins`: this Machine enters a pair and gives nothing
 * away. All it has is put aside (keepBefore), and only what is of its Demo project is in use again once the Assistant comes:
 * a Project that is not in the list any more has nothing to go on with.
 */
export function leftOf({ root, projects, projectOfSchedule }: Pick<SetParts, 'root' | 'projects' | 'projectOfSchedule'>, joins = false): Left {
  return leftIn(filesOf(root), ofLocal(joins ? localIn(projects()) : isLocalIn({ projects }), projectOfSchedule))
}

/** How many of the cards on the screen setOf() leaves here: they are on none while the Assistant works on the other Machine. */
export function cardsLeft(parts: Pick<SetParts, 'root' | 'projects' | 'projectOfSchedule' | 'window'>): number {
  const shown = parts.window.cardsShown()
  return leftOf(parts).cards.filter((id) => shown.has(id)).length
}

/** Whether `known`, what the parse of `raw` gave, has every field and every entry of it, at any depth. */
function whole(raw: unknown, known: unknown): boolean {
  // A text may come out trimmed, and is known; a value this worfy knows no meaning of comes out undefined (`.catch`).
  if (typeof raw !== 'object' || raw === null) return known !== undefined && (typeof known !== 'object' || known === null)
  if (typeof known !== 'object' || known === null || Array.isArray(raw) !== Array.isArray(known)) return false
  if (Array.isArray(raw)) return raw.length === (known as unknown[]).length && raw.every((each, index) => whole(each, (known as unknown[])[index]))
  return Object.entries(raw).every(([key, value]) => value === undefined || (Object.hasOwn(known, key) && whole(value, (known as Record<string, unknown>)[key])))
}

/** The set `raw` of the other Machine; null when this worfy does not know all of it, so that taking it would lose something. */
export function knownSet(raw: unknown): MovedSet | null {
  const parsed = movedSetSchema.safeParse(raw)
  return parsed.success && whole(raw, parsed.data) ? parsed.data : null
}

/**
 * Puts the set Machine `from` gave in place of what this one, `to`, has, beside what was `left` here; `items` are its own.
 * Without a note of that, by a worfy from before it, what setOf() would leave here now counts. What went along of a Project
 * that was removed here meanwhile is still known by the files here, and waits in them for the Project. Throws when the disk
 * refuses any of it: the move is then made anew.
 */
export function takeSet(parts: SetParts, set: MovedSet, names: { from: string; to: string; items: readonly Pick<AttentionItem, 'id' | 'revision'>[]; left?: Left | undefined }): void {
  const { root } = parts
  const listed = new Set(parts.projects().map((project) => project.id))
  const [found, removed] = [new Set(names.items.map((item) => item.id)), itemsOutOfList(filesOf(root), (id) => listed.has(id))]
  const items = [...names.items, ...removed.filter((item) => !found.has(item.id))]
  const turned = turn({ ...names, items, moved: new Set(set.messages.items.map((item) => item.id)) })
  const left = names.left ?? leftOf(parts)
  try {
    parts.messages.takeMessages({ ...set.messages, items: set.messages.items.map((item) => ({ ...item, duty: item.duty === null ? null : turned.duty(item.duty) })) })
    writeJsonFile(assistantMemoryPath(root), assistantMemorySchema, memoryWith(turned.memory(set.memory), memoryOf(root), left))
    windowStateFile(windowStatePath(root)).write(windowWith(turned.window(set.window), windowOf(root), left))
    // Without one the decision to wake begins as it would have there, not from what this Machine had before the pair.
    if (set.wake === undefined) removeFile(join(root, WAKE_FILE))
    else {
      const [came, own] = [turned.wake(set.wake), wakeOf(root)]
      writeJsonFile(join(root, WAKE_FILE), wakeStateSchema, own === undefined ? came : wakeWith(came, own, left))
    }
    parts.checks.takeMarks(SOURCE_CHECK_KINDS, set.marks)
    if (set.jira !== undefined) parts.jira.goOn(set.jira)
    clearChat(root)
    parts.settings.set({ assistant: { dailyWakeLimit: set.dailyWakeLimit }, assistantSchedule: set.assistantSchedule })
  } finally {
    // Also of the files before the one that was refused.
    reload(parts)
  }
}

function reload({ duties, proposals, window }: Pick<SetParts, 'duties' | 'proposals' | 'window'>): void {
  duties.reload()
  proposals.reload()
  window.reload()
}

/**
 * The model's side of the chat goes: it holds the talk as this Machine last had it. The person's side is in window.json, and
 * the next message starts a new Session.
 */
export function clearChat(root: string): void {
  const store = chatStateFile(chatStatePath(root))
  const state = store.read()
  if (state.conversation === null && state.news.length === 0 && state.newsLeftOut === 0) return
  store.write({ ...state, conversation: null, news: [], newsLeftOut: 0 })
}

/** The folder of what a Machine had of its own before it entered a pair. */
export const BEFORE_PAIR = 'before-pair'

const beforeSettingsSchema = z.object({ assistant: z.object({ dailyWakeLimit: dailyWakeLimitSchema }).optional(), assistantSchedule: assistantScheduleChoiceSchema.optional() })

/** Copies what a pair would write over; a folder that is there from an earlier pair stays, and the new one has the date in its name. Answers its path. */
export function keepBefore({ root, settings, messages }: Pick<SetParts, 'root' | 'settings' | 'messages'>, now: number): string {
  // Read before anything is written: what cannot be read must not be lost with the pair.
  const { items } = messages.messages()
  const first = join(root, 'assistant', BEFORE_PAIR)
  const dated = `${first}-${new Date(now).toISOString().slice(0, 10)}`
  let folder = existsSync(first) ? dated : first
  for (let number = 2; existsSync(folder); number += 1) folder = `${dated}-${number}`
  mkdirSync(folder, { recursive: true })
  for (const file of [assistantMemoryPath(root), windowStatePath(root), join(root, WAKE_FILE), join(root, CHECK_MARKS_FILE)]) if (existsSync(file)) copyFileSync(file, join(folder, basename(file)))
  // The messages of no Project, in the form of assistant/items.json; its other items stay in place.
  if (items.length > 0) writeJsonFile(join(folder, 'items.json'), attentionFileSchema, { since: now, items, seen: {}, conditions: [] })
  // Of app-settings.json what a pair writes over.
  const { assistant, assistantSchedule } = settings.get()
  writeJsonFile(join(folder, 'app-settings.json'), beforeSettingsSchema, {
    ...(assistant?.dailyWakeLimit === undefined ? {} : { assistant: { dailyWakeLimit: assistant.dailyWakeLimit } }),
    ...(assistantSchedule === undefined ? {} : { assistantSchedule }),
  })
  return folder
}

/**
 * There is no pair: nothing that names a Project or an item of the other Machine is left in the duties, the rules, the cards
 * and the section. Writes nothing when nothing is.
 */
export function dropForeign(parts: Pick<SetParts, 'root' | 'duties' | 'proposals' | 'window'>): void {
  const { root } = parts
  const [memory, window] = [memoryOf(root), windowOf(root)]
  const [ownMemory, ownWindow] = [memoryWithout(memory, FOREIGN), windowWithout(window, FOREIGN)]
  const [memoryStays, windowStays] = [JSON.stringify(ownMemory) === JSON.stringify(memory), JSON.stringify(ownWindow) === JSON.stringify(window)]
  if (memoryStays && windowStays) return
  try {
    if (!memoryStays) writeJsonFile(assistantMemoryPath(root), assistantMemorySchema, ownMemory)
    if (!windowStays) windowStateFile(windowStatePath(root)).write(ownWindow)
  } finally {
    reload(parts)
  }
}
