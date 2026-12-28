// How one git command over the network runs under an access, and once more by the person's own settings when the server refuses
// it (worfy-polish ticket 578). Where the access comes from: ./account-git.ts. This file imports nothing: what runs git
// (src/main/workflow/fetch.ts among them) loads no part of the app with it.

export type Env = Readonly<Record<string, string | undefined>>

/** What one git command over the network runs with, and how its words are read. */
export interface GitAccess {
  env: Env
  /** The person's own environment, with no window of a credential helper, for the second try of a command refused with the token; null where `env` is that one already. */
  own: Env | null
  /** `text` that git wrote, without the token. */
  clean(text: string): string
  /** What to tell the person when `stderr` of git says that the server refused; null for any other failure, and where git ran as it would without worfy. */
  refusal(stderr: string): Promise<string | null>
}

/** The access of a git command that runs in the repository at `root` with `env` and talks to `url`; null: a remote without an address. */
export type GitAccountAccess = (root: string, url: string | null, env: Env) => Promise<GitAccess>

/** How a server says no to who asks: by GitHub's words, by git's own untranslated ones (LANGUAGE, ./account-git.ts), by the status, by Git LFS. */
export const REFUSED =
  /repository not found|repository '[^']*' not found|repository or object not found|returned error: 40[134]\b|authorization error:|permission to \S+ denied|authentication failed|could not read (?:username|password)|unable to get password from user|write access to repository not granted/iu
/** What a fetch says of the submodules it walked into and could not fetch: a heading, then a line with the name of each. */
export const SUBMODULES = /^errors during submodule fetch:?((?:\r?\n\t[^\r\n]+)*)/imu
/** Whether `stderr` is of a fetch that brought the repository's own commits and then failed in a submodule. */
export const failedInSubmodule = (stderr: string): boolean => SUBMODULES.test(stderr)

/** `env` with the settings `pairs` after those it has: git reads them after every file. */
export function withSettings(env: Env, pairs: readonly (readonly [string, string])[]): Env {
  const held = /^\d+$/u.test(env.GIT_CONFIG_COUNT ?? '') ? Number(env.GIT_CONFIG_COUNT) : 0
  const added = pairs.flatMap(([key, value], n) => [
    [`GIT_CONFIG_KEY_${held + n}`, key],
    [`GIT_CONFIG_VALUE_${held + n}`, value],
  ])
  return { ...env, ...Object.fromEntries(added), GIT_CONFIG_COUNT: String(held + pairs.length) }
}

/**
 * `own` for the second try after `stderr`. The first one brought the repository's own new commits, so git would not look at its
 * submodules again: it is told to, for those it could not fetch and no other.
 */
function secondEnv(own: Env, stderr: string): Env {
  const names = (SUBMODULES.exec(stderr)?.[1] ?? '').split(/\r?\n\t/u).slice(1)
  return names.length === 0 ? own : withSettings(own, names.map((name) => [`submodule.${name}.fetchRecurseSubmodules`, 'true']))
}

/** One try of a git command: whether it did its part, what it wrote, and whether it was stopped at its limit. */
interface GitTry {
  ok: boolean
  stderr: string
  stopped: boolean
}

/**
 * Runs a git command under `as`: `attempt` starts it with an environment and a limit. Refused with the token of the account, it
 * runs once more by the person's own settings, in what is left of `limitMs`, once `ready` says that nothing of the first try is
 * in its way. That try's result is the command's, unless it is refused as well or says nothing until the limit: then the first
 * one stands, with `refusal`, what to tell the person. Any other failure (no network, no such branch, a full disk) is not tried
 * again. `byOwn`: the result is that of the person's own settings, after a refusal.
 */
export async function withAccess<T extends GitTry>(as: GitAccess, limitMs: number, attempt: (env: Env, limitMs: number) => Promise<T>, ready: () => Promise<boolean> = () => Promise.resolve(true)): Promise<{ run: T; refusal: string | null; byOwn: boolean }> {
  const started = performance.now()
  const run = await attempt(as.env, limitMs)
  if (run.ok || !REFUSED.test(run.stderr)) return { run, refusal: null, byOwn: false }
  if (as.own !== null && (await ready())) {
    const left = Math.round(limitMs - (performance.now() - started))
    const second = left > 0 ? await attempt(secondEnv(as.own, run.stderr), left) : null
    if (second !== null && (second.ok || !(second.stopped || REFUSED.test(second.stderr)))) return { run: second, refusal: null, byOwn: true }
  }
  return { run, refusal: await as.refusal(run.stderr), byOwn: false }
}
