// The renderer's copy of each Project's checks (`checks.get`, src/shared/ipc/checks.ts), shared by
// every checks badge (ChecksBadges.tsx): the first badge of a Project starts asking, the last one
// to leave stops. The renderer asks on start and when the Ticket branches in work change, and while the
// window has the focus it is subscribed (`checks.watch`, ../../push.ts): main sends what changed by the
// events of the Gate and of the transcripts, and reads the rest on the safety tick; it runs `gh` at most
// once a minute whatever the rate (src/main/github/prs.ts).
//
// A Project over several repositories (ADR-0045, `checks.repos`) is asked one repository at a
// time: a Ticket's badges come from the snapshot of the repository its `Repo:` line names, and a
// Ticket that names none has no badges. A Ticket over several repositories (ADR-0104) is a Ticket
// of each one its `Repo:` lines name: its branch is asked in every one, and it has badges from each. A copy is kept per Project and folder asked, the Project
// root or a repository; the Ticket branches sent with it are those of that folder's Tickets in that
// Project. The same folder may be a repository of one Project and a Project of its own: each
// Canvas asks with its own Project (`project` of `checks.get`) and keeps its own copy.
import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import {
  branchNameSchema,
  checksSourcesOfTicket,
  projectReposSchema,
  reposOfTicket,
  type ChecksSnapshot,
  type ProjectRepos,
  type ProjectRepoView,
} from '../../../shared/ipc/checks'
import type { InvokeInput } from '../../../shared/ipc/channels'
import { parseTicketBranch } from '../../../shared/workflow/ticket-ref'
import type { Ticket } from '../../../shared/workflow/types'
import { invoke } from '../../ipc'
import { pushedChannel } from '../../push'
import { useWorkflow } from '../../workflow/useWorkflow'

/**
 * How often the window is looked at for the focus it lost with no event of its own (into a frame inside it, and from there
 * out of the window): one timer for all the checks, which asks main for nothing.
 */
export const FOCUS_CHECK_MS = 10_000

interface ChecksStore {
  /** By Project and folder asked (`keyOf`): the Project root, or one of its repositories. */
  byRoot: Readonly<Record<string, ChecksSnapshot>>
  /** The mode and repositories of each Project root, once `checks.repos` answered. */
  repos: Readonly<Record<string, ProjectRepos>>
}

const useChecksStore = create<ChecksStore>(() => ({ byRoot: {}, repos: {} }))

/** A Project of one repository, as worfy saw every Project before: its root is asked. */
const SINGLE: ProjectRepos = Object.freeze({ mode: 'full', repos: [] })
const reposAsked = new Set<string>()

/**
 * Asks main once per Project root which repositories it has. An answer of another shape, or none
 * (an older Linked machine has no `checks.repos`), counts as one repository: the root is asked.
 */
function fetchRepos(root: string): void {
  if (reposAsked.has(root)) return
  reposAsked.add(root)
  void invoke('checks.repos', { root }).then((result) => {
    const parsed = result.ok ? projectReposSchema.safeParse(result.value) : null
    if (!parsed?.success) console.warn(`checks.repos ${root}: one repository is assumed`, result.ok ? 'unexpected answer' : result.error)
    // A failed call is asked again by the next badge that mounts; an answer is kept.
    if (!result.ok) reposAsked.delete(root)
    const repos = parsed?.success ? parsed.data : SINGLE
    useChecksStore.setState((store) => ({ repos: { ...store.repos, [root]: repos } }))
  })
}

/** The mode and repositories of the Project at `root`; undefined until main answered, or without a root. */
export function useProjectRepos(root: string | undefined): ProjectRepos | undefined {
  useEffect(() => {
    if (root !== undefined) fetchRepos(root)
  }, [root])
  return useChecksStore((store) => (root === undefined ? undefined : store.repos[root]))
}

/** What a copy of the checks is kept by: the Project that asks and the folder it asks about. */
const keyOf = (project: string, folder: string): string => JSON.stringify([project, folder])

interface Poller {
  /** The root of the Project that asks. */
  project: string
  /** The folder asked: the Project root or one of its repositories. */
  folder: string
  users: number
  /** What it is subscribed with while the window has the focus. */
  open: ChecksInput | null
  /** What it was asked with (`signatureOf`) for the answer it shows; null until it shows one. */
  shown: string | null
  /** What it was asked with last without the focus: a plain answer that failed is not asked for again. */
  tried: string | null
  /** How many answers of its subscriptions it had: a plain answer that one of them overtook is older. */
  answers: number
  inFlight: boolean
  /** Asked again while a read was in flight: read once more when it ends. */
  again: boolean
}

type ChecksInput = InvokeInput<'checks.get'>

/** By `keyOf`. */
const pollers = new Map<string, Poller>()
/** Ticket branches in work, by `keyOf`, as the badges last computed them. */
const branchesByKey = new Map<string, readonly string[]>()

