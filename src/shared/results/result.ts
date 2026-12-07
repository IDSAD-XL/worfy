// What a Result is (ADR-0120, point 1; CONTEXT.md, "Result"): something the work of a Project made that can be opened —
// a Card, an HTML prototype of a Product Session topic, a screenshot or a clip of a Ticket's Evidence, or a Code story.
// main builds the list of them (src/main/results/), one for the whole app; the window only shows it (Results in the
// Project panel, Library). This file is the contract of one Result; the rules that make the list are in rules.ts.
// Pure: no Node, no DOM.
import { z } from 'zod'

export const RESULT_KINDS = ['card', 'prototype', 'screenshot', 'clip', 'story'] as const
export const resultKindSchema = z.enum(RESULT_KINDS)
export type ResultKind = z.output<typeof resultKindSchema>

/**
 * Where a Result comes from (ADR-0120, point 4): a Card — the Session that changed it last and the Epic or Ticket it is
 * linked to; a prototype — its topic; a screenshot or a clip — its Ticket and that Ticket's PR; a Code story — its PR
 * and Ticket. A field that does not apply, or is not known, is null.
 */
export const resultOriginSchema = z.object({
  /** The Session id recorded as a Card's last editor. */
  session: z.string().min(1).nullable(),
  epic: z.string().min(1).nullable(),
  /** The Ticket's number inside `epic`. */
  ticket: z.number().int().nonnegative().nullable(),
  pr: z.number().int().positive().nullable(),
  /** The Product Session topic of a prototype. */
  topic: z.string().min(1).nullable(),
})
export type ResultOrigin = z.output<typeof resultOriginSchema>

/** Why a Result shows no picture: */
export const NO_IMAGE_REASONS = [
  /** a Code story is never a tile (ADR-0120, point 1); */
  'story',
  /** the list does not know how to take the picture of this Card or prototype (no picture engine was given it): a drawn tile; */
  'not-taken',
  /**
   * the window is a Linked machine's, and the worfy of that Machine is older than worfy-results ticket 13: it sends no
   * pictures to a Linked machine (ADR-0120, point 6, before its Amendment of 2026-12-06). This build never sends it.
   */
  'other-machine',
] as const

/**
 * The picture of a Result, or why it has none. An Evidence file is named by its path below the Tickets root
 * (`<epic>/evidence/…`, as the store `evidence-<project label>` serves it); `darkPath` is the dark theme's shot of the same
 * screen when the Ticket has both (the window shows the one of its theme); `commit` is the main branch commit its
 * Evidence line was read from, null when the Tickets were read from the folder (ADR-0107) — the file of that commit is
 * what Ticket 04 serves. A clip's picture is its first frame: the clip itself.
 */
export const resultImageSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('evidence'),
    path: z.string().min(1),
    darkPath: z.string().min(1).nullable(),
    commit: z.string().regex(/^[0-9a-f]{40,64}$/u).nullable(),
  }),
  /**
   * The picture of a Card (worfy-results ticket 07; ADR-0121): `stamp` is the version of the Card it must show — its
   * files and its data as they are now; `light` and `dark` the files of that version in the Card pictures store
   * (cardPictureName, src/shared/images.ts), null for a theme not taken yet. The window shows the one of its theme, and
   * asks main to take it while it is missing, unless `gaveUp`: two takes of these files failed in a row, so the tile
   * stays drawn until the files change. A prototype's picture (ticket 08) is the same, its `stamp` the version of its file.
   */
  z.object({
    status: z.literal('picture'),
    stamp: z.string().regex(/^[0-9a-f]{16}$/u),
    light: z.string().min(1).nullable(),
    dark: z.string().min(1).nullable(),
    gaveUp: z.boolean(),
  }),
  z.object({ status: z.literal('none'), reason: z.enum(NO_IMAGE_REASONS) }),
])
export type ResultImage = z.output<typeof resultImageSchema>

/**
 * What opens a Result (ADR-0120, point 4): a Card — its details in the Project panel; a prototype — its file in the
 * default program, as `shell.openInEditor` takes it (relative to the Project root, or absolute outside it in Silent
 * mode); a screenshot or a clip — the Evidence file over the window; a Code story — its Story view, by its file under
 * the Tickets root (`stories.read`) or by the key of a story made by the button (`stories.saved`).
 */
export const resultOpenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), cardId: z.string().min(1) }),
  z.object({ kind: z.literal('file'), path: z.string().min(1) }),
  z.object({ kind: z.literal('evidence'), path: z.string().min(1) }),
  z.object({ kind: z.literal('story'), path: z.string().min(1) }),
  z.object({ kind: z.literal('saved-story'), key: z.string().min(1) }),
])
export type ResultOpen = z.output<typeof resultOpenSchema>

export const resultSchema = z.object({
  /** Unique in the list and the same across reads: `<kind>:<what it names>`. */
  id: z.string().min(1),
  kind: resultKindSchema,
  title: z.string().min(1),
  /** When the Result came, by the rule of its kind (ADR-0120, point 3; resultTime of rules.ts), ISO. */
  at: z.iso.datetime(),
  origin: resultOriginSchema,
  image: resultImageSchema,
  open: resultOpenSchema,
})
export type Result = z.output<typeof resultSchema>
