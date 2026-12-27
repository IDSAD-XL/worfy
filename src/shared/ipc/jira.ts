// The IPC contract of the Jira view (worfy-jira ticket 01; src/main/ipc/jira.ts, src/renderer/jira/JiraView.tsx).
//
// Every channel is `local` until ticket 14: in a window on a Linked machine a `local` channel goes to that window's own
// Machine, not to the Project's, so the view there calls none of them. The answer of the first five is the whole screen:
// the state, the group In work and the Jira epic on the right, when the call names one. No description and no comment is
// in it.
import { z } from 'zod'
import { openEpicsNextSchema, openEpicsSchema } from '../jira/open-epics'
import { jiraStateSchema } from '../jira/state'
import { triageViewSchema } from '../jira/triage'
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

// ── Open epics (worfy-jira ticket 17; src/main/jira/open-epics.ts). ──

/** A part of the open epics of the site, read from Jira: the start of the list, or what follows `after`, the `next` of the part before. */
export const jiraOpenEpics = invokeChannel('jira.openEpics', z.object({ projectId, after: openEpicsNextSchema.nullable() }), openEpicsSchema, 'local')

// ── Triage (worfy-jira ticket 15; src/main/jira/triage.ts). Each answer is what its part of the view shows. ──

/** What is known of the Triage of an epic, and how its text goes to the model; no model is asked. */
export const jiraTriage = invokeChannel('jira.triage', one, triageViewSchema, 'local')

/** Why worfy cannot ask Claude Code for a Triage now, in words; null when it can. May start a process of Claude Code to ask who is signed in. */
export const jiraTriageOff = invokeChannel('jira.triageOff', z.void(), z.object({ reason: z.string().nullable() }), 'local')

/** Begins the Triage of an epic In work that has none; the answer does not wait for its end. Start work does it too. */
export const jiraTriageStart = invokeChannel('jira.triageStart', one, triageViewSchema, 'local')

/** «Continue without it»: the Triage goes on without the texts that read like an instruction to an agent. */
export const jiraTriageContinue = invokeChannel('jira.triageContinue', one, triageViewSchema, 'local')

/** Stops the Triage; the epic stays In work. */
export const jiraTriageStop = invokeChannel('jira.triageStop', one, triageViewSchema, 'local')

/** The person's decision «Not now» with their reason, which may be empty; null takes it back. */
export const jiraNotNow = invokeChannel('jira.notNow', one.extend({ reason: z.string().max(1000).nullable() }), triageViewSchema, 'local')

/** What jira.triage answers of this epic changed. */
export const jiraTriageChanged = eventChannel('jira.triageChanged', one, 'local')

/** The Jira links of a Project changed: its other windows read the list again. */
export const jiraChanged = eventChannel('jira.changed', z.object({ projectId }), 'local')

declare module './channels' {
  interface IpcContract {
    'jira.list': typeof jiraList
    'jira.open': typeof jiraOpen
    'jira.show': typeof jiraShow
    'jira.startWork': typeof jiraStartWork
    'jira.unlink': typeof jiraUnlink
    'jira.openEpics': typeof jiraOpenEpics
    'jira.changed': typeof jiraChanged
    'jira.triage': typeof jiraTriage
    'jira.triageOff': typeof jiraTriageOff
    'jira.triageStart': typeof jiraTriageStart
    'jira.triageContinue': typeof jiraTriageContinue
    'jira.triageStop': typeof jiraTriageStop
    'jira.notNow': typeof jiraNotNow
    'jira.triageChanged': typeof jiraTriageChanged
  }
}