const inputOf = (key: string, { project, folder }: Poller): ChecksInput => ({ root: folder, branches: [...(branchesByKey.get(key) ?? [])], project })
const signatureOf = ({ root, branches, project }: ChecksInput): string => JSON.stringify([root, branches, project])

const pushed = pushedChannel(
  { watch: 'checks.watch', unwatch: 'checks.unwatch', pushed: 'checks.pushed', ask: 'checks.get' },
  signatureOf,
  (input, result, changed) => {
    if (!result.ok) return
    const key = keyOf(input.project ?? input.root, input.root)
    const poller = pollers.get(key)
    if (poller !== undefined) {
      poller.answers += 1
      poller.shown = signatureOf(input)
    }
    if (changed) show(key, result.value)
  },
  // Each ask starts git on that Machine, so as seldom as before they were pushed: every 10 s.
  { pollEvery: 2 },
)

function show(key: string, value: ChecksSnapshot): void {
  if (pollers.has(key)) useChecksStore.setState(({ byRoot }) => ({ byRoot: { ...byRoot, [key]: value } }))
}

/** Asks once for a poller that is not subscribed: the window has no focus. */
async function fetchChecks(key: string): Promise<void> {
  const poller = pollers.get(key)
  if (!poller) return
  if (poller.inFlight) {
    poller.again = true
    return
  }
  poller.inFlight = true
  poller.again = false
  const { project, folder, answers } = poller
  const input = inputOf(key, poller)
  try {
    const result = await invoke('checks.get', input)
    // A subscription answered meanwhile, though it may be closed by now: that is newer.
    if (pollers.get(key) === poller && poller.answers === answers) {
      if (result.ok) {
        poller.shown = signatureOf(input)
        show(key, result.value)
      } else console.error(`checks.get ${folder} of ${project} failed:`, result.error)
    }
  } finally {
    poller.inFlight = false
  }
  if (poller.again && pollers.get(key) === poller && poller.open === null) await fetchChecks(key)
}

const focused = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()

/** Subscribes while the window has the focus, with the branches as they are now; without it, asks once for what it does not show. True when this read the checks. */
function sync(key: string): boolean {
  const poller = pollers.get(key)
  if (!poller) return false
  const before = poller.open
  const input = focused() ? inputOf(key, poller) : null
  const changed = JSON.stringify(before) !== JSON.stringify(input)
  if (changed) {
    poller.open = input
    // The new subscription first: nothing is lost between the two.
    if (input !== null) pushed.open(input)
    if (before !== null) pushed.close(before)
  }
  const wanted = signatureOf(inputOf(key, poller))
  // The focus may go before the subscription answers: then this asks, also for what failed before.
  const asks = input === null && poller.shown !== wanted && poller.tried !== wanted
  if (input !== null) poller.tried = null
  if (asks) {
    poller.tried = wanted
    void fetchChecks(key)
  }
  return input === null ? asks : changed
}

function syncAll(): void {
  for (const key of pollers.keys()) sync(key)
}

/** The window got the focus: its checks are read now, whatever it was subscribed to. */
function onFocus(): void {
  for (const [key, poller] of pollers) {
    if (sync(key)) continue
    if (poller.open === null) void fetchChecks(key)
    else pushed.refresh(poller.open)
  }
}

let focusTimer: ReturnType<typeof setInterval> | undefined

/** Follows the focus of the window while there is a poller. */
function followFocus(): void {
  if (pollers.size > 0 && focusTimer === undefined) {
    focusTimer = setInterval(syncAll, FOCUS_CHECK_MS)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', syncAll)
    document.addEventListener('visibilitychange', syncAll)
  } else if (pollers.size === 0 && focusTimer !== undefined) {
    clearInterval(focusTimer)
    focusTimer = undefined
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('blur', syncAll)
    document.removeEventListener('visibilitychange', syncAll)
  }
}

function acquire(project: string, folder: string): void {
  const key = keyOf(project, folder)
  const existing = pollers.get(key)
  if (existing) {
    existing.users += 1
    return
  }
  pollers.set(key, { project, folder, users: 1, open: null, shown: null, tried: null, answers: 0, inFlight: false, again: false })
  followFocus()
  // Let the first render of the other badges record their branches before the first ask.
  queueMicrotask(() => sync(key))
}

function release(key: string): void {
  const poller = pollers.get(key)
  if (!poller) return
  poller.users -= 1
  if (poller.users > 0) return
  if (poller.open !== null) pushed.close(poller.open)
  pollers.delete(key)
  followFocus()
  branchesByKey.delete(key)
  useChecksStore.setState(({ byRoot }) => {
    const rest = { ...byRoot }
    delete rest[key]
    return { byRoot: rest }
  })
}

const pad = (num: number): string => String(num).padStart(2, '0')

/**
 * The branch of a Ticket in work: the worktree branch it was claimed in, else the branch its
 * `Branch:` line names (Silent mode), else `<epic>/<NN>`.
 */
