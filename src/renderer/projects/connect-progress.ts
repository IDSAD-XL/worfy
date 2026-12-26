// Where "Add project" stands in this window, for a load of the page (worfy-polish ticket 467): a window of a Linked
// machine loads again when the link was away for more than 10 seconds (reloadOnceAnswering, useProjects.ts), and so do
// Reload of the menu and "Reload window" of an error. The dialog (ConnectProject.tsx) tells each step it is at; after
// the load ProjectWindows (shell/sidebar/ProjectsSection.tsx) opens it there again.
//
// It lies in the window's session storage: no other window sees it, and it goes with the window. It is forgotten once
// the dialog is closed or its Project is added. The form has no field for a secret: what is kept is the draft of
// profile.json, rules.md and the gate entries, which Connect writes to the disk as they are.
import { z } from 'zod'
import { connectFolderSchema, connectModeSchema, draftIssueSchema, profileDraftSchema, workflowFinishSchema } from '../../shared/ipc/projects'
import { vendorIdSchema } from '../../shared/vendors/vendor'

const connectStepSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mode') }),
  z.object({ kind: z.literal('drafting'), draftId: z.string(), activity: z.string(), stopping: z.boolean() }),
  z.object({ kind: z.literal('harness'), reason: z.string() }),
  /** `lost`: the connection went while this draft was written; it may go on there. */
  z.object({ kind: z.literal('failed'), reason: z.string(), issues: z.array(draftIssueSchema), lost: z.string().optional() }),
  z.object({ kind: z.literal('form') }),
])
/** A step of the dialog. */
export type ConnectStep = z.output<typeof connectStepSchema>

const connectProgressSchema = z.object({
  step: connectStepSchema,
  mode: connectModeSchema,
  workflowFolder: z.string().nullable(),
  /** The draft with the person's edits, and as it was before them. */
  draft: profileDraftSchema.nullable(),
  drafted: profileDraftSchema.nullable(),
  /**
   * The GitHub account the person picked: null — "No account", left out — none, the step chooses. The draft does not say
   * it: a read of the accounts that got no answer leaves no account there.
   */
  picked: z.string().nullable().optional(),
  /** The finish the person chose, and the account of the draft it was chosen for; null — the account's own finish. */
  ownFinish: z.object({ account: z.string().nullable(), finish: workflowFinishSchema }).nullable(),
  /** The write under way, or the one whose end the connection lost. */
  writeId: z.string().nullable(),
  /**
   * The form that write was given; the draft may have been edited since the connection lost its end. `shown`: the same
   * with the account the account step has chosen by itself since, which is no edit of the person.
   */
  sent: z.object({ given: profileDraftSchema, shown: profileDraftSchema }).nullable().optional(),
})
/** What the dialog needs to go on after the window loaded again. */
export type ConnectProgress = z.output<typeof connectProgressSchema>

const addProjectSchema = z.object({
  /** The Machine of the window (windowMachine); null — this Machine. */
  window: z.string().nullable(),
  /** The Machine of the folder, as ConnectProject takes it. */
  machine: z.string().nullable(),
  machineName: z.string(),
  folder: connectFolderSchema,
  harnessHome: z.string(),
  vendorAccounts: z.partialRecord(vendorIdSchema, z.string()).optional(),
  progress: connectProgressSchema,
})
export type KeptAddProject = z.output<typeof addProjectSchema>

const KEY = 'worfy.addProject'

/** Keeps `dialog` for the next load of this window; without session storage the dialog goes with the page, as it did. */
export function keepAddProject(dialog: KeptAddProject): void {
  try {
    globalThis.sessionStorage.setItem(KEY, JSON.stringify(dialog))
  } catch (error) {
    console.error('"Add project" is not kept for a load of the window', error)
  }
}

/** The dialog is closed, its Project is added, or it failed to render: the next load opens none. */
export function forgetAddProject(): void {
  try {
    globalThis.sessionStorage.removeItem(KEY)
  } catch {
    // No session storage: nothing is kept.
  }
}

/** The dialog kept in this window while it showed Machine `window`; null when none is. */
export function keptAddProject(window: string | null): KeptAddProject | null {
  try {
    const kept = addProjectSchema.safeParse(JSON.parse(globalThis.sessionStorage.getItem(KEY) ?? 'null'))
    return kept.success && kept.data.window === window ? kept.data : null
  } catch {
    return null
  }
}
