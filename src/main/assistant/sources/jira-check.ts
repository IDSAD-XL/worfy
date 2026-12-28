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
// - A site the call did not read is not checked, whatever the model answered: when the list heard in the call lacks the site,
//   or the search for the user's issues did not succeed, its mark stays and Settings say why. A site one connector lost is asked
//   through another that gives it, in the same run.
// - A site two connectors give is asked through each in turn, so the list of either is read again.
// - Each site has a fair part of the time a run has, so a call that hangs leaves the others theirs.
// - A site that keeps failing is asked less often while others can be read: the whole check then backs off for none of
//   them (scheduler.ts), and each try is paid. The person's Check now asks every site.
// - A connector that waits for its sign-in, or that Claude Code does not list, fails the run only when nothing else was read.
import { backedOffInterval, BACKOFF_AFTER_FAILURES, CHECK_RUN_TIMEOUT_MS, CheckFailure, type CheckRun } from '../schedule/scheduler'
import { errorKind } from '../schedule/error-kind'
import { readToolsOf, statusText, type Connector } from '../../vendors/claude/connector-check'
import { checkFails, CONNECT_IT, listedConnectors, paidCall, readSource, type SourceCheckDeps } from './connector-check'
import { isJiraConnector, isMainSearch, JIRA_SITES_TOOL, jiraRecipe, jiraSitesIn, siteName, type JiraSiteInfo } from './jira'
import { SITE_NOT_GIVEN, type JiraSites } from './jira-sites'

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
  /** When a site was last asked through a connector, by its name. */
  const asked = new Map<string, number>()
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
    const connected = own.filter((each) => each.status === 'connected')
    const names = connected.map((each) => each.name).sort((a, b) => (asked.get(a) ?? 0) - (asked.get(b) ?? 0))
    const notConnected = (each: Connector): string => `its connector ${own.length > 1 ? `${each.name} ` : ''}is ${statusText(each.status)}: ${CONNECT_IT}`
    // Of connectors that are all turned off nothing is written: the file begins with the first usable one, and takes the mark over then.
    if (usable.length === 0 && sites.connectors().length === 0) return fails.fail(notConnected(own[0]!))
    sites.begin(usable, since)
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
        if (held('on-demand')) return void (ended = true)
        try {
          note(reason)
        } catch (failure) {
          // A full disk holds no other site.
          deps.log(`[assistant] the jira check: a failure was not kept: ${failure instanceof Error ? failure.message : String(failure)}`)
        }
      }
    }

    const unknown = connected.filter((each) => !sites.knows(each.name))
    // With nothing else to read, the whole check backs off by itself.
    const allWait = [...unknown.map((each) => sites.triesOf(each.name)), ...sites.targets(names)].every(waits)
    for (const [index, connector] of unknown.entries()) {
      if (ended || holds()) {
        ended = true
        break
      }
      if (!allWait && waits(sites.triesOf(connector.name))) continue
      const { name } = connector
      await attempt(
        name,
        unknown.length - index + sites.targets(names).length,
        async (signal) => sites.found(name, await sitesOf(connector, listed, signal)),
        (reason) => sites.failed({ connector: name }, reason, now),
      )
    }

    const done = new Set<string>()
    /** The connectors whose list, heard in this run, lacks a site: `<site> <connector>`. */
    const lost = new Set<string>()
    const given = () => sites.targets(names, (connector, id) => lost.has(`${id} ${connector}`))
    // Asked again before each call: the person may turn a site off meanwhile, and a call may find a new one.
    const left = () => given().filter((each) => !done.has(each.id) && (allWait || !waits(each)))
    for (let next = left(); next[0] !== undefined && !ended && !holds() && Date.now() < until; next = left()) {
      const [site] = next
      done.add(site.id)
      const connector = connected.find((each) => each.name === site.connector)!
      asked.set(connector.name, now)
      await attempt(
        siteName(site),
        next.length,
        async (signal) => {
          let list: JiraSiteInfo[] | null = null
          let searched = false
          /** Why the answer says nothing of the site; null when it was read. */
          const unread = (): string | null => (list?.some((each) => each.id === site.id) === false ? SITE_NOT_GIVEN : searched ? null : 'the search for your issues did not succeed')
          const recipe = { ...jiraRecipe(site), keeps: () => sites.isOn(site.id) && unread() === null }
          const log = (line: string): void => deps.log(`${line} (${siteName(site)})`)
          const heard = (tool: string, text: string, input: Record<string, unknown>): void => {
            searched ||= isMainSearch(tool, input)
            if (tool !== JIRA_SITES_TOOL) return
            list = jiraSitesIn(text) ?? list
            try {
              sites.found(connector.name, list ?? [])
            } catch (error) {
              // The answer of the call is worth more than its list, which the next call reads again.
              log(`[assistant] the jira check: the list of the sites was not kept: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          const answer = await readSource(recipe, { ...deps, log }, { connector, listed, since: site.succeededAt, now, signal, heard })
          // Turned off while it was read: its items were left out, so its mark stays.
          if (sites.isOn(site.id)) {
            const why = unread()
            if (why === SITE_NOT_GIVEN) {
              lost.add(`${site.id} ${connector.name}`)
              // Another connector gives it: that one is asked next, and nothing failed.
              if (given().some((each) => each.id === site.id)) return void done.delete(site.id)
            }
            if (why !== null) fails.fail(why)
            sites.checked(site.id, Math.min(now, answer?.coveredUntil ?? now))
          }
          read += 1
        },
        (reason) => sites.failed({ site: site.id }, reason, now),
      )
    }

    try {
      const news = sites.news()
      // Said first: an app that ends between the two tells it twice rather than never.
      if (news !== null) deps.tellSites(news.names, news.first)
      news?.told()
    } catch (error) {
      deps.log(`[assistant] the jira check: the new sites were not told of: ${error instanceof Error ? error.message : String(error)}`)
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
