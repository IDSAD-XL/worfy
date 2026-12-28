// The home folder of a process worfy starts with an environment of its own (Claude Code, a Harness script), from that
// environment. A module of its own, beside env.ts, which many tests replace whole.
import { homedir } from 'node:os'

/**
 * What `os.homedir()` answers in a process started with `env`, so where Claude Code and the Harness scripts have their
 * `~/.claude`: USERPROFILE on Windows (a variable of any case there), whatever a HOME of the user's own says, and HOME
 * elsewhere; without it, the home folder of this process. Not the `~` of a shell: Git Bash takes HOME.
 */
export function homedirIn(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): string {
  const own = platform === 'win32' ? Object.entries(env).find(([name]) => name.toUpperCase() === 'USERPROFILE')?.[1] : env.HOME
  return own || homedir()
}
