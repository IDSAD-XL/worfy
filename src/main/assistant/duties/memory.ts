// The memory file of the Assistant (worfy-assistant tickets 07 and 10; ADR-0114, point 2): `<WORFY_DATA_DIR>/assistant/memory.json`,
// in worfy's own data folder (ADR-0005), outside every repository. It keeps the duties as the user set them (modes,
// scope, threshold, on or off), their counters and pause, the rules drawn from dislikes, and the items the counters
// already took (ticket 07); and the open proposals, the Assistant's commitments and the user's answers (ticket 10).
// Only main writes it, through src/main/storage/json-file.ts. Each new Session of the Assistant gets it in its first
// message (src/main/assistant/session/memory.ts) and writes its commitments and the user's answers through `worfy-app`.
//
// Two writers, one file: the duties (Duties, through memoryFileStore) and the Assistant's part (proposals, commitments,
// answers, through sessionMemoryStore). Each write reads the file and keeps the other writer's part as the file has it,
// so the duties' copy in memory never puts back an old list of proposals, and the reverse. main is one thread and both
// read and write the file synchronously, so no write falls between another's read and write.
import { join } from 'node:path'
import { z } from 'zod'
import { dutyActionModeAllowed, dutyActionModeSchema, dutyCountersSchema, memoryRuleSchema, DUTY_ACTIONS, type DutyAction, type DutyActionMode } from '../../../shared/assistant/duties'
import { commitmentSchema, userAnswerSchema } from '../../../shared/assistant/memory'
import { assistantProposalSchema } from '../../../shared/assistant/proposals'
import { readJsonFile, writeJsonFile } from '../../storage/json-file'

/**
 * The modes the user chose, by action. A mode its action may not have (DUTY_ACTION_ALLOWED_MODES: `self` or
 * `pre-approved` of `pr-follow`, written by hand or chosen in an older build) reads as not chosen — the duty's default
 * holds — with a line in the log; the rest of the file reads as written, and the next write of the duties leaves that
 * mode out (tickets 24 and 26).
 */
const dutyModesSchema = z.partialRecord(z.enum(DUTY_ACTIONS), dutyActionModeSchema).transform((modes) => {
  const kept: Partial<Record<DutyAction, DutyActionMode>> = {}
  for (const [action, mode] of Object.entries(modes) as [DutyAction, DutyActionMode][]) {
    if (dutyActionModeAllowed(action, mode)) kept[action] = mode
    else console.warn(`[assistant] the memory file holds ${action}: ${mode}, a mode ${action} may not have; the duty's default holds`)
  }
  return kept
})

export const dutyStateSchema = z.object({
  /** The modes the user chose, by action; an action not chosen keeps the duty's default. */
  modes: dutyModesSchema.optional(),
  /** The Projects the duty covers; absent — all. */
  projects: z.array(z.string()).optional(),
  thresholdMinutes: z.number().int().min(1).max(7 * 24 * 60).optional(),
  enabled: z.boolean().optional(),
  counters: dutyCountersSchema,
  /** Ignored proposals and dislikes in a row; a like or a reaction ends the run. */
  streak: z.number().int().nonnegative(),
  /**
   * The number of the current run: one more each time the run ends (worfy-assistant ticket 14), so taking back a
   * dislike steps back only the run it was in. Absent in a file written before it, which reads as 0.
   */
  run: z.number().int().nonnegative().optional(),
  paused: z.object({ at: z.number(), by: z.enum(['ignored', 'disliked']) }).optional(),
})
export type DutyState = z.infer<typeof dutyStateSchema>

/** What the counters took of one item: when it was first shown, and what became of it. */
export const countedItemSchema = z.object({
  duty: z.string(),
  shownAt: z.number(),
  outcome: z.enum(['accepted', 'declined', 'ignored']).optional(),
})

/** The Duty of an older build that wrote the morning text of Summary, and its one action (worfy-polish ticket 370). */
const RETIRED_DUTY = 'morning-summary'

const recordOf = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

/** `holder` with its `duties` without the retired one; the key goes when nothing is left in it. */
function withoutRetired(holder: Record<string, unknown>): Record<string, unknown> {
  const duties = recordOf(holder.duties)
  if (duties === null || !Object.hasOwn(duties, RETIRED_DUTY)) return holder
  const kept = Object.entries(duties).filter(([id]) => id !== RETIRED_DUTY)
  if (kept.length > 0) return { ...holder, duties: Object.fromEntries(kept) }
  return Object.fromEntries(Object.entries(holder).filter(([key]) => key !== 'duties'))
}

