// Handlers of the channels by which two Linked machines come to share one Assistant, move it and part
// (src/shared/ipc/assistant-home-move.ts; worfy-assistant-home ticket 05; ADR-0129), and of the three by which the window
// asks for it (`assistant.pair*`, src/shared/ipc/assistant.ts). The link lets only a Machine with Full access here call
// `join`, `yield` and `separate`. `join` answers any Linked computer, for there is no pair before it, and no phone; the others ask
// pairCaller() first, so a third Machine reads and ends nothing.
import { chatRightsOf, type AssistantSettings } from '../../shared/assistant/settings'
import type { AssistantScheduleSettings } from '../../shared/assistant/schedule/settings'
import type { AssistantSettingsView } from '../../shared/assistant/settings-view'
import { assistantPair, assistantPairChange, assistantPairNotes } from '../../shared/ipc/assistant'
import { assistantHomeJoin, assistantHomeSeparate, assistantHomeSet, assistantHomeSettings, assistantHomeStuck, assistantHomeYield } from '../../shared/ipc/assistant-home-move'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type MaskedSessions } from '../agent/client-events'
import { appDuties } from '../assistant/duties/app'
import { appAssistantHome } from '../assistant/home/app'
import { NOT_ON_A_PHONE, pairCaller } from '../assistant/home/caller'
import { NOT_READY, type HomeMove } from '../assistant/home/move'
import { appHomeMove } from '../assistant/home/move-app'
import type { HomeRecord } from '../assistant/home/record'
import { settingsOut } from '../assistant/home/settings-there'
import { appAssistantSettings } from '../assistant/settings/app'
import { LinkSender, localMachineOf } from '../link/ipc-adapter'
import { projectStore } from '../projects/store'
import { appSettingsStore } from '../settings/store'
import { defineHandler, type HandlerModule } from './index'

export interface AssistantHomeMoveDeps {
  move(): Pick<HomeMove, 'view' | 'change' | 'joined' | 'yielded' | 'separated' | 'setFor' | 'stuckThere' | 'staying' | 'notes'>
  /** The record of the pair (src/main/assistant/home/). */
  record(): HomeRecord | null
  /** What Settings → Assistant shows here besides the app settings. */
  view(): AssistantSettingsView
  settings(): AssistantSettings & AssistantScheduleSettings
  projects(): readonly { id: string; path: string; localOnly?: true }[]
  rules(): readonly { id: string; projectId: string | null }[]
  sessions(): MaskedSessions
}

export function assistantHomeMoveHandlers(deps: AssistantHomeMoveDeps): HandlerModule {
  const partner = (event: { readonly sender?: unknown }): string => pairCaller(event, deps.record()).machineId

  return [
    defineHandler(assistantHomeJoin, (request, { event }) => {
      const { sender } = event
      if (!(sender instanceof LinkSender)) throw new Error('Only a Linked machine may ask this')
      if (sender.isPhone) throw new Error(NOT_ON_A_PHONE)
      return deps.move().joined(sender.machineId, request)
    }),
    defineHandler(assistantHomeYield, ({ version }, { event }) => ({ version: deps.move().yielded(partner(event), version) })),
    defineHandler(assistantHomeSeparate, (_input, { event }) => {
      partner(event)
      deps.move().separated()
      return {}
    }),
    defineHandler(assistantHomeSet, ({ version }, { event }) => ({ version, set: deps.move().setFor(partner(event), version) })),
    defineHandler(assistantHomeStuck, ({ version, reason }, { event }) => {
      partner(event)
      deps.move().stuckThere(version, reason)
      return {}
    }),
    defineHandler(assistantHomeSettings, (_input, { event }) => {
      partner(event)
      const self = localMachineOf(event)
      if (self === undefined) throw new Error(NOT_READY)
      const projects = deps.projects()
      const paths = new Map(projects.map((project) => [project.id, project.path]))
      const rules = new Map(deps.rules().map((rule) => [rule.id, rule.projectId]))
      const staying = deps.move().staying()
      return linkedAnswer(deps.sessions(), (textsOf) => ({
        ...settingsOut({
          view: deps.view(),
          settings: deps.settings(),
          self: self.id,
          local: new Set(projects.filter((project) => project.localOnly === true).map((project) => project.id)),
          ruleOf: (id) => rules.get(id) ?? null,
          hideOf: (projectId) => {
            const text = textsOf({ id: null, cwd: projectId === null ? null : (paths.get(projectId) ?? null) })
            return (words) => redactSecrets(text((mask) => maskedQuote(mask, words)))
          },
        }),
        staying,
      }))
    }),
    defineHandler(assistantPair, () => deps.move().view()),
    defineHandler(assistantPairChange, async (change) => {
      await deps.move().change(change)
      return {}
    }),
    defineHandler(assistantPairNotes, async () => ({ notes: await deps.move().notes({ chat: chatRightsOf(deps.settings()), jira: deps.view().jira }) })),
  ]
}

export default assistantHomeMoveHandlers({
  // Asked at each call: this module loads before the parts of the Assistant start.
  move: appHomeMove,
  record: () => appAssistantHome().record(),
  view: () => appAssistantSettings().view(),
  settings: () => appSettingsStore().get(),
  projects: () => projectStore().list(),
  rules: () => appDuties().rules(),
  sessions: sharedRegistry,
}) satisfies HandlerModule
