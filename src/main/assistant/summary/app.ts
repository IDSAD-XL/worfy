// The text of Summary in the running app (worfy-polish ticket 370): installSummary over the app's Sessions, items, workflow
// hub, Autopilot, Schedules, Limits and usage ledger. startAssistantWindow (../window/app.ts) starts and stops it with
// the section; the handlers of the `assistant` domain tell it which windows show the tab.
import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import { limitsOfModel } from '../../../shared/agent/limits'
import { dailyWakeLimitOf } from '../../../shared/assistant/settings'
import { guideLanguage } from '../../../shared/guide/language'
import { sharedRegistry } from '../../agent/app-registry'
import { appLimits } from '../../agent/limits'
import { readAskRecords } from '../../asks/store'
import { onAutopilotState } from '../../autopilot/state-listeners'
import { appNow } from '../../clock'
import { readTicketFile } from '../../ipc/tickets'
import { workflowHub } from '../../ipc/workflow'
import { projectStore } from '../../projects/store'
import { scheduleStore } from '../../schedules/store'
import { appSettingsStore } from '../../settings/store'
import { dataRoot, harnessHome } from '../../storage/paths'
import { summaryAskFromEnv } from '../../vendors/claude/assistant-summary'
import { NARRATOR_MODEL } from '../../vendors/claude/narrator'
import { projectLayouts } from '../../workflow/folder'
import { appAssistantUsage } from '../budget/ledger'
import { assistantSummaryGate } from '../budget/wake-gate'
import { appAttentionCore } from '../core/app'
import { appDuties } from '../duties/app'
import { appAssistant } from '../session/app'
import { appJiraSiteOf } from '../sources/jira-sites-app'
import type { AssistantWindow } from '../window/view'
import { installSummary } from './install'
import { languageName, reportsLanguage } from './instructions'
import type { SummaryTeller } from './teller'

let current: SummaryTeller | null = null

/** The writer of the running app; null before startAssistantSummary. */
export function appAssistantSummary(): SummaryTeller | null {
  return current
}

/** The language the person reads reports in: the Harness's setting, else the language of the Guide. */
function language(): string {
  return languageName(reportsLanguage(harnessHome()) ?? guideLanguage(appSettingsStore().get().guideLanguage, app.getPreferredSystemLanguages()))
}

/** Starts the writer for the section `window`; answers the function that stops it. */
export function startAssistantSummary(window: AssistantWindow): () => void {
  const registry = sharedRegistry()
  const projects = projectStore()
  const core = appAttentionCore()
  const settings = appSettingsStore()
  const schedules = scheduleStore()
  const ledger = appAssistantUsage()
  const { teller, stop } = installSummary({
    now: appNow,
    on: () => appAssistant() !== null,
    projects: () => projects.list(),
    sessions: registry,
    items: () => window.openItems(),
    siteOf: appJiraSiteOf,
    changes: [
      ...(core === null ? [] : [(listener: () => void) => core.subscribe(listener)]),
      (listener) => appDuties().onChange(listener),
      // The section hears of the Assistant's switch once it took; only that is news here, for the text changes the section too.
      (listener) => {
        let on = appAssistant() !== null
        return window.subscribe(() => {
          const now = appAssistant() !== null
          if (now === on) return
          on = now
          listener()
        })
      },
    ],
    hub: workflowHub,
    autopilot: {
      follow: onAutopilotState,
      // Imported at the call: the Autopilot's module reaches this one back.
      state: async (projectId) => (await import('../../ipc/autopilot')).existingAutopilot()?.state(projectId) ?? null,
    },
    schedules: {
      follow: (listener) => {
        schedules.on('changed', listener)
        return () => void schedules.off('changed', listener)
      },
      list: () => schedules.list(),
      nextOf: (schedule) => schedules.nextOf(schedule),
      history: (id) => schedules.history(id),
    },
    ticketAnswers: (projectId) => readAskRecords(projects.dataDir(projectId)).ticketAnswers,
    ticketText: async (root, { epic, num, slug, fromBranch }) => (await readTicketFile(await projectLayouts().get(root), { epic, num, slug }, { branch: fromBranch })).text,
    ask: summaryAskFromEnv(dataRoot(), app.getAppPath()),
    gate: (byHand) => assistantSummaryGate({ limits: limitsOfModel(appLimits().snapshot(), NARRATOR_MODEL), byHand, wakesToday: ledger.automaticWakesToday(), requestsToday: ledger.summaryRequestsToday(), limit: dailyWakeLimitOf(settings.get()), now: appNow() }),
    ledger,
    language,
    store: { kept: () => window.keptSummary(), keep: (text) => window.keepSummary(text), onReload: (listener) => window.onReload(listener) },
    changed: () => window.changed(),
    newId: randomUUID,
  })
  current = teller
  return () => {
    stop()
    current = null
  }
}
