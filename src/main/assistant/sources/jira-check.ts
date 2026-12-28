// The run of the Jira check (worfy-polish ticket 564): every connected claude.ai connector of Jira, and in each every site
// it gives, one after another — one call per site, with its own turns, its own `since` and its own failure
// (./jira-sites.ts). What one site fails on holds no other: the run succeeds when any site was read, and the site that
// was not is read from its own mark at the next run.
//
// - The sites of a connector are known only through it. A connector worfy does not know yet gets one small call that
//   reads the list; after that each call for a site reads it again on its way, so a new site is seen without a call more.
//   A connector whose sites are all off gets no call, so a new site there is not seen either. The list is what the
//   tool answered, never the words of the model.
// - A call is told one site and may ask no other (siteGuard); an entry that links to another host is refused.
// - Each site has a fair part of the time a run has, so a call that hangs leaves the others theirs.
// - A site that keeps failing is asked less often while others can be read: the whole check then backs off for none of
//   them (scheduler.ts), and each try is paid. The person's Check now asks every site.
// - A connector that waits for its sign-in, or that Claude Code does not list, fails the run only when nothing else was read.
import { backedOffInterval, BACKOFF_AFTER_FAILURES, CHECK_RUN_TIMEOUT_MS, CheckFailure, type CheckRun } from '../schedule/scheduler'
import { errorKind } from '../schedule/error-kind'
import { readToolsOf, statusText, type Connector } from '../../vendors/claude/connector-check'
import { checkFails, CONNECT_IT, listedConnectors, paidCall, readSource, type SourceCheckDeps } from './connector-check'
import { isJiraConnector, JIRA_SITES_TOOL, jiraRecipe, jiraSitesIn, siteName, type JiraSiteInfo } from './jira'
import type { JiraSites } from './jira-sites'

/** How long all calls of one run may take: it ends before the scheduler gives it up. */
export const JIRA_RUN_MS = CHECK_RUN_TIMEOUT_MS - 60_000

const SITES_TASK = `Call ${JIRA_SITES_TOOL} once, then answer with done true. Report nothing else.`
const SITES_ANSWER = Object.freeze({ type: 'object', properties: { done: { type: 'boolean' } }, required: ['done'], additionalProperties: false })

export interface JiraCheckDeps extends SourceCheckDeps {
  sites: JiraSites
  /** Tells the person of sites the Assistant checks from now on; `first`: there was none before. */
  tellSites(names: readonly string[], first: boolean): void
  /** JIRA_RUN_MS when absent. */
  runMs?: number
}

