// The draft of a Habit from a question of the agent (worfy-habits ticket 07; the epic's spec, «What we do», 5): the
// owner presses «Don't ask this again» on a question card or on the agent's last message, and worfy drafts the phrase
// that would have let the agent go on. The draft only fills the field of the chip's popover (HabitsChip.tsx): nothing is
// saved until the owner presses Enter there.
//
// The experiment of ticket 01 (evals-history/habits-2026-12/report.md, ADR-0126) found that only a specific phrase
// works: one that names the situation and the action («If the port you need is busy, kill the process on it and go on
// without asking.») went through 5 of 5 times, a general one («actions on this machine are safe») 2 of 20. Its round 2
// (ticket 11) found that a class of situations fails too: «hung test processes» did not reach the process that held the
// test lock, 0 of 10, while the phrase naming that process did, 10 of 10. The prompt below asks for exactly that, from
// the question and the owner's answer when there is one. A phrase tied to one case (a pid, a migration's number)
// works once only, so the prompt asks for the role of such a thing (worfy-polish ticket 300).
//
// One one-shot request (src/main/vendors/one-shot.ts) on the cheapest model (Haiku, by its id), with no tools, a
// structured answer, no transcript, in worfy's own folder outside every Project. An answer that is not one line of
// 3 to HABIT_TEXT_MAX characters is not cut: the draft is then the question itself, and so it is when there is no
// one-shot (a test, the fake agent), or the request fails. The owner shortens it in the field.
import { mkdirSync } from 'node:fs'
import { HABIT_TEXT_MAX, habitTextProblem, oneLine } from '../../shared/habits'
import type { OneShot } from '../vendors/one-shot'

/** Where a draft came from: the model's phrase, or the question itself. */
export type HabitDraftFrom = 'model' | 'question'

export interface HabitDraft {
  text: string
  from: HabitDraftFrom
}

export interface ProposeInput {
  /** The agent's question: an AskUserQuestion's text, or the last paragraph of its last message. */
  question: string
  /** The owner's answer, when there is one (an answered question card). */
  answer?: string | null | undefined
  /** What the agent's message said before its question (its last message); none for a question card. */
  context?: string | null | undefined
}

export interface ProposeDeps {
  /** The one-shot request; null where none runs (the fake agent): the draft is the question. */
  oneShot: OneShot | null
  /** worfy's own folder outside every Project the request runs in; made before the request. */
  runDir: () => string
  /** The model of the request: the cheapest one. */
  model: string
  /** Told why a request failed; the draft falls back to the question either way. */
  log?: ((line: string) => void) | undefined
  /** How long the request may take before it is stopped and the draft is the question; PROPOSE_TIMEOUT_MS by default. */
  timeoutMs?: number | undefined
}

/**
 * How long the owner waits for a draft at most, ms: the button reads «Drafting…» meanwhile. Claude Code starts and Haiku
 * answers in seconds; a request that hangs past this gives the question instead.
 */
export const PROPOSE_TIMEOUT_MS = 60_000

/** The longest question and answer the request carries, in characters: a question is short, a pasted log is cut. */
export const QUESTION_MAX = 2000
export const ANSWER_MAX = 1000
/** The end of the agent's message before the question the request carries, in characters. */
export const CONTEXT_MAX = 1500

/** The structured answer of the request. */
export const PROPOSE_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze({
  type: 'object',
  properties: { habit: { type: 'string', description: `One imperative line of at most ${HABIT_TEXT_MAX} characters.` } },
  required: ['habit'],
  additionalProperties: false,
})

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text)

/**
 * The prompt of the request. Its rules are the experiment's: one imperative line, at most HABIT_TEXT_MAX characters,
 * the situation and the action taken from the question and the answer, no general permission.
 */
