// Where the daily Reports go (worfy-insights ticket 05; ADR-0130, point 7). While INSIGHTS_URL is empty the address is the
// one of WORFY_INSIGHTS_URL, else there is none, and without an address nothing is counted, shown or sent.

/** The server of the developer. Empty until its owner has read seven of their own Reports: it comes in a pull request of its own. */
export const INSIGHTS_URL: string = ''

export interface InsightsBuild {
  packaged: boolean
  version: string
}

type Env = Readonly<Record<string, string | undefined>>

const HERE = new Set(['localhost', '127.0.0.1', '[::1]'])
/** `0.4.0+2f35685`: a build of a commit as it is. */
const OF_A_COMMIT = /\+[0-9a-f]{7,40}$/

/**
 * `text` as the address of the server, or null when this build may not send there: only https, http for this computer alone.
 * A dev run and a build with uncommitted changes send to this computer alone: their errors are those of work in progress.
 * So does a build whose version names no commit: nobody can say which code it is.
 */
export function insightsAddress({ packaged, version }: InsightsBuild, text: string): URL | null {
  const address = URL.parse(text.trim())
  if (address === null || address.username !== '' || address.password !== '') return null
  const here = HERE.has(address.hostname)
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && here)) return null
  return here || (packaged && OF_A_COMMIT.test(version)) ? address : null
}

/** The address of `path` at the server. */
export const endpoint = (address: URL, path: string): string => `${address.origin}${address.pathname.replace(/\/+$/u, '')}${path}`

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
