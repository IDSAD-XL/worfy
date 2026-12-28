// Where the daily Reports go (worfy-insights ticket 05; ADR-0130, point 7). While INSIGHTS_URL is empty the address is the
// one of WORFY_INSIGHTS_URL, else there is none, and without an address nothing is counted, shown or sent.
import { isDirtyBuild } from '../../shared/version-number'

/** The server of the developer. Empty until its owner has read seven of his own Reports: it comes in a pull request of its own. */
export const INSIGHTS_URL: string = ''

export interface InsightsBuild {
  packaged: boolean
  version: string
}

type Env = Readonly<Record<string, string | undefined>>

const HERE = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * `text` as the address of the server, or null when this build may not send there: only https, http for this computer alone.
 * A dev run and a build with uncommitted changes send to this computer alone: their errors are those of work in progress.
 */
export function insightsAddress({ packaged, version }: InsightsBuild, text: string): URL | null {
  const address = URL.parse(text.trim())
  if (address === null || address.username !== '' || address.password !== '') return null
  const here = HERE.has(address.hostname)
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && here)) return null
  return here || (packaged && !isDirtyBuild(version)) ? address : null
}

const fromEnv = (env: Env): string => env.WORFY_INSIGHTS_URL?.trim() ?? ''

/**
 * The address this worfy sends to. The environment of the process is asked before that of the login shell, which a worfy
 * started from Finder needs: `shellEnv` is called only when nothing before it names an address.
 */
export function findAddress(build: InsightsBuild, env: Env, shellEnv: () => Promise<Env>, fixed = INSIGHTS_URL): URL | null | Promise<URL | null> {
  const known = fixed || fromEnv(env)
  if (known !== '') return insightsAddress(build, known)
  return shellEnv().then(
    (shell) => insightsAddress(build, fromEnv(shell)),
    () => null,
  )
}
