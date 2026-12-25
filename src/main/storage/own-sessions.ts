// The folders whose Claude Code Sessions are worfy's own and no Project's (worfy-polish ticket 371): the one the Sessions
// of the Assistant run in. The Session of its Chat keeps its transcript under the Claude home as any Session does, and
// a Project's folder may hold worfy's data folder (a Project at the home folder, WORFY_DATA_DIR set inside one), so a
// list of a Project's Sessions and a count of its usage leave these folders out: the registry
// (src/main/claude-home/registry.ts), Work track and the Limits ledger (`exclude`). The Assistant's own spend is in
// `<WORFY_DATA_DIR>/assistant/usage.json`, which the ledger adds once.
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { dataRoot } from './paths'

/** The folder the Sessions of the Assistant run in, under `<WORFY_DATA_DIR>/assistant/`: empty, worfy's own. */
export const ASSISTANT_SESSION_DIR = 'session'
export const assistantSessionDir = (dataDir: string): string => join(dataDir, 'assistant', ASSISTANT_SESSION_DIR)

/** The real path of each folder found so far: a list of Sessions asks for each of its transcripts. */
const realPaths = new Map<string, string>()

/**
 * The folders under `dataDir`, each as worfy spells it and, when that differs, by its real path: Claude Code names a
 * transcript's folder and its cwd by the real path.
 */
export function ownSessionFolders(dataDir: string = dataRoot()): string[] {
  const dir = assistantSessionDir(dataDir)
  let real = realPaths.get(dir)
  if (real === undefined) {
    try {
      real = realpathSync.native(dir)
      realPaths.set(dir, real)
    } catch {
      // Not made yet: no Session ran there.
      return [dir]
    }
  }
  return real === dir ? [dir] : [dir, real]
}
