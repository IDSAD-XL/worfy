// Handlers of the `jira` domain (src/shared/ipc/jira.ts; worfy-jira tickets 01, 05, 09, 15 and 17): the Jira view, over the Jira
// links of a Project (src/main/jira/link.ts), and Triage and Research (src/main/jira/triage.ts), which ask a model.
//
// Under WORFY_AGENT=fake the requests are played by the fake agent from test/fixtures/agent-scripts/: the Reader's from
// <WORFY_JIRA_READER_SCRIPT or "jira-reader">.jsonl, that of Triage from <WORFY_JIRA_TRIAGE_SCRIPT or "jira-triage">.jsonl
// and that of Research from <WORFY_JIRA_RESEARCH_SCRIPT or "jira-research">.jsonl. What it was asked goes to
// WORFY_AGENT_LOG, as a Code story does (./stories.ts).
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import {
  jiraCancel,
  jiraChanged,
  jiraChooseSite,
  jiraChooseStories,
  jiraDecide,
  jiraField,
  jiraList,
  jiraNotNow,
  jiraOpen,
  jiraOpenEpics,
  jiraReadingChanged,
  jiraReadings,
  jiraResearchAgain,
  jiraResearchStart,
  jiraShow,
  jiraSites,
  jiraStartWork,
  jiraTriage,
  jiraTriageChanged,
  jiraTriageContinue,
  jiraTriageOff,
  jiraTriageStart,
  jiraTriageStop,
  jiraUnlink,
} from '../../shared/ipc/jira'
import { fakeQueryFactory } from '../agent/fake-query'
import { toEveryWindow } from '../broadcast'
import { integrationProxy } from '../integrations/proxy'
import { integrationStore } from '../integrations/store'
import { JiraLinks } from '../jira/link'
import { JiraMasker } from '../jira/masking'
import { JiraTriages } from '../jira/triage'
import { appMaskingStore } from '../masking/store'
import { onProjectIntegrations, projectMaskingSettings, readProjectIntegrations } from '../projects/settings'
import { projectStore } from '../projects/store'
import { dataRoot } from '../storage/paths'
import { assistDir } from '../terminal-ai/options'
import { claudeOneShotOver } from '../vendors/claude/one-shot'
import type { OneShot } from '../vendors/one-shot'
import { vendorDriver } from '../vendors/registry'
import { defineHandler, emit, type HandlerModule } from './index'

/** `off`: why Claude Code takes no request now (JiraTriagesDeps.off). */
export function jiraHandlers(links: JiraLinks, triages: JiraTriages, off: () => Promise<string | null>): HandlerModule {
  return [
    defineHandler(jiraList, ({ projectId }) => links.list(projectId)),
    defineHandler(jiraOpen, ({ projectId, ref }) => links.open(projectId, ref)),
    defineHandler(jiraShow, ({ projectId, id }) => links.show(projectId, id)),
    defineHandler(jiraSites, async ({ projectId }) => ({ places: await links.sites(projectId) })),
    defineHandler(jiraChooseSite, ({ projectId, integrationId, siteId }) => links.chooseSite(projectId, integrationId, siteId)),
    defineHandler(jiraStartWork, async ({ projectId, id, url }) => {
      const screen = await links.startWork(projectId, id, url)
      if (screen.state.kind !== 'failed' && screen.inWork.some((row) => row.id === id)) {
        try {
          triages.start(projectId, id)
        } catch (error) {
          // The epic is In work all the same; jira.triage says to the view what is wrong.
          console.warn('[jira] the Triage did not begin', error instanceof Error ? error.name : 'unknown error')
        }
      }
      return screen
    }),
    defineHandler(jiraUnlink, ({ projectId, id }) => {
      triages.stop(projectId, id)
      return links.unlink(projectId, id)
    }),
    defineHandler(jiraOpenEpics, ({ projectId, list, after }) => links.openEpics(projectId, list, after)),
    defineHandler(jiraTriage, ({ projectId, id }) => triages.view(projectId, id)),
    defineHandler(jiraTriageOff, async () => ({ reason: await off() })),
    defineHandler(jiraTriageStart, ({ projectId, id }) => {
      triages.start(projectId, id)
      return triages.view(projectId, id)
    }),
    defineHandler(jiraResearchStart, ({ projectId, id, stories }) => {
      triages.research(projectId, id, stories)
      if (stories !== undefined) links.changed(projectId)
      return triages.view(projectId, id)
    }),
    defineHandler(jiraResearchAgain, ({ projectId, id, stories }) => {
      triages.researchAgain(projectId, id, stories)
      if (stories !== undefined) links.changed(projectId)
      return triages.view(projectId, id)
    }),
    defineHandler(jiraDecide, async ({ projectId, id, seen, change }) => ({ kept: await triages.decide(projectId, id, seen, change), view: triages.view(projectId, id) })),
    defineHandler(jiraTriageContinue, ({ projectId, id }) => {
      triages.goOn(projectId, id)
      return triages.view(projectId, id)
    }),
    defineHandler(jiraTriageStop, ({ projectId, id }) => {
      triages.stop(projectId, id)
      return triages.view(projectId, id)
    }),
    defineHandler(jiraNotNow, ({ projectId, id, reason }) => {
      triages.notNow(projectId, id, reason)
      return triages.view(projectId, id)
    }),
    // What the agents will get (worfy-jira ticket 03).
    defineHandler(jiraField, ({ projectId, id, field, on }) => links.setField(projectId, id, field, on)),
    defineHandler(jiraChooseStories, ({ projectId, id, stories }) => {
      triages.choose(projectId, id, stories)
      // The block «What the agents will get» counts those stories alone now, in every window.
      links.changed(projectId)
      return triages.view(projectId, id)
    }),
    defineHandler(jiraReadings, ({ projectId }) => links.reading(projectId)),
    defineHandler(jiraCancel, ({ projectId, id }) => links.cancel(projectId, id)),
  ] satisfies HandlerModule
}

