// What moves with the Assistant from one Machine of a pair to the other (worfy-assistant-home ticket 05; ADR-0129), and what
// is done with the files that hold it. docs/features/assistant.md has the table of what moves and what stays.
//
// - setOf() reads it on the Machine the Assistant leaves, which has stopped by then; takeSet() puts it in the place of what
//   the other Machine has, turned to its point of view (turn, ids.ts). Each file is written whole and the same set can be
//   taken any number of times, so a move that broke off between two of them is simply made anew. What the process holds of
//   the files is read anew, or the next change would write the old state over the new one.
// - keepBefore() puts what the second Machine had of its own aside before it enters a pair. Nobody deletes it.
// - dropForeign(), once there is no pair: what names a Project or an item of the other Machine goes, and a duty chosen for
//   Projects of that Machine alone is turned off, for without them its scope would read as All Projects.
//
// Of the newer files (worfy-polish 556–573): `starts` of window.json moves with it. Of assistant/jira-sites.json only how far
// each site was checked goes along. assistant/partner-items.json is what one Machine knows of the other: PartnerItems drops
// it once the Assistant does not work here. assistant/chat-steps/ stays, for the other Machine never sees more of a step than its
// name: the answers keep their strips where they were given.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { AttentionItem } from '../../../shared/assistant/attention'
import type { AssistantProposal } from '../../../shared/assistant/proposals'
import { assistantScheduleChoiceSchema, SOURCE_CHECK_KINDS, type AssistantScheduleChoice, type AssistantScheduleSettings } from '../../../shared/assistant/schedule/settings'
import { dailyWakeLimitOf, dailyWakeLimitSchema, type AssistantSettings } from '../../../shared/assistant/settings'
import { readAgain, readJsonFile, writeJsonFile } from '../../storage/json-file'
import type { Duties } from '../duties/duties'
import { assistantMemoryPath, assistantMemorySchema, type AssistantMemory } from '../duties/memory'
import type { ProposalBook } from '../proposals/book'
import { removeFile } from '../../storage/remove'
import { CHECK_MARKS_FILE, checkMarksSchema, type CheckScheduler } from '../schedule/scheduler'
import { chatStateFile, chatStatePath } from '../session/chat-store'
import { movedJiraSitesSchema, type JiraSites } from '../sources/jira-sites'
import { WAKE_FILE } from '../wake/loop'
import { wakeStateSchema } from '../wake/planner'
import { windowStateFile, windowStatePath, windowStateSchema } from '../window/store'
import type { AssistantWindow } from '../window/view'
import { isForeign, projectOfDuty, turn } from './ids'
import { scheduleInForce } from './serve'

