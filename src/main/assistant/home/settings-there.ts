// Settings → Assistant of a pair on both its Machines (worfy-assistant-home ticket 05; ADR-0129): the view of the home goes
// out as its items do, by the names of ids.ts and with what Masking hides hidden, and the other Machine shows it, turned to
// its own names. A Project local to its Machine (the Demo project) and its rules stay there.
import type { AssistantScheduleSettings } from '../../../shared/assistant/schedule/settings'
import { assistantOn, assistantOnSince, chatRightsOf, dailyWakeLimitOf, type AssistantSettings } from '../../../shared/assistant/settings'
import type { AssistantSettingsView, HomeChoice } from '../../../shared/assistant/settings-view'
import type { HomeSettings } from '../../../shared/ipc/assistant-home-move'
import { redactSecrets } from '../../../shared/terminal-ai/redact'
import { outward, turn, type Names } from './ids'
import { scheduleInForce } from './serve'
import type { Hide } from './texts'

/** The app settings of the Assistant, each in force: what is not chosen is another worfy's own default. */
export function choiceOf(settings: AssistantSettings & AssistantScheduleSettings): HomeChoice {
  const onSince = assistantOnSince(settings)
  return {
    assistant: { on: assistantOn(settings), ...(onSince === null ? {} : { onSince }), dailyWakeLimit: dailyWakeLimitOf(settings), chat: chatRightsOf(settings) },
    assistantSchedule: scheduleInForce(settings),
  }
}

/** `view` with its Projects and duties by `names`. */
function named<V extends Pick<AssistantSettingsView, 'projects' | 'duties' | 'rules'>>(view: V, names: Pick<Names, 'project' | 'duty'>): V {
  return {
    ...view,
    projects: view.projects.map((project) => ({ ...project, id: names.project(project.id) })),
    duties: view.duties.map((duty) => ({
      ...duty,
      id: names.duty(duty.id),
      projectId: duty.projectId === null ? null : names.project(duty.projectId),
      projects: Array.isArray(duty.projects) ? duty.projects.map(names.project) : duty.projects,
    })),
    rules: view.rules.map((rule) => ({ ...rule, duty: names.duty(rule.duty) })),
  }
}

export interface SettingsOutDeps {
  view: AssistantSettingsView
  settings: AssistantSettings & AssistantScheduleSettings
  /** The id of this Machine. */
  self: string
  /** The Projects that stay on this Machine. */
  local: ReadonlySet<string>
  /** The Project of each rule: the view of a rule names it in words alone. */
  ruleOf(ruleId: string): string | null
  /** Hides the texts of a Project. */
  hideOf(projectId: string | null): Hide
}

/** The view for the other Machine of the pair. */
export function settingsOut({ view, settings, self, local, ruleOf, hideOf }: SettingsOutDeps): HomeSettings {
  const { home, ...rest } = view
  void home
  const stays = (projectId: string | null): boolean => projectId !== null && local.has(projectId)
  const reason = <T extends { reason: string | null }>(each: T): T => ({ ...each, reason: each.reason === null ? null : redactSecrets(each.reason) })
  const shown = {
    ...rest,
    projects: rest.projects.filter((project) => !stays(project.id)),
    duties: rest.duties.filter((duty) => !stays(duty.projectId)).map((duty) => ({ ...duty, title: duty.projectId === null ? duty.title : hideOf(duty.projectId)(duty.title), projects: Array.isArray(duty.projects) ? duty.projects.filter((id) => !stays(id)) : duty.projects })),
    rules: rest.rules.filter((rule) => !stays(ruleOf(rule.id))).map((rule) => ({ ...rule, text: hideOf(ruleOf(rule.id))(rule.text) })),
    checks: rest.checks.map(reason),
    ...(rest.jira === undefined ? {} : { jira: { sites: rest.jira.sites.map(reason), waiting: rest.jira.waiting.map((each) => ({ ...each, reason: redactSecrets(each.reason) })) } }),
  }
  return { ...named(shown, outward(self)), choice: choiceOf(settings) }
}

/** The view of the home `from`, named `machine`, as this Machine, `to`, shows it. */
export function settingsIn({ choice, staying, ...view }: HomeSettings, { from, to, machine }: { from: string; to: string; machine: string }): AssistantSettingsView {
  void staying
  return { ...named(view, turn({ from, to, items: [] })), home: { machine, choice } }
}
