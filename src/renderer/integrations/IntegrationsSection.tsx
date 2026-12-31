// Project settings → Integrations (worfy-integrations ticket 08; spec, the user's path through the screens, 1–3 and
// 5–10; ADR-0111): the group «worfy integrations» — a row per Integration the Project has an entry for, with its
// status, the price of its tools after the Project's filter (cost.ts), the Tools filter, «Enabled in this Project»,
// «Available to Autopilot» and the menu «…» — and the group «From Claude Code» (ClaudeServers.tsx). The look is the
// prototype Card of ticket 02.
//
// What is asked of main: integrations.list and integrations.status once, then integrations.tools for each enabled
// row that has its secrets (nothing is asked after a failed list). Every change goes to main at once — there is no
// Save here — and the row shows main's answer.
//
// A Linked machine (spec, decided without the owner, 3; ADR-0111, 8): with read-only access the list and the statuses
// show and nothing can be changed; with full access the ticks, the filter and Rename work, while Add integration, a
// token, Sign out and Remove — the `local` channels — are off with «on the Project's machine only».
//
// worfy-integrations ticket 09: an Integration that signs in with OAuth has Sign in on its row while it needs one, and
// Re-sign in in «…» — integrations.signIn, whose page opens on the Project's Machine, so a Linked machine with full
// access may press it too; the row reads checking meanwhile, then the site of the sign-in and the tools. A sign-in that
// failed or was cancelled puts back what the row showed before it, unless main says it cost the kept sign-in
// (worfy-polish ticket 356).
//
// worfy-polish ticket 364: both open the person's default browser, and while it goes on the row says where to finish it,
// with Open again, Use a worfy window and Cancel (SignInLines.tsx); «Sign in in a worfy window» stands in «…» too, for a
// second account of the same service. Why one failed stands in its row. A sign-in that main says goes on (`signingIn`),
// started before this screen opened or on another Machine, is followed the same way.
//
// worfy-polish ticket 376: on a Linked machine a check of the tools that outlasts the link's 30 seconds is asked again,
// up to the check's own limit, and an answer the link lost is not told as the service's. When the Machine comes back, the
// section reads where everything stands again.
//
// worfy-mcp-accounts ticket 01: each row has «On in» and «Accounts» (IntegrationReach), which a Linked machine with full
// access changes too. An Integration «On in: all» stands here without the Project turning it on, its tick «Off here»;
// one the Project's account is not allowed for says so: «Off: not allowed for "Personal"».
//
// worfy-polish ticket 564: under the rows stands the Jira site of the Project, with its choice (../jira/SiteChoice.tsx).
// A Linked machine's window has no such line: the channels `jira.*` reach its own Machine alone.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { serviceEntry } from '../../shared/integrations/plugin-catalogue'
import {
  INTEGRATION_AUTOPILOT_HINT,
  integrationAccounts,
  integrationOnIn,
  type Integration,
  type IntegrationAccounts,
  type IntegrationOnIn,
  type IntegrationStatus,
  type IntegrationTools,
  type ProjectIntegration,
} from '../../shared/integrations/types'
import type { IpcResult } from '../../shared/ipc/channels'
import { TOOLS_CHECK_MS, type IntegrationAccountChoice, type IntegrationListItem, type IntegrationToolInfo, type MachineIntegration, type SignInVia } from '../../shared/ipc/integrations'
import { LINK_NO_ANSWER } from '../../shared/ipc/linked'
import { VENDOR_LABELS, type VendorId } from '../../shared/vendors/vendor'
import { invoke, invokeOn, windowMachine } from '../ipc'
import { ProjectSite } from '../jira/SiteChoice'
import { useMachineName } from '../machines/useMachines'
import { useLinked } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { Checkbox } from '../theme/kit/Checkbox'
import { Menu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../theme/kit/Menu'
import { SpinnerWords } from '../theme/kit/Spinner'
import { Select, SelectChevron, type SelectOption } from '../theme/Select'
import { AddIntegrationDialog } from './AddIntegrationDialog'
import { ClaudeServers } from './ClaudeServers'
import { costText, filtered, filterName, hasReadOnlyHints, costOf, tokensText } from './cost'
import { ChooseToolsDialog, RemoveDialog, RenameDialog, TokenDialog } from './dialogs'
import { ACCOUNTS_HINT, accountsHintNeeded, accountsShown, checksToken, nextAccounts, notAllowedText, offForEveryVendor, secretFields, usesToken } from './model'
import { integrationReason, useSignIns, type SignInOutcome } from './sign-in'
import { SignInLines } from './SignInLines'
import './integrations.css'

export const ONLY_ON_PROJECT_MACHINE = "On the Project's machine only: a token never crosses the link."

export interface IntegrationsSectionProps {
  project: { id: string; name: string; path?: string }
  /** As ProjectSettingsProps.machine: undefined — the window's Machine, null — this one, an id — a Linked machine. */
  machine?: string | null
  /** Why the Project of a Linked machine is shared read-only; null with full access. */
  readOnly: string | null
}

/** What integrations.tools answered for a row, or that it is being asked; `unanswered` — the call failed, and the error is not the service's. */
type ToolsAnswer = { state: 'checking' } | { state: 'known'; status: IntegrationStatus; tools: IntegrationToolInfo[] | null; hidden: string[]; unanswered?: boolean }

/** The dialog open over the section. */
type Open =
  { kind: 'add'; service?: string } | { kind: 'rename'; id: string } | { kind: 'remove'; id: string; projects: string[] } | { kind: 'choose'; id: string } | { kind: 'token'; id: string } | null

/** The text of a status on its flag. */
const STATUS_TEXT: Record<IntegrationStatus['state'], string> = { 'signed-in': 'Signed in', 'needs-sign-in': 'Sign-in needed', error: 'Error', checking: 'Checking' }

/** The flag of a row while its sign-in goes on. */
const SIGNING_IN = 'Signing in'

/** The host of an http Integration, the command of a stdio one: where it is when the sign-in names no site. */
function whereOf(integration: Integration): string {
  const { transport } = integration
  if (transport.kind === 'stdio') return `stdio · ${[transport.command, ...transport.args].join(' ')}`
  try {
    return new URL(transport.url).host
  } catch {
    return transport.url
  }
}

/** The line under the label: the site and the account when signed in, else why not. */
function subLine(integration: Integration, status: IntegrationStatus, unanswered: boolean): string {
  switch (status.state) {
    case 'signed-in':
      return [integration.signIn?.site ?? whereOf(integration), integration.signIn?.account].filter((part): part is string => part !== null && part !== undefined && part !== '').join(' · ')
    case 'needs-sign-in':
      return 'Sign-in needed. Sessions get «Sign-in needed» from its tools.'
    case 'error':
      return unanswered ? status.message : `${whereOf(integration)} answered: ${status.message}`
    case 'checking':
      return 'Checking — initialize, tools/list…'
  }
}

export interface IntegrationReachProps {
  integration: Integration
  /** The Machine's Vendor accounts. */
  accounts: readonly IntegrationAccountChoice[]
  /** The value of a line «Used in» over the others (Settings → Integrations). */
  usedIn?: ReactNode
  disabled: boolean
  onOnIn: (onIn: IntegrationOnIn) => void
  onAccounts: (vendor: VendorId, accounts: IntegrationAccounts) => void
}

/** The two answers of «On in». */
const ON_IN_OPTIONS: readonly SelectOption<IntegrationOnIn>[] = [
  { value: 'projects', label: 'Projects that turn it on' },
  { value: 'all', label: 'All Projects' },
]

/**
 * «On in» and «Accounts» of an Integration (worfy-mcp-accounts ticket 01): a choice of the Projects it is on in, and a
 * line per Vendor — All, or the accounts ticked. Settings → Integrations and a Project's Integrations show the same:
 * lines «name — value» with one left edge for the names and one for the values, under the row's head (worfy-polish
 * ticket 363). A Vendor with nothing to choose has no line (accountsShown).
 */
export function IntegrationReach({ integration, accounts, usedIn, disabled, onOnIn, onAccounts }: IntegrationReachProps) {
  const label = integration.label
  const vendors = accountsShown(integration, accounts)
  const lines = useRef<HTMLDivElement>(null)
  /** The Vendor whose line has the focus. */
  const focusIn = useRef<VendorId | null>(null)
  // All ticked may take the Vendor's line away, and the focus with it: it goes to «On in» of the same row.
  useLayoutEffect(() => {
    if (focusIn.current === null || vendors.includes(focusIn.current)) return
    focusIn.current = null
    lines.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
  }, [vendors])
  return (
    <div ref={lines} className="w-int__reach" data-testid="integration-reach">
      {usedIn === undefined ? null : (
        <>
          <span className="w-int__reach-name">Used in</span>
          {usedIn}
        </>
      )}
      <span className="w-int__reach-name">On in</span>
      <Select
        className="w-int__on-in"
        value={integrationOnIn(integration)}
        options={ON_IN_OPTIONS}
        disabled={disabled}
        aria-label={`On in: ${label}`}
        onChange={onOnIn}
        data-testid="integration-on-in"
      />
      {vendors.length === 0 ? null : (
        <>
          <span className="w-int__reach-name">Accounts</span>
          <div className="w-int__accounts">
            {vendors.map((vendor) => {
              const ofVendor = accounts.filter((account) => account.vendor === vendor)
              const allowed = integrationAccounts(integration, vendor)
              const ids = ofVendor.map((account) => account.id)
              return (
                <div
                  key={vendor}
                  className="w-int__vendor"
                  role="group"
                  aria-label={`${VENDOR_LABELS[vendor]} accounts: ${label}`}
                  data-testid={`integration-accounts-${vendor}`}
                  onFocus={() => (focusIn.current = vendor)}
                  onBlur={() => (focusIn.current = null)}
                >
                  <span className="w-int__reach-name">{VENDOR_LABELS[vendor]}</span>
                  <span className="w-int__ticks">
                    <Checkbox
                      checked={allowed === 'all'}
                      disabled={disabled}
                      aria-label={`${VENDOR_LABELS[vendor]}, all accounts: ${label}`}
                      onCheckedChange={(all) => onAccounts(vendor, nextAccounts(allowed, ids, { all }))}
                    >
                      All
                    </Checkbox>
                    {ofVendor.map((account) => (
                      <Checkbox
                        key={account.id}
                        checked={allowed === 'all' || allowed.includes(account.id)}
                        disabled={disabled || allowed === 'all'}
                        aria-label={`${VENDOR_LABELS[vendor]}, ${account.label}: ${label}`}
                        onCheckedChange={(on) => onAccounts(vendor, nextAccounts(allowed, ids, { account: account.id, on }))}
                      >
                        {account.label}
                      </Checkbox>
                    ))}
                  </span>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Tells the section whether Linked machine `machine` is there, at each change, and whether it is back: online after it was
 * away, or over a new connection.
 */
function LinkWatch({ machine, onLink }: { machine: string; onLink: (online: boolean, back: boolean) => void }) {
  const now = useLinked()?.machines.find((each) => each.id === machine)
  const known = useRef<{ online: boolean; epoch: number } | null>(null)
  const latest = useRef(onLink)
  useEffect(() => {
    latest.current = onLink
  })
  const online = now?.online
  const epoch = now?.epoch
  useEffect(() => {
    if (online === undefined || epoch === undefined) return
    const was = known.current
    known.current = { online, epoch }
    latest.current(online, was !== null && online && (!was.online || was.epoch !== epoch))
  }, [online, epoch])
  return null
}

export function IntegrationsSection({ project, machine, readOnly }: IntegrationsSectionProps) {
  const call = useMemo<typeof invoke>(() => (machine === undefined ? invoke : (channel, ...args) => invokeOn(machine, channel, ...args)), [machine])
  const target = machine === undefined ? windowMachine() : machine
  const remote = target !== null
  const machineName = useMachineName(target)
  /** The Machine a sign-in's page opens on, when it is not this one. */
  const elsewhere = remote ? (machineName ?? "the Project's Machine") : null
  /** The Machine that keeps these Integrations, in the words of a hint (worfy-polish ticket 491). */
  const keptOn = elsewhere ?? 'this Machine'
  /** The Machine is there, as the link has it now. */
  const there = useRef(true)
  const reachable = useCallback(() => there.current, [])
  const signIns = useSignIns(call, reachable)
  const locked = readOnly !== null
  const [items, setItems] = useState<IntegrationListItem[]>()
  const [accounts, setAccounts] = useState<IntegrationAccountChoice[]>([])
  /** The reads of the list after «On in» or «Accounts», counted: an older answer never replaces a newer one. */
  const rereads = useRef(0)
  const [statuses, setStatuses] = useState<Record<string, IntegrationStatus>>({})
  /**
   * The Integrations at «Sign-in needed» with something of a sign-in kept: what Sign out erases (worfy-polish ticket 330),
   * and a token Test can ask about (ticket 356).
   */
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const [tools, setTools] = useState<Record<string, ToolsAnswer>>({})
  const [machineItems, setMachineItems] = useState<MachineIntegration[]>([])
  const [failure, setFailure] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const [open, setOpen] = useState<Open>(null)
  const [menu, setMenu] = useState<{ kind: 'filter' | 'more'; id: string } | null>(null)

  /** What main said is kept of Integration `id` at «Sign-in needed». */
  const noteKept = useCallback((id: string, isKept: boolean | undefined): void => {
    setKept((was) => new Set(isKept === true ? [...was, id] : [...was].filter((each) => each !== id)))
  }, [])

  /** The section is on the screen. */
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])

  /** The questions for the tools of each Integration, counted: an older answer never replaces a newer one. */
  const tests = useRef(new Map<string, number>())
  /** Asks the service for the tools of Integration `id` (Test, and the count of every enabled row). */
  const test = useCallback(
    async (id: string): Promise<void> => {
      const number = (tests.current.get(id) ?? 0) + 1
      tests.current.set(id, number)
      setTools((was) => ({ ...was, [id]: { state: 'checking' } }))
      const asked = Date.now()
      let result = await call('integrations.tools', { projectId: project.id, id })
      // The link stopped waiting before the check did: asked again, it joins the one under way there (IntegrationProxy.serviceToolsOf).
      while (!result.ok && LINK_NO_ANSWER.test(result.error) && shown.current && tests.current.get(id) === number && Date.now() - asked < TOOLS_CHECK_MS) result = await call('integrations.tools', { projectId: project.id, id })
      if (tests.current.get(id) !== number) return
      const answer: ToolsAnswer = result.ok
        ? { state: 'known', ...result.value }
        : { state: 'known', status: { state: 'error', message: integrationReason('integrations.tools', result.error) }, tools: null, hidden: [], unanswered: true }
      setTools((was) => ({ ...was, [id]: answer }))
      if (result.ok && result.value.status.state === 'needs-sign-in') noteKept(id, result.value.kept)
    },
    [call, project.id, noteKept],
  )

  // Read again after Add integration, however its window closed, and Remove: a new generation runs the effect below once more.
  const [generation, setGeneration] = useState(0)
  const reload = (): void => setGeneration((was) => was + 1)
  /** Add integration went away, whatever closed it: it may have added one by then (worfy-polish ticket 331). */
  const closeAdd = (): void => {
    setOpen(null)
    setTools({})
    reload()
  }

  /** The link to the Machine changed; once it is back, what the link cut short is read anew. */
  const linkChanged = (online: boolean, back: boolean): void => {
    there.current = online
    if (!back) return
    signIns.linkBack()
    setTools({})
    reload()
  }

  /** The sign-ins this section took over from one that main said goes on: their end is told in the row. */
  const followed = useRef(new Set<string>())
  /** Shows how the sign-in of `id` ended (settle below), through its latest version. */
  const settled = useRef<(id: string, outcome: SignInOutcome) => Promise<void>>(async () => undefined)
  const { goesOn, follow } = signIns
  const followSignIn = useCallback(
    (id: string, via: SignInVia): void => {
      if (goesOn(id)) return
      followed.current.add(id)
      void follow(project.id, id, via).then((outcome) => settled.current(id, outcome))
    },
    [goesOn, follow, project.id],
  )

  useEffect(() => {
    let active = true
    void Promise.all([call('integrations.list', { projectId: project.id }), call('integrations.status', { projectId: project.id })]).then(async ([list, status]) => {
      if (!active) return
      if (!list.ok || !status.ok) {
        // Nothing is asked of a service after a failed read.
        setFailure(list.ok ? (status.ok ? undefined : integrationReason('integrations.status', status.error)) : integrationReason('integrations.list', list.error))
        return
      }
      setFailure(undefined)
      setItems(list.value.items)
      setAccounts(list.value.accounts ?? [])
      const known = Object.fromEntries(status.value.statuses.map((each) => [each.id, each.status]))
      setStatuses(known)
      setKept(new Set(status.value.statuses.flatMap((each) => (each.kept === true ? [each.id] : []))))
      // The Machine's view (used in N Projects) is local: a Linked machine's window does without it.
      if (!remote) {
        const all = await invoke('integrations.machine')
        if (active && all.ok) setMachineItems(all.value.items)
      }
      if (!active) return
      for (const each of status.value.statuses) if (each.signingIn !== undefined) followSignIn(each.id, each.signingIn)
      for (const item of list.value.items) {
        if (item.project?.enabled !== true) continue
        if (known[item.integration.id]?.state === 'needs-sign-in') continue
        void test(item.integration.id)
      }
    })
    return () => {
      active = false
    }
  }, [call, project.id, remote, test, followSignIn, generation])

  /** Integration `id` is not signed in: what the service said of its tools goes, and an answer still on its way with it. */
  const dropTools = (id: string): void => {
    tests.current.set(id, (tests.current.get(id) ?? 0) + 1)
    setTools((was) => Object.fromEntries(Object.entries(was).filter(([key]) => key !== id)))
  }

  /** A change of the Project's entry, shown when main took it. */
  const change = async (id: string, channel: string, apply: () => Promise<IpcResult<{ project: ProjectIntegration }>>): Promise<void> => {
    const result = await apply()
    if (!result.ok) {
      setProblem(integrationReason(channel, result.error))
      return
    }
    setProblem(undefined)
    setItems((was) => was?.map((item) => (item.integration.id === id ? { ...item, project: result.value.project } : item)))
    if (result.value.project.enabled && tools[id] === undefined && statuses[id]?.state !== 'needs-sign-in') void test(id)
  }
  const setEnabled = (id: string, enabled: boolean): Promise<void> => change(id, 'integrations.setEnabled', () => call('integrations.setEnabled', { projectId: project.id, id, enabled }))
  const setAutopilot = (id: string, autopilot: boolean): Promise<void> => change(id, 'integrations.setAutopilot', () => call('integrations.setAutopilot', { projectId: project.id, id, autopilot }))
  const setFilter = (id: string, filter: IntegrationTools): Promise<void> => change(id, 'integrations.setTools', () => call('integrations.setTools', { projectId: project.id, id, tools: filter }))

  /**
   * A change of «On in» or «Accounts» (worfy-mcp-accounts ticket 01), shown when main took it. The Project's entry and the
   * accounts it is not allowed for follow from both, so the list is read again; a failed read keeps main's answer alone.
   */
  const changeIntegration = async (id: string, channel: string, apply: () => Promise<IpcResult<{ integration: Integration }>>): Promise<void> => {
    const result = await apply()
    if (!result.ok) return setProblem(integrationReason(channel, result.error))
    setProblem(undefined)
    setItems((was) => was?.map((item) => (item.integration.id === id ? { ...item, integration: result.value.integration } : item)))
    // Two changes in a row: only the read of the last one is shown, whichever answer comes first.
    const read = ++rereads.current
    const list = await call('integrations.list', { projectId: project.id })
    if (!list.ok || read !== rereads.current) return
    setItems(list.value.items)
    setAccounts(list.value.accounts ?? [])
    const now = list.value.items.find((item) => item.integration.id === id)
    if (now?.project?.enabled === true && tools[id] === undefined && statuses[id]?.state !== 'needs-sign-in') void test(id)
  }
  const setOnIn = (id: string, onIn: IntegrationOnIn): Promise<void> => changeIntegration(id, 'integrations.setOnIn', () => call('integrations.setOnIn', { projectId: project.id, id, onIn }))
  const setAccountsOf = (id: string, vendor: VendorId, allowed: IntegrationAccounts): Promise<void> =>
    changeIntegration(id, 'integrations.setAccounts', () => call('integrations.setAccounts', { projectId: project.id, id, vendor, accounts: allowed }))

  /** After the sign-in of Integration `id`: its tools are asked, or, when it failed or was cancelled, the row is as before it. */
  const settle = async (id: string, outcome: SignInOutcome): Promise<void> => {
    if (outcome.state === 'signed-in') {
      setItems((was) => was?.map((item) => (item.integration.id === id ? { ...item, integration: { ...item.integration, signIn: outcome.signIn } } : item)))
      setStatuses((was) => ({ ...was, [id]: { state: 'signed-in' } }))
      void test(id)
      return
    }
    // A code the service refused costs the tokens kept before: main says whether they are still there.
    const read = await call('integrations.status', { projectId: project.id })
    const now = read.ok ? read.value.statuses.find((each) => each.id === id) : undefined
    if (now === undefined) return
    setStatuses((was) => ({ ...was, [id]: now.status }))
    noteKept(id, now.kept)
    if (now.status.state === 'needs-sign-in') dropTools(id)
    // Ended by another screen that chose another way: that one goes on.
    if (now.signingIn !== undefined && shown.current) followSignIn(id, now.signingIn)
  }
  useEffect(() => {
    settled.current = settle
  })

  /** OAuth sign-in of Integration `id` (ticket 09), in the default browser unless a worfy window was chosen (worfy-polish ticket 364). */
  const signIn = async (id: string, via: SignInVia = 'browser'): Promise<void> => settle(id, await signIns.signIn(project.id, id, via))
  const signOut = async (id: string): Promise<void> => {
    const result = await signIns.signOut(id, () => invoke('integrations.signOut', { id }))
    if (!result.ok) return setProblem(integrationReason('integrations.signOut', result.error))
    setStatuses((was) => ({ ...was, [id]: result.value.status }))
    noteKept(id, false)
    dropTools(id)
  }

  const remove = async (id: string, confirmed: boolean): Promise<void> => {
    const result = await invoke('integrations.remove', { projectId: project.id, id, confirmed })
    if (!result.ok) return setProblem(integrationReason('integrations.remove', result.error))
    if (result.value.status === 'confirm') {
      setOpen({ kind: 'remove', id, projects: result.value.projects })
      return
    }
    setOpen(null)
    reload()
  }

  const rows = (items ?? []).filter((item): item is IntegrationListItem & { project: ProjectIntegration } => item.project !== null)
  const statusOf = (id: string): IntegrationStatus => {
    const answer = tools[id]
    if (signIns.running[id] !== undefined || answer?.state === 'checking') return { state: 'checking' }
    if (answer?.state === 'known') return answer.status
    return statuses[id] ?? { state: 'checking' }
  }
  const toolsOf = (id: string): IntegrationToolInfo[] | null => {
    const answer = tools[id]
    return answer?.state === 'known' ? answer.tools : null
  }
  const usedIn = (id: string): string[] =>
    machineItems
      .find((each) => each.integration.id === id)
      ?.projects.filter((each) => each.enabled)
      .map((each) => each.name) ?? []
  /** The Integrations «Jira and Confluence» that are on here: the Project's Jira site is read through one of them. */
  const jiraOn = rows.flatMap(({ integration, project: entry }) => (integration.service === 'atlassian' && entry.enabled ? [integration.id] : [])).join(' ')
  const openOf = (id: string): (IntegrationListItem & { project: ProjectIntegration }) | undefined => rows.find((row) => row.integration.id === id)

  return (
    <section className="w-int" aria-label="Integrations" data-testid="integrations-section">
      {target === null ? null : <LinkWatch machine={target} onLink={linkChanged} />}
      <p className="w-int__lead">
        Integrations are accounts worfy signs in to for you — one per service and account, kept on {keptOn}. Sessions of <span className="w-mono">{project.name}</span> get the ones turned on here
        as MCP servers; Claude Code and Codex never see the sign-in.
      </p>
      <section className="w-int__group" aria-label="worfy integrations" data-testid="integrations-worfy">
        <div className="w-int__ghead">
          <h3>worfy integrations</h3>
          <span className="w-int__count">{rows.length}</span>
          <span className="w-int__spacer" />
          <Button
            variant="primary"
            disabled={locked || remote || items === undefined}
            title={remote ? ONLY_ON_PROJECT_MACHINE : undefined}
            onClick={() => setOpen({ kind: 'add' })}
            data-testid="integrations-add"
          >
            Add integration
          </Button>
        </div>
        {remote && !locked ? <p className="w-int__note">Add integration and tokens: {ONLY_ON_PROJECT_MACHINE}</p> : null}
        {failure !== undefined ? (
          <p role="alert" className="w-int__error" data-testid="integrations-failure">
            Integrations could not be read: {failure}
          </p>
        ) : items === undefined ? (
          <p className="w-int__note">
            <SpinnerWords>Loading…</SpinnerWords>
          </p>
        ) : rows.length === 0 ? (
          <div className="w-int__empty" data-testid="integrations-empty">
            <b>No Integrations in {project.name} yet</b>
            <span>Add Jira, Linear, Notion… An account already on {keptOn} turns on here with one click, without a second sign-in.</span>
          </div>
        ) : (
          <>
            {accountsHintNeeded(accounts) ? (
              <p className="w-int__note" data-testid="integration-accounts-hint">
                {ACCOUNTS_HINT}
              </p>
            ) : null}
            <ul className="w-int__rows w-int__rows--worfy">
              {rows.map(({ integration, project: entry, blocked = [] }) => {
                const id = integration.id
                const status = statusOf(id)
                const signingIn = signIns.running[id] !== undefined
                const answer = tools[id]
                const list = toolsOf(id)
                const hints = list !== null && hasReadOnlyHints(list)
                const service = serviceEntry(integration.service)?.name ?? integration.service
                const others = usedIn(id).filter((name) => name !== project.name)
                // «On in: all» (worfy-mcp-accounts ticket 01): on here unless turned off here; «Accounts» is stronger still.
                const everywhere = integrationOnIn(integration) === 'all'
                const notAllowed = notAllowedText(blocked)
                const on = entry.enabled && !offForEveryVendor(blocked)
                return (
                  <li key={id} className={`w-int__row${on ? '' : ' w-int__row--off'}`} data-testid="integration-row" data-id={id} data-status={status.state}>
                    <span className={`w-int__dot w-int__dot--${on ? status.state : 'off'}`} role="img" aria-label={on ? (signingIn ? SIGNING_IN : STATUS_TEXT[status.state]) : 'Off in this Project'} />
                    <div className="w-int__main">
                      <div className="w-int__title">
                        <span className="w-int__label">{integration.label}</span>
                        <span className={`w-int__flag w-int__flag--${status.state}`} data-testid="integration-status">
                          {signingIn ? SIGNING_IN : STATUS_TEXT[status.state]}
                        </span>
                        {entry.enabled ? null : <span className="w-int__flag w-int__flag--off">Off in this Project</span>}
                        {everywhere ? (
                          <span className="w-int__flag" data-testid="integration-on-in-all">
                            On in all Projects
                          </span>
                        ) : null}
                        {notAllowed === null ? null : (
                          <span className="w-int__flag w-int__flag--off" data-testid="integration-not-allowed">
                            {notAllowed}
                          </span>
                        )}
                      </div>
                      <div className={`w-int__sub${status.state === 'error' || status.state === 'needs-sign-in' ? ' w-int__sub--bad' : ''}`} data-testid="integration-sub">
                        {service} · {signingIn ? whereOf(integration) : subLine(integration, status, answer?.state === 'known' && answer.unanswered === true)}
                      </div>
                      {others.length > 0 ? <div className="w-int__sub">Also used in {others.join(', ')}</div> : null}
                    </div>
                    <span className="w-int__cost" data-testid="integration-cost" title="Counted after this Project's Tools filter: what its Sessions get in every request to the model.">
                      {status.state === 'checking' && !signingIn ? 'counting…' : list === null ? '—' : costText(list, entry.tools)}
                    </span>
                    {status.state === 'needs-sign-in' ? (
                      integration.auth === 'oauth' ? (
                        <Button disabled={locked} title={`Opens the service’s sign-in page in ${elsewhere === null ? 'your default browser' : `the default browser of ${elsewhere}`}.`} onClick={() => void signIn(id)} data-testid="integration-sign-in">
                          Sign in
                        </Button>
                      ) : (
                        <Button
                          disabled={locked || remote || !usesToken(integration)}
                          title={remote ? ONLY_ON_PROJECT_MACHINE : usesToken(integration) ? undefined : 'This Integration has no sign-in worfy can do.'}
                          onClick={() => setOpen({ kind: 'token', id })}
                          data-testid="integration-sign-in"
                        >
                          Sign in
                        </Button>
                      )
                    ) : (
                      <Menu
                        open={menu?.kind === 'filter' && menu.id === id}
                        onOpenChange={(next) => setMenu(next ? { kind: 'filter', id } : null)}
                        label={`Tools of ${integration.label}`}
                        layer="dialogMenu"
                        trigger={
                          <button type="button" className="w-select w-int__filter" disabled={locked} aria-label={`Tools of ${integration.label}: ${filterName(entry.tools)}`} data-testid="integration-filter">
                            <span className="w-select__value">{filterName(entry.tools)}</span>
                            <SelectChevron />
                          </button>
                        }
                      >
                        <MenuRadioGroup value={entry.tools === 'all' || entry.tools === 'read-only' ? entry.tools : 'chosen'}>
                          <MenuRadioItem value="all" closeOnClick onClick={() => void setFilter(id, 'all')} testId="integration-filter-all">
                            <span>All</span>
                            <span className="w-int__menu-right">{list === null ? '—' : `${list.length} · ${tokensText(costOf(list).tokens)}`}</span>
                          </MenuRadioItem>
                          <MenuRadioItem value="read-only" closeOnClick disabled={!hints} onClick={() => void setFilter(id, 'read-only')} testId="integration-filter-read-only">
                            <span>
                              Read only
                              {hints ? null : (
                                <span className="w-int__why" data-testid="integration-read-only-why">
                                  {list === null
                                    ? 'Known after the next successful check.'
                                    : `Not available: ${service} marks no tool read-only (no readOnlyHint), so worfy cannot tell reads from writes. Use Choose….`}
                                </span>
                              )}
                            </span>
                            <span className="w-int__menu-right">
                              {hints && list !== null ? `${filtered(list, 'read-only').length} · ${tokensText(costOf(filtered(list, 'read-only')).tokens)}` : '—'}
                            </span>
                          </MenuRadioItem>
                          <MenuRadioItem value="chosen" closeOnClick disabled={list === null} onClick={() => setOpen({ kind: 'choose', id })} testId="integration-filter-choose">
                            <span>Choose…</span>
                          </MenuRadioItem>
                        </MenuRadioGroup>
                      </Menu>
                    )}
                    {everywhere ? (
                      <Checkbox
                        checked={!entry.enabled}
                        disabled={locked}
                        title={`On in every Project of ${keptOn}: tick to turn it off in this one.`}
                        aria-label={`Off here: ${integration.label}`}
                        onCheckedChange={(off) => void setEnabled(id, !off)}
                      >
                        Off here
                      </Checkbox>
                    ) : (
                      <Checkbox checked={entry.enabled} disabled={locked} aria-label={`Enabled in this Project: ${integration.label}`} onCheckedChange={(enabled) => void setEnabled(id, enabled)}>
                        Enabled
                      </Checkbox>
                    )}
                    <Checkbox
                      checked={entry.autopilot}
                      disabled={locked}
                      title={INTEGRATION_AUTOPILOT_HINT}
                      aria-label={`Available to Autopilot: ${integration.label}`}
                      onCheckedChange={(autopilot) => void setAutopilot(id, autopilot)}
                    >
                      Autopilot
                    </Checkbox>
                    <Menu
                      open={menu?.kind === 'more' && menu.id === id}
                      onOpenChange={(next) => setMenu(next ? { kind: 'more', id } : null)}
                      label={`More for ${integration.label}`}
                      layer="dialogMenu"
                      align="end"
                      trigger={
                        <button type="button" className="w-int__more" aria-label={`More for ${integration.label}`} data-testid="integration-more">
                          …
                        </button>
                      }
                    >
                      <MenuItem disabled={!entry.enabled || (status.state === 'needs-sign-in' && !(checksToken(integration) && kept.has(id)))} onClick={() => void test(id)} testId="integration-test">
                        Test
                      </MenuItem>
                      <MenuItem disabled={locked} onClick={() => setOpen({ kind: 'rename', id })} testId="integration-rename">
                        Rename
                      </MenuItem>
                      {integration.auth === 'oauth' ? (
                        <MenuItem disabled={locked || statusOf(id).state === 'checking'} onClick={() => void signIn(id)} testId="integration-re-sign-in">
                          Re-sign in
                        </MenuItem>
                      ) : null}
                      {integration.auth === 'oauth' ? (
                        <MenuItem disabled={locked || statusOf(id).state === 'checking'} onClick={() => void signIn(id, 'window')} testId="integration-sign-in-window">
                          <span>
                            Sign in in a worfy window
                            <span className="w-int__why">For a second account of the same service: the window has cookies of its own.</span>
                          </span>
                        </MenuItem>
                      ) : null}
                      {secretFields(integration).length > 0 ? (
                        <MenuItem disabled={locked || remote} onClick={() => setOpen({ kind: 'token', id })} testId="integration-new-token">
                          New token…
                        </MenuItem>
                      ) : null}
                      <MenuItem disabled={locked || remote || (statuses[id]?.state === 'needs-sign-in' && !kept.has(id))} onClick={() => void signOut(id)} testId="integration-sign-out">
                        Sign out
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem disabled={locked} onClick={() => void setEnabled(id, !entry.enabled)} testId="integration-toggle">
                        {entry.enabled ? 'Disable in this Project' : 'Enable in this Project'}
                      </MenuItem>
                      <MenuItem disabled={locked || remote} onClick={() => void remove(id, false)} testId="integration-remove">
                        Remove from Machine…
                      </MenuItem>
                    </Menu>
                    <SignInLines id={id} signIns={signIns} machine={elsewhere} disabled={locked} onUseWindow={() => void signIn(id, 'window')} />
                    <IntegrationReach
                      integration={integration}
                      accounts={accounts}
                      disabled={locked}
                      onOnIn={(onIn) => void setOnIn(id, onIn)}
                      onAccounts={(vendor, allowed) => void setAccountsOf(id, vendor, allowed)}
                    />
                  </li>
                )
              })}
            </ul>
            {remote || jiraOn === '' ? null : <ProjectSite projectId={project.id} call={call} integrations={jiraOn} />}
          </>
        )}
        {problem !== undefined ? (
          <p role="alert" className="w-int__error" data-testid="integrations-problem">
            {problem}
          </p>
        ) : null}
      </section>

      {project.path === undefined || items === undefined ? null : (
        <ClaudeServers
          path={project.path}
          remote={remote}
          readOnly={locked}
          enabledServices={rows.filter((row) => row.project.enabled).map((row) => ({ service: row.integration.service, label: row.integration.label }))}
          onAddAsIntegration={(service) => setOpen({ kind: 'add', service })}
          call={call}
        />
      )}

      {open?.kind === 'add' ? (
        <AddIntegrationDialog
          project={project}
          items={items ?? []}
          machineItems={machineItems}
          service={open.service}
          call={call}
          onClose={closeAdd}
          onDone={closeAdd}
          onLate={(failed, id) => {
            // A sign-in the row has taken over tells its end there.
            if (failed !== null && (id === undefined || !followed.current.has(id))) setProblem(failed)
            reload()
          }}
        />
      ) : null}
      {open?.kind === 'rename' && openOf(open.id) !== undefined ? (
        <RenameDialog
          integration={openOf(open.id)!.integration}
          labels={(items ?? []).map((item) => item.integration.label)}
          onClose={() => setOpen(null)}
          onRename={async (label) => {
            const result = await call('integrations.rename', { projectId: project.id, id: open.id, label })
            if (!result.ok) return integrationReason('integrations.rename', result.error)
            setItems((was) => was?.map((item) => (item.integration.id === open.id ? { ...item, integration: result.value.integration } : item)))
            setOpen(null)
            return null
          }}
        />
      ) : null}
      {open?.kind === 'remove' && openOf(open.id) !== undefined ? (
        <RemoveDialog integration={openOf(open.id)!.integration} projects={open.projects} onClose={() => setOpen(null)} onRemove={() => void remove(open.id, true)} />
      ) : null}
      {open?.kind === 'choose' && openOf(open.id) !== undefined ? (
        <ChooseToolsDialog
          integration={openOf(open.id)!.integration}
          tools={toolsOf(open.id) ?? []}
          filter={openOf(open.id)!.project.tools}
          onClose={() => setOpen(null)}
          onChoose={(names) => {
            setOpen(null)
            void setFilter(open.id, names)
          }}
        />
      ) : null}
      {open?.kind === 'token' && openOf(open.id) !== undefined ? (
        <TokenDialog
          integration={openOf(open.id)!.integration}
          onClose={() => setOpen(null)}
          onSignedIn={(status) => {
            setOpen(null)
            setStatuses((was) => ({ ...was, [open.id]: status }))
            if (status.state !== 'needs-sign-in') void test(open.id)
          }}
          onKept={(status) => {
            noteKept(open.id, true)
            setStatuses((was) => ({ ...was, [open.id]: status }))
            if (status.state === 'needs-sign-in') dropTools(open.id)
          }}
        />
      ) : null}
    </section>
  )
}
