// The IPC contract of the Jira view (worfy-jira ticket 01; src/main/ipc/jira.ts, src/renderer/jira/JiraView.tsx).
//
// Every channel is `local` until ticket 14: in a window on a Linked machine a `local` channel goes to that window's own
// Machine, not to the Project's, so the view there calls none of them. The answer of the calls about an epic is the whole
// screen: the state, the group In work and the Jira epic on the right, when the call names one. No description, comment or
// page is in it.
import { z } from 'zod'
import { jiraReadingSchema, MAX_SCOPED_STORIES } from '../jira/context'
import { openEpicsListSchema, openEpicsNextSchema, openEpicsSchema } from '../jira/open-epics'
import { planChangeSchema, seenSchema } from '../jira/plan-state'
import { jiraPlaceSchema, jiraStateSchema } from '../jira/state'
import { triageViewSchema } from '../jira/triage'
import { jiraEpicSchema, jiraIdSchema, jiraRowSchema } from '../jira/types'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)
const one = z.object({ projectId, id: jiraIdSchema })
/** The stories the person chose, of an epic with more than worfy takes at once. */
const picked = z.array(jiraIdSchema).min(1).max(MAX_SCOPED_STORIES)

const screen = z.object({
  state: jiraStateSchema,
  /** The Jira links of the Project, the last started first: from the disk, without a call to Jira. `startedAt` tells an epic begun anew after Unlink from the one of before; absent when worfy lost it with a damaged link.json. */
  inWork: z.array(jiraRowSchema.extend({ startedAt: z.iso.datetime().optional() })),
  /** Links a newer worfy wrote: this one shows and changes none of them. */
  newer: z.number().int().nonnegative(),
  epic: jiraEpicSchema.nullable(),
  /** The Jira site of the Project, by its host, and the Integration it is read through; absent while none is chosen, or that Integration is off. */
  site: z.object({ integrationId: z.string(), id: z.string(), name: z.string() }).optional(),
  /** Which Jira answers now, also before its site is known; absent while there is none, or the person has to choose. */
  place: jiraPlaceSchema.optional(),
})
export type JiraScreen = z.output<typeof screen>

/** The list alone; Jira is not called. */
export const jiraList = invokeChannel('jira.list', z.object({ projectId }), screen, 'local')

/** The Jira sites each Integration of the Project reaches now, asked of its service (worfy-polish ticket 564); `reason`: why one could not say. */
const place = z.object({ integrationId: z.string(), label: z.string(), sites: z.array(z.object({ id: z.string(), name: z.string() })), reason: z.string().nullable() })
export type JiraSitePlace = z.output<typeof place>
export const jiraSites = invokeChannel('jira.sites', z.object({ projectId }), z.object({ places: z.array(place) }), 'local')

/** The person's choice of the site of the Project. A failure says why it was not taken: while an epic is In work, only its own site is. */
export const jiraChooseSite = invokeChannel('jira.chooseSite', z.object({ projectId, integrationId: z.string().min(1), siteId: z.string().min(1) }), screen, 'local')

/** Reads the issue the person named, by its key or address; a Jira link's snapshot is written anew. */
export const jiraOpen = invokeChannel('jira.open', z.object({ projectId, ref: z.string().max(2048) }), screen, 'local')

/** A Jira epic In work, or the one opened last, as it was last read; Jira is not called. */
export const jiraShow = invokeChannel('jira.show', one, screen, 'local')

/** Makes the Jira link: reads the epic whole and keeps it on this Machine. `url` is its page, which names the site. Writes nothing into Jira. */
export const jiraStartWork = invokeChannel('jira.startWork', one.extend({ url: z.string().max(2048) }), screen, 'local')

/** Deletes everything worfy kept of the Jira epic. */
export const jiraUnlink = invokeChannel('jira.unlink', one, screen, 'local')

// ── Open epics (worfy-jira tickets 17 and 21; src/main/jira/open-epics.ts). ──

/** A part of a list of the open epics of the site, read from Jira: its start, or what follows `after`, the `next` of the part before. */
export const jiraOpenEpics = invokeChannel('jira.openEpics', z.object({ projectId, list: openEpicsListSchema, after: openEpicsNextSchema.nullable() }), openEpicsSchema, 'local')

// ── Triage and Research (worfy-jira tickets 15 and 05; src/main/jira/triage.ts). Each answer is what their part of the view shows. ──

/** What is known of the Triage and the Research of an epic, and how its text goes to the model; no model is asked. */
export const jiraTriage = invokeChannel('jira.triage', one, triageViewSchema, 'local')

/** Why worfy cannot ask Claude Code for a Triage or a Research now, in words; null when it can. May start a process of Claude Code to ask who is signed in. */
export const jiraTriageOff = invokeChannel('jira.triageOff', z.void(), z.object({ reason: z.string().nullable() }), 'local')