/**
 * The file of an older build without the Duty «Morning summary»: its state, and what a proposal would change or put
 * back of it. A proposal that changes nothing else goes whole, for its Apply has nothing to do. Its action is not in
 * DUTY_ACTIONS any more, so without this the whole file would not parse and would be set aside.
 */
function withoutRetiredDuty(raw: unknown): unknown {
  const memory = recordOf(raw)
  if (memory === null) return raw
  const cleaned: Record<string, unknown> = { ...memory, ...(recordOf(memory.duties) === null ? {} : { duties: withoutRetired(memory).duties ?? {} }) }
  if (!Array.isArray(memory.proposals)) return cleaned
  cleaned.proposals = memory.proposals.flatMap((each: unknown) => {
    const proposal = recordOf(each)
    const change = recordOf(proposal?.change)
    if (proposal === null || change === null) return [each]
    const next = withoutRetired(change)
    if (Object.keys(next).length === 0) return []
    const applied = recordOf(proposal.applied)
    const before = recordOf(applied?.before)
    return [{ ...proposal, change: next, ...(before === null ? {} : { applied: { ...applied, before: withoutRetired(before) } }) }]
  })
  return cleaned
}

const memoryShape = z.object({
  /** How many ignored proposals or dislikes in a row pause a duty; DEFAULT_PAUSE_AFTER when absent. */
  pauseAfter: z.number().int().min(1).max(100).optional(),
  duties: z.record(z.string(), dutyStateSchema),
  rules: z.array(memoryRuleSchema),
  items: z.record(z.string(), countedItemSchema),
  /** The Assistant's open proposals (ticket 09's ProposalBook keeps them here); absent: none. */
  proposals: z.array(assistantProposalSchema).optional(),
  /** What the Assistant said it would do (ticket 10); absent: none. */
  commitments: z.array(commitmentSchema).optional(),
  /** The user's answers to the Assistant (ticket 10); absent: none. */
  answers: z.array(userAnswerSchema).optional(),
})
export const assistantMemorySchema = z.preprocess(withoutRetiredDuty, memoryShape)
export type AssistantMemory = z.infer<typeof memoryShape>

/** The part of the memory file the Assistant's Session and its proposals write; the duties write the rest. */
export type SessionMemoryPart = Pick<AssistantMemory, 'proposals' | 'commitments' | 'answers'>

const SESSION_KEYS = ['proposals', 'commitments', 'answers'] as const

const sessionPartOf = (memory: AssistantMemory | undefined): SessionMemoryPart =>
  Object.fromEntries(SESSION_KEYS.flatMap((key) => (memory?.[key] === undefined ? [] : [[key, memory[key]]]))) as SessionMemoryPart

const withoutSessionPart = (memory: AssistantMemory): AssistantMemory => {
  const rest = { ...memory }
  for (const key of SESSION_KEYS) delete rest[key]
  return rest
}

const EMPTY_MEMORY: AssistantMemory = { duties: {}, rules: [], items: {} }

export interface MemoryStore {
  read(): AssistantMemory | undefined
  write(memory: AssistantMemory): void
}

/** The memory file under worfy's data root. */
export function assistantMemoryPath(root: string): string {
  return join(root, 'assistant', 'memory.json')
}

/**
 * The duties' store over `file`; an unreadable file is set aside by readJsonFile and reads as no memory. A write keeps
 * the Assistant's part (proposals, commitments, answers) as the file has it, whatever `memory` holds of it.
 */
export function memoryFileStore(file: string): MemoryStore {
  return {
    read: () => readJsonFile(file, assistantMemorySchema),
    write: (memory) => writeJsonFile(file, assistantMemorySchema, { ...withoutSessionPart(memory), ...sessionPartOf(readJsonFile(file, assistantMemorySchema)) }),
  }
}

/** The store of the Assistant's part of the memory file. */
export interface SessionMemoryStore {
  read(): SessionMemoryPart
  /** Writes `part` whole: a key it leaves out is dropped from the file. Throws when the file cannot be written. */
  write(part: SessionMemoryPart): void
}

/** The Assistant's part over `file`: a write keeps the duties' part as the file has it. */
export function sessionMemoryStore(file: string): SessionMemoryStore {
  return {
    read: () => sessionPartOf(readJsonFile(file, assistantMemorySchema)),
    write: (part) => writeJsonFile(file, assistantMemorySchema, { ...withoutSessionPart(readJsonFile(file, assistantMemorySchema) ?? EMPTY_MEMORY), ...sessionPartOf({ ...EMPTY_MEMORY, ...part }) }),
  }
}
