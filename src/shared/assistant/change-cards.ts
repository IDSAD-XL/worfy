// The cards of the changes the chat of the Assistant proposes (worfy-polish ticket 557, point 6; the owner's decision of
// 2026-12-28): a function of worfy that changes something is not run when the Assistant asks for it (worfy_call,
// src/main/mcp/calls-server.ts). main puts it on a card in the chat, and only the person's Accept runs it, through the same
// handler as the buttons of the window.
//
// What a card shows is main's own reading of the input that will run and of the state now (src/main/assistant/calls/
// present.ts), never the Assistant's words. The window gets no input and no name of a handler to call: it names a card, and
// `seen` — the reading it showed — so an Accept of something else than the person saw runs nothing.
import { z } from 'zod'
import { scheduleFieldsSchema } from '../schedules/schedule'
import { openTargetSchema } from './window'

/** One field of a change: as it is, null when nothing is there or worfy cannot read it, and as it will be. */
export const cardRowSchema = z.object({ label: z.string(), before: z.string().nullable(), after: z.string() })
export type CardRow = z.output<typeof cardRowSchema>

/** Where a card leads after Accept: a place of the window. */
export const cardLinkSchema = z.discriminatedUnion('kind', [...openTargetSchema.options, z.object({ kind: z.literal('schedules') }), z.object({ kind: z.literal('settings'), section: z.string().nullable() })])
export type CardLink = z.output<typeof cardLinkSchema>

/** What main read of a change: the words of the card. */
export const readingSchema = z.object({
  /** What will happen, in plain words. */
  title: z.string(),
  /** One line of what the function does, for a card worfy has no words of its own for. */
  about: z.string().nullable(),
  rows: z.array(cardRowSchema),
  /** What goes, starts or moves, by name. */
  list: z.array(z.string()),
  /** Whether it can be taken back, and what stays. */
  note: z.string().nullable(),
  link: cardLinkSchema.nullable(),
  /** The fields of a new Schedule: the window shows the editor's own card for them. */
  schedule: scheduleFieldsSchema.nullable(),
})
export type Reading = z.output<typeof readingSchema>

export const CHANGE_STATES = ['waiting', 'running', 'done', 'failed'] as const

export const cardChangeViewSchema = readingSchema.extend({
  id: z.string(),
  /** The Linked machine it runs on; null — this Machine. */
  machine: z.string().nullable(),
  state: z.enum(CHANGE_STATES),
  /** Why the handler refused it. */
  error: z.string().nullable(),
  /** What its answer adds to «Done»: what stayed as it was, how to take it back elsewhere. */
  result: z.string().nullable(),
  undo: z.enum(['none', 'offered', 'done']),
})
export type CardChangeView = z.output<typeof cardChangeViewSchema>

/**
 * - `waiting` — nothing ran, or a part failed and waits for Try again;
 * - `running` — the person pressed Accept;
 * - `done` — every change ran;
 * - `dismissed` — the person refused it, or asked in words for something else.
 */
export const CARD_STATES = ['waiting', 'running', 'done', 'dismissed'] as const

export const changeCardViewSchema = z.object({
  id: z.string(),
  at: z.number(),
  state: z.enum(CARD_STATES),
  /** What the person should know before Accept: the state changed since the card was made. */
  notice: z.string().nullable(),
  /** Names what the card shows now: Accept sends it back. */
  seen: z.string(),
  changes: z.array(cardChangeViewSchema).min(1),
})
export type ChangeCardView = z.output<typeof changeCardViewSchema>

/** The most changes one card takes, and the cards the chat keeps. */
export const CARD_CHANGES_MAX = 20
export const CARDS_KEPT = 40
/** The longest text a person writes about what to change on a card. */
export const CORRECTION_MAX = 4_000
