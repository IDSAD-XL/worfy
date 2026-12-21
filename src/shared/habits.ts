// Habit (worfy-habits ticket 02; the epic's spec, «Words»): one short phrase of the owner that worfy appends to the end of
// every message of a Session before it goes to the model (ticket 03). A Habit belongs to one Project or to every Project.
// This module holds its shape and the rules of its text; the store is src/main/habits/store.ts, the IPC channels
// src/shared/ipc/habits.ts. Only the owner writes a Habit, through worfy's own window: no agent tool, Card API, MCP
// server or canvas tool has a way to write one (test/contract/habits-store.test.ts pins that).
import { z } from 'zod'

/** Where a Habit applies: the one Project it is saved in, or every Project of the Machine. */
export const HABIT_SCOPES = ['project', 'all'] as const
export type HabitScope = (typeof HABIT_SCOPES)[number]

/** How the owner came to it: typed by hand, saved from a question of the agent (ticket 07), from repeats (ticket 08). */
export const HABIT_SOURCES = ['typed', 'question', 'repeat'] as const
export type HabitSource = (typeof HABIT_SOURCES)[number]

/** Shortest and longest Habit text, in characters after trim. */
export const HABIT_TEXT_MIN = 3
export const HABIT_TEXT_MAX = 120

/** Most enabled Habits one Session gets: the Habits of its Project and those of every Project together. */
export const MAX_ENABLED = 10

/**
 * The most of the agent's message before its question that habits.propose takes, in characters (ticket 11): the schema
 * of the channel refuses more, and the renderer sends only the end of a longer one. main cuts it far shorter still for
 * the request (CONTEXT_MAX of src/main/habits/propose.ts).
 */
export const PROPOSE_CONTEXT_MAX = 100_000

/** A text on one line: every run of white space, line breaks included, is one space. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export const habitSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  enabled: z.boolean(),
  scope: z.enum(HABIT_SCOPES),
  source: z.enum(HABIT_SOURCES),
  /** ISO time of creation: the order Habits are appended in. */
  createdAt: z.string(),
})
export type Habit = z.infer<typeof habitSchema>

// C0 and C1 control characters, DEL, the Unicode line and paragraph separators, and the invisible format characters
// (Cf: bidi overrides, zero-width spaces, the byte order mark, tag characters): a Habit is one line of plain text, and
// what the owner sees of it is what the model reads.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u

/**
 * Why `text` cannot be a Habit, or null when it can. The text is taken after trim: one line, no control characters,
 * HABIT_TEXT_MIN to HABIT_TEXT_MAX characters (code points, so an emoji counts once).
 */
export function habitTextProblem(text: string): string | null {
  // Checked before trim: a line break at either end is refused too, not trimmed away.
  if (CONTROL.test(text)) return 'A Habit is one line of plain text: no line breaks, tabs, other control characters or invisible ones.'
  const trimmed = text.trim()
  const length = Array.from(trimmed).length
  if (length < HABIT_TEXT_MIN) return `A Habit needs at least ${HABIT_TEXT_MIN} characters.`
  if (length > HABIT_TEXT_MAX) return `A Habit is at most ${HABIT_TEXT_MAX} characters; this one has ${length}.`
  return null
}

/** The text a Habit is saved with: trimmed. Throws with the reason when it cannot be a Habit. */
export function habitText(text: string): string {
  const problem = habitTextProblem(text)
  if (problem !== null) throw new Error(problem)
  return text.trim()
}
