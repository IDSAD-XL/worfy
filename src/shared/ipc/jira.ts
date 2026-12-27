// The IPC contract of the Jira view (worfy-jira ticket 01; src/main/ipc/jira.ts, src/renderer/jira/JiraView.tsx).
//
// Every channel is `local` until ticket 14: in a window on a Linked machine a `local` channel goes to that window's own
// Machine, not to the Project's, so the view there calls none of them. Every answer is the whole screen: the state, the
// group In work and the Jira epic on the right, when the call names one. No description and no comment is in it.
import { z } from 'zod'
import { jiraStateSchema } from '../jira/state'
import { jiraEpicSchema, jiraIdSchema, jiraRowSchema } from '../jira/types'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)
const one = z.object({ projectId, id: jiraIdSchema })

const screen = z.object({
  state: jiraStateSchema,
  /** The Jira links of the Project, the last started first: from the disk, without a call to Jira. */
  inWork: z.array(jiraRowSchema),
  /** Links a newer worfy wrote: this one shows and changes none of them. */
  newer: z.number().int().nonnegative(),
  epic: jiraEpicSchema.nullable(),
})
export type JiraScreen = z.output<typeof screen>

/** The list alone; Jira is not called. */
export const jiraList = invokeChannel('jira.list', z.object({ projectId }), screen, 'local')

/** Reads the issue the person named, by its key or address; a Jira link's snapshot is written anew. */
export const jiraOpen = invokeChannel('jira.open', z.object({ projectId, ref: z.string().max(2048) }), screen, 'local')

/** A Jira epic In work as it was last read; Jira is not called. */
export const jiraShow = invokeChannel('jira.show', one, screen, 'local')

/** Makes the Jira link: reads the epic whole and keeps it on this Machine. `url` is its page, which names the site. Writes nothing into Jira. */
export const jiraStartWork = invokeChannel('jira.startWork', one.extend({ url: z.string().max(2048) }), screen, 'local')

/** Deletes everything worfy kept of the Jira epic. */
export const jiraUnlink = invokeChannel('jira.unlink', one, screen, 'local')

/** The Jira links of a Project changed: its other windows read the list again. */
export const jiraChanged = eventChannel('jira.changed', z.object({ projectId }), 'local')

declare module './channels' {
  interface IpcContract {
    'jira.list': typeof jiraList
    'jira.open': typeof jiraOpen
    'jira.show': typeof jiraShow
    'jira.startWork': typeof jiraStartWork
    'jira.unlink': typeof jiraUnlink
    'jira.changed': typeof jiraChanged
  }
}