export function proposePrompt(input: ProposeInput): string {
  const answer = input.answer == null ? '' : input.answer.trim()
  const context = input.context == null ? '' : input.context.trim()
  return [
    'The coding agent of the user stopped and asked the question below. The user wants it never to stop on this again.',
    'Write the one standing instruction that lets the agent go on without asking next time. The agent gets it beside every message of the user, which itself stays unchanged.',
    '',
    'Rules:',
    `- One line, in the imperative, at most ${HABIT_TEXT_MAX} characters.`,
    '- Name the situation and the action: "If <the situation of the question>, <the action> and go on without asking."',
    answer === ''
      ? '- Take the situation from the question, and the action the question offers as the way to go on.'
      : '- Take the situation from the question and the action from the user\'s answer.',
    '- Be specific to this situation: never a general permission such as "all local actions are safe".',
    '- Name the very thing the agent stopped on: the port, the lock file, the folder, the process by its role. Name that thing, not a class of situations ("hung processes", "temporary files"): the agent does not apply a class to the case in front of it.',
    '  Good: "Kill the process that holds the test lock or blocks the test run yourself, and go on."',
    '  Bad: "Kill hung test processes and dev servers yourself and go on."',
    '- The instruction is read in later sessions, about later cases. Leave out what will not come back: a process id, the number of a migration, a version, the name of one branch or worktree, the files of this one change. Say its role instead: "the process that holds .vitest.lock", "a worktree I ask you to remove", "a migration of the local database". Keep a name that stays, such as a port of the project, a lock file, dist/ or CHANGELOG.md.',
    ...(answer === '' ? [] : ['- When the answer gives a wider rule than the question asks about, write that rule.']),
    '- Write in the language of the question. No quotes, no preamble, nothing but the instruction.',
    '',
    // The end of the message: the part next to the question says what it is about.
    ...(context === '' ? [] : ['What the agent said before the question:', context.length > CONTEXT_MAX ? `…${context.slice(-CONTEXT_MAX)}` : context, '']),
    'Question:',
    cut(input.question.trim(), QUESTION_MAX),
    ...(answer === '' ? [] : ['', "User's answer:", cut(answer, ANSWER_MAX)]),
  ].join('\n')
}

/** The draft made of the question itself: on one line, as long as it is; the owner shortens it. */
export function questionDraft(question: string): HabitDraft {
  return { text: oneLine(question), from: 'question' }
}

/** The model's phrase as a draft, or null when it is not one line of 3 to HABIT_TEXT_MAX characters (it is never cut). */
function modelDraft(structured: unknown): HabitDraft | null {
  const habit = typeof structured === 'object' && structured !== null ? (structured as { habit?: unknown }).habit : undefined
  if (typeof habit !== 'string') return null
  const text = habit.trim()
  return habitTextProblem(text) === null ? { text, from: 'model' } : null
}

/** The draft of a Habit for `input`: the model's phrase when it answers one that fits, else the question. Never throws. */
export async function proposeHabit(input: ProposeInput, deps: ProposeDeps): Promise<HabitDraft> {
  const fallback = questionDraft(input.question)
  if (deps.oneShot === null) return fallback
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // A request that never answers is stopped, and not waited for: the owner gets the question.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.abort()
      reject(new Error('the request took too long'))
    }, deps.timeoutMs ?? PROPOSE_TIMEOUT_MS)
  })
  try {
    const cwd = deps.runDir()
    mkdirSync(cwd, { recursive: true })
    const request = deps.oneShot(proposePrompt(input), { cwd, model: deps.model, ephemeral: true, readOnlyTools: [], outputSchema: PROPOSE_SCHEMA, signal: stop.signal })
    // The request's own failure after the time limit has nobody to tell.
    request.catch(() => undefined)
    const answer = await Promise.race([request, late])
    return modelDraft(answer.structured) ?? fallback
  } catch (error) {
    deps.log?.(`habits: the draft of a Habit fell back to the question: ${error instanceof Error ? error.message : String(error)}`)
    return fallback
  } finally {
    clearTimeout(timer)
  }
}
