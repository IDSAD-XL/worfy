// The daily Report of worfy's own errors (worfy-insights; ADR-0130): what is taken, how it is cleaned and where it lies is
// in collect.ts, clean.ts, names.ts and outbox.ts; which Features were used and how many lines were merged is in usage/
// (ticket 03). Whether they are counted and sent, and the notice before it, is in service.ts; the sending in send.ts, the only
// file that sends anything (ticket 05). The numbers of a week for the developer are read in week/ (ticket 12). Which of the errors of this computer are fixed is in fixed/ (ticket 11). diagnose/ asks
// Claude Code here for the cause of an error, and downloads the public sources of worfy for it, only where the server asks this
// very computer for that (ticket 06).
//
// Without the address of a server (address.ts) nothing is taken and no file is made. The address in the code is empty, so
// on the computers of others this does nothing.
import { existsSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import type { OutboxReport } from '../../shared/insights/schema'
import type { InsightsState } from '../../shared/ipc/insights'
import { insightsOf } from '../../shared/settings/app-settings'
import { agentEnv } from '../agent/env'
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
import { appSettingsStore } from '../settings/store'
import { dataRoot, diagnosticsDir } from '../storage/paths'
import { claudeHomes, codexHomes } from '../storage/vendor-homes'
import { heardConnectors } from '../vendors/claude/connector-check'
import { findAddress } from './address'
import { Cleaner, withoutConnectorNames, type PrivateNames } from './clean'
import { Collector, type CollectorOptions } from './collect'
import { appCauses } from './diagnose/app-causes'
import type { Causes } from './diagnose/schedule'
import { KnownNames, readNames, readNamesNow, type NameSources } from './names'
import { pruneOutbox } from './outbox'
import { Insights, type EndCount } from './service'
import { appMergedLines } from './usage/app-merged'
import { countUsesInto } from './usage/count'

/** How often the clock is looked at for the end of the day. */
const LOOK_EVERY_MS = 10 * 60_000

export interface Sources {
  onLogRecord: typeof onAppLogRecord
  onJournalLine: typeof onJournalLine
}

/** Starts the count over `options`; answers its end. */
export function collectInsights(options: CollectorOptions, sources: Sources = { onLogRecord: onAppLogRecord, onJournalLine }): EndCount {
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
  return (drop) => {
    clearInterval(timer)
    countUsesInto(null)
    for (const stop of stops) stop()
    if (drop) collector.drop()
    else collector.stop()
  }
}

/**
 * The claude.ai connectors worfy knows by name: those Claude Code listed since worfy started, and those of Jira the
 * Assistant keeps with their sites. For the cleaning, and for what withoutConnectorNames cleans before it is sent.
 */
export const connectorNames = (): string[] => [...new Set([...heardConnectors(), ...appJiraSites().connectors()])]

const projects = (): readonly { id: string; name: string; path: string }[] => projectStore().list()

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

interface NamesHere {
  /** Hears of each Project as it comes into the list; answers its end. */
  follow(): () => void
  read(): Promise<PrivateNames>
  /** The same at once, for the quit. */
  readNow(): PrivateNames
}

/** The names of this computer; `about` learns the Vendors with them. What was known once stays known until worfy quits. */
function namesHere(about: OutboxReport['app']): NamesHere {
  const known = new KnownNames()
  let epics: readonly string[] = []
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
  const learn = (): void => {
    for (const project of projects()) known.addProject(project)
  }
  return {
    follow: () => {
      learn()
      return projectStore().onChange(learn)
    },
    read: async () => {
      // Only of the Projects worfy watches now: of the others it writes no Epic, and names.ts looks at their folders.
      const models = await Promise.all(projects().map(({ path }) => workflowHub.model(path)))
      epics = models.flatMap((model) => model?.epics.map((each) => each.epic) ?? [])
      about.vendors = await vendorsHere()
      return known.add(await readNames(sources))
    },
    readNow: () => known.add(readNamesNow(sources)),
  }
}

/** Counts the errors of this worfy into `folder`, for the server that wants the lines around those `wantContext` names. */
function countHere(folder: string, about: OutboxReport['app'], names: NamesHere, wantContext: () => readonly string[], causes: Causes | null): EndCount {
  const unfollow = names.follow()
  const stop = collectInsights({
    folder,
    diagnostics: diagnosticsDir(),
    processGone: processGoneLogPath(),
    appFolder: app.getAppPath(),
    app: () => about,
    names: () => names.read(),
    namesNow: () => names.readNow(),
    wantContext,
    ...(causes === null ? {} : { keep: (kept) => causes.keep(kept) }),
    merged: appMergedLines(folder, projects),
  })
  return (drop) => {
    unfollow()
    stop(drop)
  }
}

let running: Insights | null = null
const listeners = new Set<(state: InsightsState) => void>()

/** The Insights of this worfy; null without the address of a server. */
export const appInsights = (): Insights | null => running

/** Hears each state after a change; for the windows (src/main/ipc/insights.ts). */
export function onInsightsChange(listener: (state: InsightsState) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const fixedListeners = new Set<() => void>()

/** Hears that the server has answered: which errors are fixed may be another answer now; for the windows. */
export function onFixedChange(listener: () => void): () => void {
  fixedListeners.add(listener)
  return () => void fixedListeners.delete(listener)
}

/** The version of this build. */
export const versionHere = (): string => bundledHarnessVersion() ?? app.getVersion()

/** The address of the server for this build; null without one. */
export const addressHere = (): URL | null | Promise<URL | null> => findAddress({ packaged: app.isPackaged, version: versionHere() }, process.env, async () => (await agentEnv()).env)

/** Starts the count and the sending of worfy's errors when there is an address to send them to; answers their end. */
export function startInsights(): () => void {
  const version = versionHere()
  let end = (): void => undefined
  let ended = false

  const begin = (address: URL | null): void => {
    if (address === null || ended) return
    const folder = join(dataRoot(), 'insights')
    const about = appOfReport(version)
    const settings = appSettingsStore()
    const names = namesHere(about)
    const cleaner = async (): Promise<Cleaner> => new Cleaner(await names.read(), app.getAppPath())
    // The fake agent answers no such question.
    const written = (): void => void insights.send()
    const causes = process.env.WORFY_AGENT === 'fake' ? null : appCauses({ folder, version, app: () => about, cleaner, written })
    const insights = new Insights({
      folder,
      address,
      version,
      platform: about.platform,
      build: about.build === null ? version : String(about.build),
      isOn: () => insightsOf(settings.get()),
      setOn: (on) => void settings.set({ insights: on }),
      cleaner,
      ...(causes === null ? {} : { causes }),
      // An earlier worfy may have written one into a Report that still waits.
      withoutConnectors: (report) => withoutConnectorNames(report, connectorNames()),
      count: () => countHere(folder, about, names, () => insights.wantContext(), causes),
      changed: () => listeners.forEach((listener) => listener(insights.state())),
      buildNumber: about.build,
      fixedChanged: () => fixedListeners.forEach((listener) => listener()),
    })
    let on = insightsOf(settings.get())
    const follow = (): void => {
      if (on === insightsOf(settings.get())) return
      on = !on
      insights.update()
    }
    settings.on('changed', follow)
    running = insights
    end = () => {
      settings.off('changed', follow)
      insights.stop()
      running = null
    }
    insights.start()
  }

  const address = addressHere()
  if (address instanceof Promise) address.then(begin).catch((error: unknown) => console.error('[insights] the count of errors did not start', error))
  else begin(address)
  return () => {
    ended = true
    end()
  }
}
