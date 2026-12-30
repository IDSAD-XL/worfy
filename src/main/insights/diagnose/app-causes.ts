// The search for causes in the running app (worfy-insights ticket 06): ./schedule.ts over Claude Code, the Limits, Autopilot and
// the Sessions of worfy. What it needs of them is loaded at the first error it has to look into, so on the computers the server
// never asks nothing of it runs.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { limitsOfModel } from '../../../shared/agent/limits'
import type { OutboxReport } from '../../../shared/insights/schema'
import { limitsCheck } from '../../agent/limits-gate'
import { HAIKU_MODEL_ID } from '../../vendors/claude/terminal-ai'
import { blockLogFiles, parseBlockLine } from '../../perf/watchdog'
import { projectStore } from '../../projects/store'
import { dataRoot, diagnosticsDir } from '../../storage/paths'
import type { Cleaner } from '../clean'
import { BLOCK_LABEL } from '../collect'
import { Causes, SOURCE_FOLDER } from './schedule'
import { sourcesOf } from './source'

/** By its whole id, as HAIKU_MODEL_ID, which is asked when this one found nothing and the error came again (the trial of ticket 00). */
const FIRST_MODEL = 'claude-sonnet-5-6'

/** The blocks of the main thread on `day`, the oldest first. */
export async function blocksOf(diagnostics: string, day: string) {
  const logs = await Promise.all(blockLogFiles(diagnostics).map((file) => readFile(file, 'utf8').catch(() => '')))
  return logs
    .flatMap((log) => log.split(/\r?\n/))
    .flatMap((line) => (line.startsWith(day) ? (parseBlockLine(line) ?? []) : []))
    .filter(({ label }) => BLOCK_LABEL.test(label))
    .sort((a, b) => a.at - b.at)
}

/** Whether a call of worfy's own to `model` is in nobody's way: the Limits it uses have room, no Autopilot runs, and at most one Session is at work. */
export async function nothingInTheWay(model: string, now = Date.now()): Promise<boolean> {
  const [{ appLimits }, { sharedRegistry }, { sharedAutopilot }, { sessionsOf }, { autopilotRuns }] = await Promise.all([
    import('../../agent/limits'),
    import('../../agent/app-registry'),
    import('../../ipc/autopilot'),
    import('../../ipc/update'),
    import('../../update/idle'),
  ])
  if (!limitsCheck(limitsOfModel(appLimits().snapshot(), model), 'automatic', now).ok) return false
  if (autopilotRuns(sharedAutopilot(), projectStore().list().map(({ id }) => id)).length > 0) return false
  return sessionsOf(sharedRegistry()).filter(({ state, backgroundTasks }) => state === 'busy' || state === 'needs_permission' || backgroundTasks > 0).length <= 1
}

export interface AppCausesOptions {
  /** <data folder>/insights. */
  folder: string
  version: string
  app: () => OutboxReport['app']
  cleaner: () => Promise<Cleaner>
  written: () => void
}

export function appCauses({ folder, version, app, cleaner, written }: AppCausesOptions): Causes {
  const claude = async () => (await import('../../vendors/registry')).vendorDriver('claude')
  return new Causes({
    folder,
    build: app().build,
    app,
    models: { first: FIRST_MODEL, weak: HAIKU_MODEL_ID },
    // Of the first account of Claude Code, whatever account a Project has: the environment of the request names no other.
    oneShot: async (prompt, options) => (await claude()).oneShot(prompt, options),
    signedIn: async (signal) => (await (await claude()).account.check(signal, { isolated: true })).some((connection) => connection.signedIn),
    free: (model) => nothingInTheWay(model),
    sources: async (signal) => {
      const commit = /\+([0-9a-f]{7,40})/.exec(version)?.[1]
      if (commit === undefined) throw new Error('the version names no commit')
      const { updateDir } = await import('../../update/state')
      return sourcesOf({ folder: join(folder, SOURCE_FOLDER), clone: join(updateDir(dataRoot()), 'repo'), commit, signal })
    },
    cleaner,
    blocks: (day) => blocksOf(diagnosticsDir(), day),
    written,
  })
}
