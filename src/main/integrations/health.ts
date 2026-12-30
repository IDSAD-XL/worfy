// The Health check rows of the Integrations (worfy-integrations ticket 09; spec, implementation decisions, Health
// check; ADR-0109). The proxy (proxy.ts) tells each change of an Integration's status; here it becomes a row `integration`
// of each Project of this Machine that has the Integration enabled: non-critical (src/shared/health/severity.ts),
// «Jira — client A: sign-in needed» or «Jira — client A: <the service's text>», under the row's subject — the
// Integration — so two Integrations of one Project are two rows. An Integration that signs in with OAuth gets Sign in
// (`integration-sign-in`, the renderer's integrations.signIn: only a person presses it); one that signs in with a token
// is told where to put a new one. That advice is for a refused sign-in alone: with no network or no command to start the
// row says to mend that (adviceFor). Signed in again, or its status forgotten after a new sign-in, every row of it goes
// back to ok. The reason passes redactSecrets in the report (src/main/first-run/health-reports.ts); the proxy's texts
// have passed scrubServiceText already.
import { projectEntryOf, type Integration, type IntegrationStatus } from '../../shared/integrations/types'
import type { CheckProject } from '../../shared/ipc/first-run'
import type { HealthReports } from '../first-run/health-reports'
import { readProjectIntegrations } from '../projects/settings'
import type { SecretSource } from './auth/tokens'
import type { Trouble } from './proxy'

/** What the row of a token Integration whose sign-in the service refused says to do. */
export const TOKEN_STEP = 'Put in a new token in Project settings → Integrations: a Session never signs in itself.'
/** The step of an OAuth Integration's row. */
export const OAUTH_STEP = 'Sign in again: worfy opens the service’s page in your browser. Autopilot never signs in itself.'

const PLACE = 'Project settings → Integrations'

/**
 * What the row of Integration `integration` says to do, and whether its Sign in helps (worfy-polish ticket 525): a new
 * sign-in only where the service refused the one it got, or an OAuth sign-in could not be refreshed.
 */
function adviceFor(integration: Integration, status: { state: 'needs-sign-in' | 'error' }, trouble: Trouble | undefined): { step: string; signIn: boolean } {
  const oauth = integration.auth === 'oauth'
  const token = !oauth && (integration.auth !== 'none' || (integration.transport.kind === 'stdio' && integration.transport.secretEnv.length > 0))
  if (status.state === 'needs-sign-in') {
    if (oauth) return { step: OAUTH_STEP, signIn: true }
    return { step: token ? TOKEN_STEP : 'The server asks for a sign-in, and this Integration has none: add it again with one.', signIn: false }
  }
  if (trouble === 'unreachable') return { step: `Check the network and the address, then press Test in ${PLACE}.${integration.auth === 'none' ? '' : ' The sign-in is kept.'}`, signIn: false }
  if (trouble === 'certificate') return { step: `Check the date of this computer and the address, and whether a proxy or a VPN stands between, then press Test in ${PLACE}.${integration.auth === 'none' ? '' : ' The sign-in is kept.'}`, signIn: false }
  if (trouble === 'command') return { step: `Install the command, or add the Integration again with another one, then press Test in ${PLACE}.`, signIn: false }
  if (trouble === 'whole-line') return { step: `Add the Integration again with the program alone in Command and the rest in Arguments, then press Test in ${PLACE}.`, signIn: false }
  if (trouble === 'access' && token) return { step: `The service does not let this token in: put in another one with "New token…" in ${PLACE}.`, signIn: false }
  const again = `Press Test in ${PLACE} to try again.`
  if (oauth) return { step: `${again} If it goes on, sign in again.`, signIn: true }
  return { step: token ? `${again} If the service refuses the token, "New token…" there takes another one.` : again, signIn: false }
}

/** The Projects of this Machine, as the rows need them. */
export interface HealthProjects {
  list(): readonly CheckProject[]
  dataDir(id: string): string
}

export interface IntegrationHealthOptions {
  reports: Pick<HealthReports, 'reportFailure' | 'reportOk'>
  store: Pick<SecretSource, 'get'>
  projects: () => HealthProjects
}

/**
 * Whether Project `projectId` has `integration` on — its own entry, or «On in: all» without one (projectEntryOf,
 * worfy-mcp-accounts ticket 01); a settings file that does not read counts as off.
 */
function enabledIn(projects: HealthProjects, projectId: string, integration: Integration): boolean {
  try {
    return projectEntryOf(integration, readProjectIntegrations(projects.dataDir(projectId)))?.enabled === true
  } catch {
    return false
  }
}

/** The listener of the proxy's statuses (IntegrationProxyOptions.onStatus) that keeps the rows. */
export function integrationHealth(options: IntegrationHealthOptions): (id: string, status: IntegrationStatus | null, trouble?: Trouble) => void {
  return (id, status, trouble) => {
    const integration = options.store.get(id)
    const subject = { id, label: integration?.label ?? id }
    const projects = options.projects()
    const all = projects.list()
    if (status === null || status.state === 'signed-in' || status.state === 'checking' || integration === undefined) {
      for (const project of all) options.reports.reportOk('integration', { id: project.id, name: project.name }, subject)
      return
    }
    const reason = status.state === 'needs-sign-in' ? `${integration.label}: sign-in needed` : `${integration.label}: ${status.message}`
    const { step, signIn } = adviceFor(integration, status, trouble)
    const actions = signIn ? [{ id: 'integration-sign-in' as const, label: 'Sign in', integration: id }] : []
    for (const project of all) {
      const where = { id: project.id, name: project.name }
      if (enabledIn(projects, project.id, integration)) options.reports.reportFailure('integration', where, reason, step, actions, subject)
      else options.reports.reportOk('integration', where, subject)
    }
  }
}