export function ticketBranch(ticket: Pick<Ticket, 'epic' | 'num' | 'fromBranch' | 'branch'>): string {
  return ticket.fromBranch ?? (ticket.branch || `${ticket.epic}/${pad(ticket.num)}`)
}

/**
 * The branches whose PRs are worth a lookup: those of Tickets in work or claimed in a branch.
 * Only branches `checks.get` takes are sent — `<epic>/<NN>`, or the Ticket's own `Branch:` — a
 * branch it refuses (an Epic named in Cyrillic, `Q4 work/05` from an Epic named so) would make it refuse the
 * whole call, and every badge of the Project would go.
 */
export function branchesInWork(tickets: readonly Ticket[]): readonly string[] {
  // Every card's Open PR asks with the same list of the workflow model: one read per list, not one per card
  // (worfy-polish ticket 152: 682 Tickets on 155 cards cost 187 ms of the start on the macOS runner).
  const known = branchesOfList.get(tickets)
  if (known !== undefined) return known
  const found = readBranchesInWork(tickets)
  branchesOfList.set(tickets, found)
  return found
}

/** The answers of branchesInWork, by the list of Tickets they were read from; a list nobody holds goes with it. */
const branchesOfList = new WeakMap<readonly Ticket[], readonly string[]>()

function readBranchesInWork(tickets: readonly Ticket[]): string[] {
  const branches = tickets
    .filter((ticket) => ticket.state === 'work' || ticket.fromBranch !== null)
    .flatMap((ticket) => {
      const branch = ticketBranch(ticket)
      const taken = branchNameSchema.safeParse(branch).success && (parseTicketBranch(branch) !== null || branch === ticket.branch)
      return taken ? [branch] : []
    })
  return [...new Set(branches)].sort()
}

/** One folder to ask: the Project root (`repo` null) or one of its repositories, by its name. */
interface Asked {
  repo: string | null
  folder: string
}

/**
 * The checks of several folders of the Project at `root`, in the order given, kept current while
 * the calling component is mounted: of the root itself for `undefined`, of a repository (with its
 * Tickets' branches) for one. Each folder keeps the one shared copy useChecks keeps.
 */
export function useChecksOf(root: string, repos: readonly (ProjectRepoView | undefined)[]): (ChecksSnapshot | undefined)[] {
  const { model, unconfirmed } = useWorkflow(root)
  // The effects run again only when the folders asked change, not on every new array.
  const signature = JSON.stringify(repos.map((repo): Asked => (repo === undefined ? { repo: null, folder: root } : { repo: repo.name, folder: repo.path })))
  const asked = useMemo(() => JSON.parse(signature) as Asked[], [signature])
  useEffect(() => {
    // The branches GitHub is asked about are those of the Tickets read on this visit.
    if (!model || unconfirmed) return
    for (const { repo, folder } of asked) {
      const key = keyOf(root, folder)
      const tickets = repo === null ? model.tickets : model.tickets.filter((ticket) => reposOfTicket(ticket).includes(repo))
      const branches = branchesInWork(tickets)
      const before = branchesByKey.get(key)
      if (before !== undefined && before.join('\n') === branches.join('\n')) continue
      branchesByKey.set(key, branches)
      // New Tickets in work: asked for now.
      sync(key)
    }
  }, [asked, root, model, unconfirmed])
  useEffect(() => {
    for (const { folder } of asked) acquire(root, folder)
    return () => {
      for (const { folder } of asked) release(keyOf(root, folder))
    }
  }, [asked, root])
  return useChecksStore(useShallow((store) => asked.map(({ folder }) => store.byRoot[keyOf(root, folder)])))
}

/**
 * The checks of one folder of the Project at `root`, kept current while the calling component is
 * mounted: of the root itself when `repo` is undefined, of that repository (with its Tickets'
 * branches) when it is one, of nothing — no asking at all — when it is null.
 */
export function useChecks(root: string, repo?: ProjectRepoView | null): ChecksSnapshot | undefined {
  return useChecksOf(root, repo === null ? [] : [repo])[0]
}

/**
 * Every place a Ticket's checks come from, each with its snapshot (undefined until main answered):
 * the Project root in a Project of one repository; each repository of the Project the Ticket names
 * in a Project over several (a Ticket over several repositories, ADR-0104, has one per repository);
 * [] for a Ticket there that names none. Undefined until main said which repositories the Project has.
 */
export function useTicketChecksOf(root: string, ticket: Pick<Ticket, 'repo' | 'repos'>): { repo: ProjectRepoView | undefined; snapshot: ChecksSnapshot | undefined }[] | undefined {
  const repos = useProjectRepos(root)
  const sources = repos === undefined ? [] : checksSourcesOfTicket(repos.repos, ticket)
  const asked = sources === 'project' ? [undefined] : sources
  const snapshots = useChecksOf(root, asked)
  if (repos === undefined) return undefined
  return asked.map((repo, at) => ({ repo, snapshot: snapshots[at] }))
}