/** Begins the Triage of an epic In work that has none; the answer does not wait for its end. Start work does it too. */
export const jiraTriageStart = invokeChannel('jira.triageStart', one, triageViewSchema, 'local')

/**
 * Begins the Research of an epic whose Triage a model made (worfy-jira ticket 05; src/main/jira/research.ts); the answer does not wait
 * for its end. An epic has one run at a time: jira.triageContinue and jira.triageStop are of it too. `stories`: the choice of
 * an epic that has grown past the most (ticket 20), kept when the Research begins; without it the one of before holds.
 */
export const jiraResearchStart = invokeChannel('jira.researchStart', one.extend({ stories: picked.optional() }), triageViewSchema, 'local')

/** «Research again» (ticket 09): reads the epic from Jira and makes a Research with the person's answers; the last one stays until then. `stories` as above. */
export const jiraResearchAgain = invokeChannel('jira.researchAgain', one.extend({ stories: picked.optional() }), triageViewSchema, 'local')

/**
 * The person's answers to the questions of Research, or a story in or out of the plan (ticket 09; src/shared/jira/plan-state.ts).
 * No model is asked. `seen`: what the person decided on; once it is another one, nothing is kept, and the answer has what holds now.
 */
export const jiraDecide = invokeChannel('jira.decide', one.extend({ seen: seenSchema, change: planChangeSchema }), z.object({ kept: z.boolean(), view: triageViewSchema }), 'local')

/** «Continue without it»: the run goes on without the texts that read like an instruction to an agent. */
export const jiraTriageContinue = invokeChannel('jira.triageContinue', one, triageViewSchema, 'local')

/** Stops the Triage or the Research; the epic stays In work, with what was found before. */
export const jiraTriageStop = invokeChannel('jira.triageStop', one, triageViewSchema, 'local')

/** The person's decision «Not now» with their reason, which may be empty; null takes it back. */
export const jiraNotNow = invokeChannel('jira.notNow', one.extend({ reason: z.string().max(1000).nullable() }), triageViewSchema, 'local')

// ── What the agents will get (worfy-jira ticket 03; src/main/jira/context.ts, reading.ts) ──

/** Turns a text field of the team on or off, for each epic of the same project of Jira. */
export const jiraField = invokeChannel('jira.field', one.extend({ field: z.string().regex(/^customfield_\d{1,19}$/u), on: z.boolean() }), screen, 'local')

/** The stories of an epic with too many of them that Scoping takes; its Triage begins. */
export const jiraChooseStories = invokeChannel('jira.chooseStories', one.extend({ stories: picked }), triageViewSchema, 'local')

/** The reads of epics that go on in the Project. */
export const jiraReadings = invokeChannel('jira.readings', z.object({ projectId }), z.array(jiraReadingSchema), 'local')

/** «Cancel»: ends the reads of the epic. The call that began one answers without a failure. */
export const jiraCancel = invokeChannel('jira.cancel', one, z.void(), 'local')

/** What jira.readings answers changed. */
export const jiraReadingChanged = eventChannel('jira.readingChanged', z.object({ projectId, readings: z.array(jiraReadingSchema) }), 'local')

/** What jira.triage answers of this epic changed. */
export const jiraTriageChanged = eventChannel('jira.triageChanged', one, 'local')

/** The Jira links of a Project changed, or a choice about an epic: its windows read the list and the epic on the screen again. */
export const jiraChanged = eventChannel('jira.changed', z.object({ projectId }), 'local')

declare module './channels' {
  interface IpcContract {
    'jira.list': typeof jiraList
    'jira.open': typeof jiraOpen
    'jira.show': typeof jiraShow
    'jira.sites': typeof jiraSites
    'jira.chooseSite': typeof jiraChooseSite
    'jira.startWork': typeof jiraStartWork
    'jira.unlink': typeof jiraUnlink
    'jira.openEpics': typeof jiraOpenEpics
    'jira.changed': typeof jiraChanged
    'jira.triage': typeof jiraTriage
    'jira.triageOff': typeof jiraTriageOff
    'jira.triageStart': typeof jiraTriageStart
    'jira.researchStart': typeof jiraResearchStart
    'jira.researchAgain': typeof jiraResearchAgain
    'jira.decide': typeof jiraDecide
    'jira.triageContinue': typeof jiraTriageContinue
    'jira.triageStop': typeof jiraTriageStop
    'jira.notNow': typeof jiraNotNow
    'jira.field': typeof jiraField
    'jira.chooseStories': typeof jiraChooseStories
    'jira.readings': typeof jiraReadings
    'jira.cancel': typeof jiraCancel
    'jira.readingChanged': typeof jiraReadingChanged
    'jira.triageChanged': typeof jiraTriageChanged
  }
}
