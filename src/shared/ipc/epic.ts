// The `epic` domain (worfy-epic-overview ticket 04): what the Epic overview reads — the model of the overview
// (src/shared/workflow/epic-overview.ts), the text of the spec and the Epic's materials (src/shared/workflow/
// epic-materials.ts) — and a watch of them while the overview is open. Read-only (ADR-0002, ADR-0005): nothing is
// written to the repository or to the Workflow folder. Handled in src/main/ipc/epic.ts.
//
// The source is the workflow reader's: one commit of the main branch in Full mode (ADR-0107), the Workflow folder on
// disk in Silent mode. The full text of one Ticket is `tickets.read`, which reads from the same source. No model call
// and no GitHub call: the PR numbers come from the `PR:` lines.
//
// `project` and `read`, as `tickets.read`: a window on a Linked machine reads on the Machine of the Project.
import { z } from 'zod'
import { epicStatusTicketSchema, ticketPrSchema, ticketStateSchema } from '../workflow/types'
import { eventChannel, invokeChannel } from './channels'
import { epicFileSchema } from './epic-edit'
import { EPIC_NAME } from './tickets'

const epicName = z.string().min(1).max(255).regex(EPIC_NAME)
const project = { projectId: z.string().min(1) }

const sourceSchema = z.discriminatedUnion('mode', [z.object({ mode: z.literal('full'), sha: z.string().nullable() }), z.object({ mode: z.literal('silent') })])

/** The model of src/shared/workflow/epic-overview.ts, as the window gets it. */
export const epicOverviewSchema = z.object({
  header: z.object({
    name: z.string(),
    title: z.string().nullable(),
    stage: z.enum(['/to-spec', '/wayfinder', '/to-tickets', '/implement', 'closed']).nullable(),
    progress: z.object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
    progressText: z.string(),
    acceptedAt: z.string().nullable(),
    acceptedLine: z.string().nullable(),
    source: sourceSchema,
    sourceLine: z.string(),
  }),
  spec: z
    .object({
      sections: z.array(z.object({ title: z.string(), line: z.number().int().positive() })),
      fields: z.array(z.object({ key: z.string(), value: z.string(), line: z.number().int().positive() })),
    })
    .nullable(),
  waves: z.object({
    from: z.enum(['plan', 'blocked-by']),
    list: z.array(z.object({ wave: z.number().int().nullable(), tickets: z.array(z.number().int()), done: z.number().int(), total: z.number().int() })),
  }),
  tickets: z.array(
    z.object({
      num: epicStatusTicketSchema.shape.num,
      slug: z.string(),
      title: z.string(),
      state: ticketStateSchema,
      wave: z.number().int().nullable(),
      branch: z.string(),
      branchFromLine: z.boolean(),
      repos: z.array(z.string()),
      prs: z.array(ticketPrSchema),
      result: z.object({ text: z.string(), at: z.string().nullable(), atFrom: z.enum(['commit', 'mtime']) }).nullable(),
    }),
  ),
  overview: z.object({ next: z.number().int().nullable(), latestResults: z.array(z.number().int()) }),
  missing: z.array(z.enum(['spec', 'waves-table', 'tickets'])),
})

/** One material of the Epic (src/shared/workflow/epic-materials.ts) after the reader looked for it. */
export const epicMaterialSchema = z.object({
  kind: z.enum(['draft', 'critic', 'adr', 'note', 'prototype', 'image', 'pdf', 'epic-file']),
  /** Where it lies, absolute; `epic.material` reads it by this path. Null for an `ADR-NNNN` with no file or a `file:` address. */
  path: z.string().nullable(),
  /** The path to show: relative to the Workflow folder (the Project root in Full mode), `/` between the parts; else the first ref. */
  shown: z.string(),
  /** What names it: link targets as written, `ADR-NNNN`, or its name in the Epic folder. */
  refs: z.array(z.string()),
  /** The files that name it, relative to the Epic folder: `spec.md`, `issues/02-x.md`. */
  from: z.array(z.string()),
  /** False: "not found" — outside the read boundary, a link that leads out, or no such file. Nothing was read then. */
  found: z.boolean(),
})
export type EpicMaterial = z.output<typeof epicMaterialSchema>

export const epicReadSchema = z.object({
  overview: epicOverviewSchema,
  /**
   * The text of spec.md; null when the Epic has none (the overview names the part as missing). In Full mode an unsaved
   * edit of it (ticket 10) is shown in place of main's text, and so are those of the Ticket files in the overview.
   */
  spec: z.string().nullable(),
  /** What the editor needs of spec.md (src/shared/ipc/epic-edit.ts): its version, the unsaved edit, Undo; null with no spec. */
  specFile: epicFileSchema.omit({ text: true }).nullable(),
  materials: z.array(epicMaterialSchema),
  /** The unsaved edits of the Project in Full mode, "not in main yet"; `conflict` — main changed the file after the edit's version. */
  edits: z.array(z.object({ path: z.string(), shown: z.string(), conflict: z.boolean() })),
})
export type EpicRead = z.output<typeof epicReadSchema>

/** The overview of one Epic, the text of its spec and its materials. A spec over 1 MB is refused, as `tickets.read` refuses a Ticket. */
export const epicRead = invokeChannel('epic.read', z.object({ ...project, epic: epicName }), epicReadSchema, 'project', 'read')

/**
 * The text of one material, from the same source: a file inside the Tickets root or the Workflow folder (the Project
 * root in Full mode), symlinks resolved; anything else is refused. Text files only, at most 1 MB. With what the editor
 * needs (ticket 10): the version to edit on, why it cannot be edited, the unsaved edit shown over main, Undo.
 */
export const epicMaterial = invokeChannel(
  'epic.material',
  z.object({ ...project, epic: epicName, path: z.string().min(1).max(4096) }),
  epicFileSchema,
  'project',
  'read',
)

/** Sends `epic.changed` to the calling window while the overview of the Epic is open, until `epic.unwatch` or the window goes. */
export const epicWatch = invokeChannel('epic.watch', z.object({ ...project, epic: epicName }), z.object({ watching: z.boolean() }), 'project', 'read')

/** Ends the watch `epic.watch` began; `closed` is false when there was none. */
export const epicUnwatch = invokeChannel('epic.unwatch', z.object({ ...project, epic: epicName }), z.object({ closed: z.boolean() }), 'project', 'read')

/** A file of the open overview changed (the Epic folder, a material) or, in Full mode, the main branch moved: read again. */
export const epicChanged = eventChannel('epic.changed', z.object({ ...project, epic: z.string() }), 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'epic.read': typeof epicRead
    'epic.material': typeof epicMaterial
    'epic.watch': typeof epicWatch
    'epic.unwatch': typeof epicUnwatch
    'epic.changed': typeof epicChanged
  }
}