/** A request to a model: Claude Code's, or the fake agent's. Whose it is, is told by a part of the answer it asks for. */
export function triageOneShotFromEnv(env: NodeJS.ProcessEnv = process.env): OneShot {
  if (env.WORFY_AGENT !== 'fake') return (prompt, options) => vendorDriver('claude').oneShot(prompt, options)
  const log = env.WORFY_AGENT_LOG
  const playing = (script: string): OneShot => {
    const fake = fakeQueryFactory({
      scriptsDir: env.WORFY_AGENT_SCRIPTS ?? join(app.getAppPath(), 'test', 'fixtures', 'agent-scripts'),
      script,
      record: log ? (call) => appendFileSync(log, `${JSON.stringify({ jira: true, ...call })}\n`) : undefined,
    })
    return claudeOneShotOver((request) => fake(request))
  }
  const reader = playing(env.WORFY_JIRA_READER_SCRIPT ?? 'jira-reader')
  const triage = playing(env.WORFY_JIRA_TRIAGE_SCRIPT ?? 'jira-triage')
  const research = playing(env.WORFY_JIRA_RESEARCH_SCRIPT ?? 'jira-research')
  return (prompt, options) => {
    const { properties } = options.outputSchema as { properties: Record<string, unknown> }
    return ('facts' in properties ? reader : 'topics' in properties ? research : triage)(prompt, options)
  }
}

/** Why Claude Code takes no request: nobody is signed in. An ask that failed says nothing, and the request itself will tell. */
async function claudeOff(): Promise<string | null> {
  if (process.env.WORFY_AGENT === 'fake') return null
  try {
    const connections = await vendorDriver('claude').account.check()
    if (connections.some((connection) => connection.signedIn)) return null
  } catch {
    return null
  }
  return 'worfy asks Claude Code for this, and nobody is signed in to it on this machine. Run claude in a Terminal, sign in with /login, and come back.'
}

const project = (projectId: string) => projectStore().find(projectId)

const appLinks: JiraLinks = new JiraLinks({
  project,
  dataDir: (projectId) => (project(projectId) === undefined ? undefined : projectStore().dataDir(projectId)),
  integrations: () => integrationStore().list(),
  token: (id) => integrationStore().secret(id, 'access'),
  entries: (dataDir) => readProjectIntegrations(dataDir),
  request: (...call) => integrationProxy().request(...call),
  tools: (id) => integrationProxy().serviceToolsOf(id),
  changed: (projectId) => toEveryWindow((client) => emit(client, jiraChanged, { projectId })),
  reading: (projectId) => toEveryWindow((client) => emit(client, jiraReadingChanged, { projectId, readings: appLinks.reading(projectId) })),
  onGone: (listener) => {
    projectStore().onChange(listener)
    onProjectIntegrations(listener)
  },
  now: () => new Date(),
})

/** The handlers over the app's stores; loading this module reads nothing. */
export default jiraHandlers(
  appLinks,
  new JiraTriages({
    project,
    dataDir: (projectId) => projectStore().dataDir(projectId),
    masker: (projectId) => new JiraMasker(project(projectId)?.path ?? '', () => projectMaskingSettings(projectStore().dataDir(projectId), projectId, appMaskingStore())),
    oneShot: triageOneShotFromEnv(),
    off: claudeOff,
    runDir: () => join(assistDir(dataRoot()), 'jira'),
    onProjects: (listener) => void projectStore().onChange(listener),
    reread: (projectId, id, signal) => appLinks.reread(projectId, id, signal),
    changed: (projectId, id) => toEveryWindow((client) => emit(client, jiraTriageChanged, { projectId, id })),
    now: () => new Date(),
  }),
  claudeOff,
)