export function jiraCheckRun(deps: JiraCheckDeps): CheckRun {
  const { sites } = deps
  const fails = checkFails('jira', deps.log)
  /** `run` with a signal that ends it after `ms`; it fails then, whether it listens or not. */
  const inTime = async <T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const over = new Promise<never>((_done, reject) => {
      timer = setTimeout(() => {
        stop.abort()
        reject(new CheckFailure('the jira check: a call took too long', 'the call did not end in its time'))
      }, ms)
    })
    try {
      return await Promise.race([run(stop.signal), over])
    } finally {
      clearTimeout(timer)
    }
  }

  return async ({ since, now, intervalMs = 0, byPerson = false, held = () => false }) => {
    const holds = (): boolean => held(byPerson ? 'on-demand' : 'automatic')
    const { listed, own } = await listedConnectors(isJiraConnector, deps, fails)
    if (own.length === 0) return fails.fail(`Claude Code listed no claude.ai connector for it: check the network, or ${CONNECT_IT}`)
    const usable = own.filter((each) => each.status !== 'disabled')
    sites.begin(usable.map((each) => each.name), since)
    const connected = own.filter((each) => each.status === 'connected')
    const names = connected.map((each) => each.name)
    const notConnected = (each: Connector): string => `its connector ${own.length > 1 ? `${each.name} ` : ''}is ${statusText(each.status)}: ${CONNECT_IT}`
    for (const each of own) sites.noteConnector(each.name, each.status === 'connected' ? null : notConnected(each))
    for (const name of sites.connectors()) if (!own.some((each) => each.name === name)) sites.gone(name, `Claude Code did not list its connector ${name}: check the network, or ${CONNECT_IT}`)

    const until = Date.now() + (deps.runMs ?? JIRA_RUN_MS)
    let read = 0
    const failed: { name: string; reason: string }[] = []
    /** Whether the Limits ended the calls: what is left keeps its mark, and none of it counts as a failure. */
    let ended = false
    const waits = ({ failures = 0, triedAt = 0 }: { failures?: number | undefined; triedAt?: number | undefined }): boolean => !byPerson && failures >= BACKOFF_AFTER_FAILURES && now < triedAt + backedOffInterval('jira', intervalMs, failures)
    /** One try, its failure noted by `note`. */
    const attempt = async (name: string, left: number, run: (signal: AbortSignal) => Promise<void>, note: (reason: string) => void): Promise<void> => {
      try {
        await inTime(Math.max(0, until - Date.now()) / Math.max(1, left), run)
      } catch (error) {
        const reason = error instanceof CheckFailure ? error.reason : `the check stopped on an error (${errorKind(error)})`
        if (!(error instanceof CheckFailure)) deps.log(`[assistant] the jira check: ${error instanceof Error ? error.message : String(error)}`)
        failed.push({ name, reason })
        if (held('on-demand')) ended = true
        else note(reason)
      }
    }

    const unknown = connected.filter((each) => !sites.knows(each.name))
    for (const [index, connector] of unknown.entries()) {
      if (ended || holds()) {
        ended = true
        break
      }
      // With nothing else to read, the whole check backs off by itself.
      if (waits(sites.triesOf(connector.name)) && (unknown.length > 1 || sites.targets(names).length > 0)) continue
      const { name } = connector
      await attempt(
        name,
        unknown.length - index + sites.targets(names).length,
        async (signal) => sites.found(name, await sitesOf(connector, listed, signal)),
        (reason) => sites.failed({ connector: name }, reason, now),
      )
    }

    const done = new Set<string>()
    const every = sites.targets(names)
    const allWait = every.every(waits)
    // Asked again before each call: the person may turn a site off meanwhile, and a call may find a new one.
    const left = () => sites.targets(names).filter((each) => !done.has(each.id) && (allWait || !waits(each)))
    for (let next = left(); next[0] !== undefined && !ended && !holds() && Date.now() < until; next = left()) {
      const [site] = next
      done.add(site.id)
      const connector = connected.find((each) => each.name === site.connector)!
      await attempt(
        siteName(site),
        next.length,
        async (signal) => {
          const recipe = { ...jiraRecipe(site), keeps: () => sites.isOn(site.id) }
          const log = (line: string): void => deps.log(`${line} (${siteName(site)})`)
          const heard = (tool: string, text: string): void => {
            if (tool !== JIRA_SITES_TOOL) return
            try {
              sites.found(connector.name, jiraSitesIn(text) ?? [])
            } catch (error) {
              // The answer of the call is worth more than its list, which the next call reads again.
              log(`[assistant] the jira check: the list of the sites was not kept: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          const answer = await readSource(recipe, { ...deps, log }, { connector, listed, since: site.succeededAt, now, signal, heard })
          // Turned off while it was read: its items were left out, so its mark stays.
          if (sites.isOn(site.id)) sites.checked(site.id, Math.min(now, answer?.coveredUntil ?? now))
          read += 1
        },
        (reason) => sites.failed({ site: site.id }, reason, now),
      )
    }

    const news = sites.news()
    if (news !== null) {
      // Said first: an app that ends between the two tells it twice rather than never.
      try {
        deps.tellSites(news.names, news.first)
        news.told()
      } catch (error) {
        deps.log(`[assistant] the jira check: the new sites were not told of: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (read > 0) return undefined
    if (failed.length > 0) return fails.fail(failed.length === 1 ? failed[0]!.reason : failed.map(({ name, reason }) => `${name}: ${reason}`).join('; '))
    const waiting = usable.find((each) => each.status !== 'connected' && sites.wants(each.name)) ?? (usable.length === 0 ? own[0] : undefined)
    // Every site there is is off, or the Limits ended the calls: no failure, and each mark stays where it was.
    return waiting === undefined ? undefined : fails.fail(notConnected(waiting))
  }

  /** The Jira sites of `connector`, by one call that reads their list and nothing else. */
  async function sitesOf(connector: Connector, listed: readonly Connector[], signal: AbortSignal): Promise<JiraSiteInfo[]> {
    const readTools = readToolsOf(connector, [JIRA_SITES_TOOL])
    if (readTools.length === 0) return fails.fail('its connector has no tool that names its sites')
    const lists: (JiraSiteInfo[] | null)[] = []
    const others = listed.filter((each) => each !== connector).map((each) => each.name)
    await paidCall('jira', { connector, others, readTools, outputSchema: { ...SITES_ANSWER }, signal, heard: (_tool, text) => void lists.push(jiraSitesIn(text)) }, SITES_TASK, deps, fails)
    const found = lists.findLast((each) => each !== null)
    if (found === undefined || found === null) return fails.fail(lists.length === 0 ? 'the call did not read the list of its sites' : 'the list of its sites is not in a form worfy knows')
    return found.length === 0 ? fails.fail('its connector gives no Jira site') : found
  }
}
