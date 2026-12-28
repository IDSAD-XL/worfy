// The checks of sources in the running app (worfy-assistant ticket 11): sourceCheckRun over main's own parts — the
// connectors from the MCP inventory's query, Claude Code through the Agent SDK, the app's attention core and usage
// ledger, the Projects of this Machine. A source's ticket registers its recipe on the scheduler of checks of the app
// (src/main/assistant/schedule/app.ts) through sourceChecks(): `sourceChecks().register(kind, appSourceCheck(recipe))`
// (Slack — ticket 12). Jira has a run of its own over every site (appJiraCheck).
import { app } from 'electron'
import type { SourceCheckKind } from '../../../shared/assistant/schedule/settings'
import { appAssistantUsage } from '../budget/ledger'
import { appAttentionCore } from '../core/app'
import type { AttentionCore } from '../core/attention-core'
import { askConnector, claudeConnectorQuery, connectorCheckDir, listConnectors } from '../../vendors/claude/connector-check'
import { sdkInventoryStarter } from '../../vendors/claude/query'
import { projectStore } from '../../projects/store'
import { dataRoot } from '../../storage/paths'
import { appDuties } from '../duties/app'
import { sourceCheckScheduler } from '../duties/while-enabled'
import { checkScheduler } from '../schedule/app'
import type { CheckRun } from '../schedule/scheduler'
import { guideLanguage } from '../../../shared/guide/language'
import { appSettingsStore } from '../../settings/store'
import { jiraSitesWords } from '../intro/words'
import { appAssistantWindow } from '../window/app'
import { sourceCheckRun, type ConnectorRecipe, type SourceCheckDeps } from './connector-check'
import { jiraCheckRun } from './jira-check'
import { appJiraSites } from './jira-sites-app'

function runningCore(): AttentionCore {
  const core = appAttentionCore()
  if (core === null) throw new Error('the attention core is not running')
  return core
}

/** What a check of a source reaches in the app. */
function appDeps(): SourceCheckDeps {
  const folder = (): string => connectorCheckDir(dataRoot())
  return {
    listConnectors: (wanted) => listConnectors(sdkInventoryStarter(undefined, folder), folder(), { wanted }),
    ask: (spec, text) => askConnector(claudeConnectorQuery, spec, text),
    core: { ingest: (event) => runningCore().ingest(event), rewrite: (source) => runningCore().rewrite(source) },
    ledger: { noteCall: (call) => appAssistantUsage().noteCall(call) },
    projects: () => projectStore().list(),
    log: (line) => console.warn(line),
  }
}

/** Under WORFY_AGENT=fake (the e2e runs) a check refuses to run: the fake agent has no connector, and a real Claude Code must never start there. */
const unlessFake = (kind: SourceCheckKind, env: NodeJS.ProcessEnv, run: () => CheckRun): CheckRun =>
  env.WORFY_AGENT === 'fake' ? () => Promise.reject(new Error(`the ${kind} check does not run under the fake agent`)) : run()

/** The run of the check of `recipe`'s source in the app. */
export const appSourceCheck = (recipe: ConnectorRecipe, env: NodeJS.ProcessEnv = process.env): CheckRun => unlessFake(recipe.kind, env, () => sourceCheckRun(recipe, appDeps()))

/** The run of the check of every Jira site in the app (worfy-polish 564); the Assistant says in its chat which new ones it checks. */
export const appJiraCheck = (env: NodeJS.ProcessEnv = process.env): CheckRun =>
  unlessFake('jira', env, () =>
    jiraCheckRun({
      ...appDeps(),
      sites: appJiraSites(),
      tellSites: (names, first) => appAssistantWindow().noteAssistantMessage('intro', jiraSitesWords(guideLanguage(appSettingsStore().get().guideLanguage, app.getPreferredSystemLanguages()), names, first)),
    }),
  )

/** Where the checks of Slack and Jira register in the app: on its scheduler, each only while its duty is enabled (worfy-polish 446). */
export function sourceChecks(): ReturnType<typeof sourceCheckScheduler> {
  return sourceCheckScheduler(checkScheduler(), appDuties())
}