export const movedSetSchema = z.object({
  memory: assistantMemorySchema,
  window: windowStateSchema,
  /** Absent: the Assistant decided on no wake yet. */
  wake: wakeStateSchema.optional(),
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
  window: Pick<AssistantWindow, 'reload'>
  checks: Pick<CheckScheduler, 'marksOf' | 'takeMarks'>
  jira: Pick<JiraSites, 'moved' | 'goOn'>
}

const memoryOf = (root: string): AssistantMemory => readAgain(() => readJsonFile(assistantMemoryPath(root), assistantMemorySchema)) ?? { duties: {}, rules: [], items: {} }

/** What moves, as this Machine keeps and names it. Throws while a file of it cannot be read. */
export function setOf({ root, settings, checks, jira }: SetParts): MovedSet {
  const wake = readAgain(() => readJsonFile(join(root, WAKE_FILE), wakeStateSchema))
  const sites = jira.moved()
  return {
    memory: memoryOf(root),
    window: readAgain(() => windowStateFile(windowStatePath(root)).read()),
    ...(wake === undefined ? {} : { wake }),
    marks: checks.marksOf(SOURCE_CHECK_KINDS),
    ...(sites === null ? {} : { jira: sites }),
    dailyWakeLimit: dailyWakeLimitOf(settings.get()),
    assistantSchedule: scheduleInForce(settings.get()),
  }
}

/** Puts the set Machine `from` gave in place of what this one, `to`, has; `items` are its own. Throws when the disk refuses any of it: the move is then made anew. */
export function takeSet(parts: SetParts, set: MovedSet, names: { from: string; to: string; items: readonly Pick<AttentionItem, 'id' | 'revision'>[] }): void {
  const { root } = parts
  const turned = turn(names)
  try {
    writeJsonFile(assistantMemoryPath(root), assistantMemorySchema, turned.memory(set.memory))
    windowStateFile(windowStatePath(root)).write(turned.window(set.window))
    // Without one the decision to wake begins as it would have there, not from what this Machine had before the pair.
    if (set.wake === undefined) removeFile(join(root, WAKE_FILE))
    else writeJsonFile(join(root, WAKE_FILE), wakeStateSchema, turned.wake(set.wake))
    parts.checks.takeMarks(SOURCE_CHECK_KINDS, set.marks)
    if (set.jira !== undefined) parts.jira.goOn(set.jira)
    clearChat(root)
    parts.settings.set({ assistant: { dailyWakeLimit: set.dailyWakeLimit }, assistantSchedule: set.assistantSchedule })
  } finally {
    // Also of the files before the one that was refused.
    reload(parts)
  }
}

function reload({ duties, proposals, window }: SetParts): void {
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

const beforeSettingsSchema = z.object({ assistantSchedule: assistantScheduleChoiceSchema.optional() })

/** Copies what a pair would write over; a folder that is there from an earlier pair stays, and the new one has the date in its name. Answers its path. */
export function keepBefore(root: string, settings: AssistantScheduleSettings, now: number): string {
  const first = join(root, 'assistant', BEFORE_PAIR)
  const dated = `${first}-${new Date(now).toISOString().slice(0, 10)}`
  let folder = existsSync(first) ? dated : first
  for (let number = 2; existsSync(folder); number += 1) folder = `${dated}-${number}`
  mkdirSync(folder, { recursive: true })
  for (const file of [assistantMemoryPath(root), windowStatePath(root), join(root, WAKE_FILE), join(root, CHECK_MARKS_FILE)]) if (existsSync(file)) copyFileSync(file, join(folder, basename(file)))
  // `assistantSchedule` of app-settings.json, whose other fields no pair touches.
  const { assistantSchedule } = settings
  writeJsonFile(join(folder, 'app-settings.json'), beforeSettingsSchema, assistantSchedule === undefined ? {} : { assistantSchedule })
  return folder
}

/** `memory` without what names a Project or an item of another Machine; the same object when nothing does. */
export function withoutForeign(memory: AssistantMemory): AssistantMemory {
  const far = (id: string | null | undefined): boolean => id != null && isForeign(id)
  const ofFar = (duty: string): boolean => far(projectOfDuty(duty))
  const card = ({ item, prepare, schedule, change }: AssistantProposal): boolean =>
    far(prepare?.projectId) || far(schedule?.fields?.projectId) || (far(item) && change == null && schedule == null) || Object.keys(change?.duties ?? {}).some(ofFar)
  const next: AssistantMemory = {
    ...memory,
    duties: Object.fromEntries(
      Object.entries(memory.duties).flatMap(([id, state]) => {
        if (ofFar(id)) return []
        if (state.projects?.some(far) !== true) return [[id, state]]
        const { projects, ...rest } = state
        const own = projects.filter((project) => !far(project))
        return [[id, own.length === 0 ? { ...rest, enabled: false } : { ...rest, projects: own }]]
      }),
    ),
    rules: memory.rules.filter((rule) => !far(rule.projectId) && !ofFar(rule.duty)),
    items: Object.fromEntries(Object.entries(memory.items).filter(([id]) => !far(id))),
    ...(memory.proposals === undefined ? {} : { proposals: memory.proposals.flatMap((proposal) => (card(proposal) ? [] : [far(proposal.item) ? { ...proposal, item: null } : proposal])) }),
  }
  return JSON.stringify(next) === JSON.stringify(memory) ? memory : next
}

/** There is no pair: nothing of the other Machine is left in the duties, the rules, the cards and the Snoozes. Writes nothing when nothing is. */
export function dropForeign(parts: SetParts): void {
  const { root } = parts
  const memory = memoryOf(root)
  const own = withoutForeign(memory)
  const store = windowStateFile(windowStatePath(root))
  const window = readAgain(() => store.read())
  const snoozes = window.snoozes.filter((snooze) => !isForeign(snooze.itemId))
  if (own === memory && snoozes.length === window.snoozes.length) return
  try {
    if (own !== memory) writeJsonFile(assistantMemoryPath(root), assistantMemorySchema, own)
    if (snoozes.length !== window.snoozes.length) store.write({ ...window, snoozes })
  } finally {
    reload(parts)
  }
}
