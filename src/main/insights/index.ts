// The daily Report of worfy's own errors (worfy-insights; ADR-0130): what is taken, how it is cleaned and where it lies is
// in collect.ts, clean.ts, names.ts and outbox.ts; which Features were used and how many lines were merged is in usage/
// (ticket 03). Nothing here goes over the network: the sending is ticket 05.
//
// Without the address of a server nothing is taken and no file is made. Until ticket 05 the address comes from
// WORFY_INSIGHTS_URL alone, so on the computers of others this does nothing. A dev run and a build with uncommitted
// changes take only an address of this computer: their errors are those of work in progress.
import { existsSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import type { OutboxReport } from '../../shared/insights/schema'
import { isDirtyBuild } from '../../shared/version-number'
import { appJiraSites } from '../assistant/sources/jira-sites-app'
import { onJournalLine } from '../autopilot/journal'
import { appBuildNumber } from '../build-number'
import { onAppLogRecord } from '../diagnostics/app-log'
import { processGoneLogPath } from '../diagnostics/process-gone'
import { bundledHarnessVersion } from '../harness/bundled'
import { workflowHub } from '../ipc/workflow'
import { appLinkService } from '../link/service'
import { appMaskingStore } from '../masking/store'
import { projectStore } from '../projects/store'
import { dataRoot, diagnosticsDir } from '../storage/paths'
import { claudeHomes, codexHomes } from '../storage/vendor-homes'
import { heardConnectors } from '../vendors/claude/connector-check'
import { Collector, type CollectorOptions } from './collect'
import { KnownNames, readNames, readNamesNow, type NameSources } from './names'
import { pruneOutbox } from './outbox'
import { appMergedLines } from './usage/app-merged'
import { countUsesInto } from './usage/count'

/** How often the clock is looked at for the end of the day. */
const LOOK_EVERY_MS = 10 * 60_000

export interface InsightsBuild {
  packaged: boolean
  version: string
}

/** Whether the errors of this worfy are counted at all. */
export function insightsEnabled({ packaged, version }: InsightsBuild, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const address = URL.parse(env.WORFY_INSIGHTS_URL?.trim() ?? '')
  if (address === null || !/^https?:$/.test(address.protocol)) return false
  return (packaged && !isDirtyBuild(version)) || ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
}

export interface Sources {
  onLogRecord: typeof onAppLogRecord
  onJournalLine: typeof onJournalLine
}

/** Starts the count over `options`; answers its end, for the quit. */
export function collectInsights(options: CollectorOptions, sources: Sources = { onLogRecord: onAppLogRecord, onJournalLine }): () => void {
  const collector = new Collector(options)
  pruneOutbox(join(options.folder, 'outbox'), (options.now ?? Date.now)())
  const stops = [
    sources.onLogRecord((record) => collector.take(record)),
    sources.onJournalLine((line) => {
      if (line.kind === 'run-stopped') collector.takeStop(line.reason, Date.parse(line.at))
    }),
  ]
  countUsesInto(collector)
  collector.look()
  const timer = setInterval(() => collector.look(), LOOK_EVERY_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
    countUsesInto(null)
    for (const stop of stops) stop()
    collector.stop()
  }
}

/**
 * The claude.ai connectors worfy knows by name: those Claude Code listed since worfy started, and those of Jira the
 * Assistant keeps with their sites. For the cleaning, and for what withoutConnectorNames cleans before it is sent.
 */
export const connectorNames = (): string[] => [...new Set([...heardConnectors(), ...appJiraSites().connectors()])]

/** The Vendors that have a home folder here, whatever account it belongs to. */
async function vendorsHere(): Promise<OutboxReport['app']['vendors']> {
  const [claude, codex] = await Promise.all([claudeHomes(), codexHomes()])
  return [...(claude.some((folder) => existsSync(folder)) ? (['claude'] as const) : []), ...(codex.some((folder) => existsSync(folder)) ? (['codex'] as const) : [])]
}

/** Whose errors these are, without a word of the person: the build, the system; the Vendors are read with the names. */
function appOfReport(version: string): OutboxReport['app'] {
  const { platform, arch } = process
  return {
    build: appBuildNumber() ?? null,
    version,
    platform: platform === 'win32' || platform === 'darwin' ? platform : 'linux',
    osMajor: Number.parseInt(process.getSystemVersion(), 10) || 0,
    arch: arch === 'x64' || arch === 'ia32' || arch === 'arm' ? arch : 'arm64',
    vendors: [],
  }
}

/** Starts the count of worfy's errors when it is on (insightsEnabled); answers its end. */
export function startInsights(): () => void {
  const version = bundledHarnessVersion() ?? app.getVersion()
  if (!insightsEnabled({ packaged: app.isPackaged, version })) return () => undefined

  const known = new KnownNames()
  let epics: readonly string[] = []
  const projects = (): readonly { id: string; name: string; path: string }[] => projectStore().list()
  const sources: NameSources = {
    projects,
    ownWords: (projectId) => appMaskingStore().words(projectId),
    epics: () => epics,
    machines: () => appLinkService()?.linkedMachines() ?? [],
    connectors: connectorNames,
    home: homedir(),
    user: userInfo().username,
    host: hostname(),
    folders: [dataRoot()],
  }
  const about = appOfReport(version)
  const learn = (): void => {
    for (const project of projects()) known.addProject(project)
  }
  learn()
  const forget = projectStore().onChange(learn)
  const folder = join(dataRoot(), 'insights')
  const stop = collectInsights({
    folder,
    diagnostics: diagnosticsDir(),
    processGone: processGoneLogPath(),
    appFolder: app.getAppPath(),
    app: () => about,
    names: async () => {
      // Only of the Projects worfy watches now: of the others it writes no Epic, and names.ts looks at their folders.
      const models = await Promise.all(projects().map(({ path }) => workflowHub.model(path)))
      epics = models.flatMap((model) => model?.epics.map((each) => each.epic) ?? [])
      about.vendors = await vendorsHere()
      return known.add(await readNames(sources))
    },
    namesNow: () => known.add(readNamesNow(sources)),
    merged: appMergedLines(folder, projects),
  })
  return () => {
    forget()
    stop()
  }
}
