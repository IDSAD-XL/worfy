// How often a person used each Feature (worfy-insights ticket 03): every answered call of an IPC channel comes by here
// (wrap() of src/main/ipc/index.ts), and the table below says which of them are an act of a person, and of which Feature.
//
// - Counted is what the person began and worfy did. An error never gets here; a refusal that comes as an answer is told
//   from «done» by the same table that tells it to Assistant (../../assistant/calls/outcomes.ts).
// - What the window calls by itself is left out: the replies of a terminal, a review that begins anew on another commit,
//   an answer the window asks for again after a lost link. A message worfy sends itself does not go over IPC at all.
// - A window of a Linked machine that did one of these counts for `machines` too, on the Machine that ran the handler.
//   Its other calls do not: such a window reads and pings by itself as long as it is open.
// - Only the id of the Feature and the count are kept (../collect.ts). While nothing is collected there is no counter, and
//   countUse ends in its first line.
//
// The table names the channels themselves, not their names: a channel that is renamed is a type error here.
import type { z } from 'zod'
import type { FeatureId } from '../../../shared/insights/schema'
import { actionsOwnerCheck } from '../../../shared/ipc/actions'
import { agentSend } from '../../../shared/ipc/agent'
import { assistantSend } from '../../../shared/ipc/assistant'
import { autopilotStart, autopilotStartNow } from '../../../shared/ipc/autopilot'
import { browserAddressed, browserNavigate } from '../../../shared/ipc/browser'
import type { InvokeChannel } from '../../../shared/ipc/channels'
import { epicSave } from '../../../shared/ipc/epic-edit'
import { habitsAdd, habitsUpdate } from '../../../shared/ipc/habits'
import { jiraStartWork } from '../../../shared/ipc/jira'
import { prInboxSend } from '../../../shared/ipc/pr-inbox'
import { prReviewStart, prReviewSubmit } from '../../../shared/ipc/pr-review'
import { schedulesAccept, schedulesCreate, schedulesRunNow } from '../../../shared/ipc/schedules'
import { storiesAsk, storiesMake } from '../../../shared/ipc/stories'
import { terminalInput } from '../../../shared/ipc/terminal'
import { terminalAiFixRun } from '../../../shared/ipc/terminal-ai-fix'
import { terminalAiRequest } from '../../../shared/ipc/terminal-ai-request'
import { outcomeOf } from '../../assistant/calls/outcomes'

/** Where the uses go. `once`: 'day' — at most one a day; any other text — one a day for each text. */
export interface UseCounter {
  use(feature: FeatureId, once?: string): void
}

interface Rule {
  feature: FeatureId
  once?: 'day' | ((input: unknown) => string)
  /** The window called by itself, not for the person. */
  itself?: (input: unknown) => boolean
  /** Whether the answer says that nothing was done; without it the table of outcomes says so. */
  refused?: (output: unknown) => boolean
}

interface RuleOf<C extends InvokeChannel> {
  once?: 'day' | ((input: z.output<C['input']>) => string)
  itself?: (input: z.output<C['input']>) => boolean
  refused?: (output: z.output<C['output']>) => boolean
}

const counts = <C extends InvokeChannel>(channel: C, feature: FeatureId, rule: RuleOf<C> = {}): [string, Rule] => [channel.name, { feature, ...rule } as Rule]

const TABLE: ReadonlyMap<string, Rule> = new Map([
  counts(agentSend, 'session'),
  counts(autopilotStart, 'autopilot'),
  counts(autopilotStartNow, 'autopilot'),
  counts(schedulesCreate, 'schedules'),
  counts(schedulesAccept, 'schedules'),
  counts(schedulesRunNow, 'schedules'),
  counts(assistantSend, 'assistant'),
  counts(terminalInput, 'terminal', { once: 'day', itself: ({ reply }) => reply === true }),
  counts(terminalAiRequest, 'terminal-ai'),
  counts(terminalAiFixRun, 'terminal-ai'),
  // The first of a page another screen draws, the second of one the window draws itself.
  counts(browserNavigate, 'browser', { once: 'day' }),
  counts(browserAddressed, 'browser', { once: 'day' }),
  counts(prReviewStart, 'pr-review', {
    once: ({ projectId, repo, number }) => JSON.stringify([projectId, repo, number]),
    // ReviewMode.tsx: the review goes over to a commit that was pushed meanwhile.
    itself: ({ restart, files }) => restart === true && files.length === 0,
  }),
  counts(prReviewSubmit, 'pr-review'),
  // A Send of several replies is done when one of them went.
  counts(prInboxSend, 'pr-inbox', { refused: ({ results }) => !results.some(({ outcome }) => outcome === 'sent' || outcome === 'already-sent') }),
  counts(storiesMake, 'stories'),
  counts(storiesAsk, 'stories', { itself: ({ follow }) => follow === true }),
  counts(epicSave, 'epic-edit'),
  counts(actionsOwnerCheck, 'acceptance'),
  counts(jiraStartWork, 'jira'),
  counts(habitsAdd, 'habits'),
  counts(habitsUpdate, 'habits'),
])

/** How the address of a call from a Linked machine begins (linkFrameUrl, src/main/link/ipc-adapter.ts, which imports the IPC itself). */
const LINKED = 'worfy-link://'

let counter: UseCounter | null = null

/** Where the uses go from now on; null — nowhere. */
export function countUsesInto(next: UseCounter | null): void {
  counter = next
}

/** Counts a call of `channel` that was answered with `output`, when a person began it. Never throws and reads no disk. */
export function countUse(channel: InvokeChannel, input: unknown, output: unknown, senderUrl: string): void {
  if (counter === null) return
  try {
    const rule = TABLE.get(channel.name)
    if (rule === undefined || rule.itself?.(input) === true) return
    if (rule.refused !== undefined ? rule.refused(output) : ['refused', 'asks'].includes(outcomeOf(channel.name, output, input).kind)) return
    counter.use(rule.feature, typeof rule.once === 'function' ? rule.once(input) : rule.once)
    if (senderUrl.startsWith(LINKED)) counter.use('machines', 'day')
  } catch {
    // The call has its answer: that one use of it is missing is nothing to anybody.
  }
}
