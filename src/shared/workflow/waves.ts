// Dependency levels, the ready Wave and Wave numbers of one Epic. Pure functions over the
// Tickets of the workflow model; nothing here reads files or knows about processes.
//
// A Wave is the set of Tickets that can be taken in parallel: open, every blocker done, and no
// file of the trail section shared with another Ticket of the Wave or with a Ticket already in work.
// A Ticket whose `done` comes only from its unmerged worktree branch counts as still in work: its
// code is not in the main branch yet, which is where a dependant's worktree starts. A Ticket whose PR is merged and whose
// `ticket done` waits in the docs queue of `land` (`donePending`) counts as done: its code is in the main branch, only its
// status line is not.
import type { Ticket } from './types'

/** Where a Ticket sits in the blocking graph of its Epic. */
export type Level =
  /** 0 without blockers, otherwise 1 + the highest level among the blockers. */
  | { kind: 'level'; level: number }
  /**
   * "Blocked by" could not be read as a list of Ticket numbers; `raw` null — the Ticket's "Blocked by"
   * line is empty or missing (the Harness gives both as null), which the Harness does not read as
   * "no blockers" either.
   */
  | { kind: 'unparsed'; raw: string | null }
  /** "Blocked by" names numbers that are not Tickets of this Epic. */
  | { kind: 'missing-blocker'; missing: number[] }
  /** The Ticket blocks itself through these Tickets (sorted, the Ticket included). */
  | { kind: 'cycle'; cycle: number[] }
  /** The Ticket's own blockers are fine, but these direct blockers have no level. */
  | { kind: 'after-problem'; blockers: number[] }

/** What a person reads for an `unparsed` Level: the value that is not a list, or the empty or missing line. */
export const unparsedText = (raw: string | null): string => (raw === null ? 'empty or missing “Blocked by:” line' : `“Blocked by: ${raw}” is not a list of tickets`)

/** Why an open Ticket is not in the ready Wave. */
export type WaitReason =
  | { kind: 'blockers'; blockers: number[] }
  | { kind: 'files'; files: string[]; heldBy: number[] }
  | { kind: 'unparsed'; raw: string | null }
  | { kind: 'missing-blocker'; missing: number[] }
  | { kind: 'cycle'; cycle: number[] }

/** A Ticket that would be ready but is not open: blocked, or without a status (ticket 30, ADR-0033). */
export interface SkippedTicket {
  num: number
  state: Extract<Ticket['state'], 'blocked' | 'none'>
}

export interface ReadyWave {
  /** In Ticket number order. `filesNotListed` — the Ticket has no trail section. */
  ready: { num: number; filesNotListed: boolean }[]
  /** Open Tickets left for a later Wave, in number order. */
  waiting: { num: number; reason: WaitReason }[]
  /**
   * Tickets in `blocked` or `none` whose blockers are all done, in number order: they would be
   * ready if they were open. Autopilot names them in its journal and stops on them when nothing
   * open is ready (`blocked-tickets`).
   */
  skipped: SkippedTicket[]
}

type WaveTicket = Pick<Ticket, 'epic' | 'num' | 'state' | 'blockedRaw' | 'blockedNums' | 'blockedParsed' | 'files' | 'filesListed'> &
  /** `fromBranch` absent or null: the status comes from the checkout. `unreadBranch`, `donePending`: see the Ticket schema. */
  Partial<Pick<Ticket, 'fromBranch' | 'unreadBranch' | 'donePending'>>

/** Merged, its `ticket done` waiting in the docs queue of `land` (the Ticket schema's `donePending`). */
export const donePending = (ticket: Partial<Pick<Ticket, 'donePending'>>): boolean => (ticket.donePending ?? null) !== null

/** Done only in its unmerged worktree branch: not a closed blocker yet. */
export const doneOnlyInBranch = (ticket: Pick<Ticket, 'state'> & Partial<Pick<Ticket, 'fromBranch'>>): boolean => ticket.state === 'done' && Boolean(ticket.fromBranch)

/**
 * Done in the checkout, or merged with its done mark in the docs queue (`donePending`). The one rule of a done Ticket for
 * Autopilot (worfy-polish ticket 317): a closed blocker of the ready Wave, the end of a run over named Tickets
 * (shared/autopilot/cycle.ts), the end of an Epic of the queue (shared/autopilot/epic-queue.ts), and no Ticket to take again (ticket 325).
 */
export const isDone = (ticket: Pick<Ticket, 'state'> & Partial<Pick<Ticket, 'fromBranch' | 'donePending'>>): boolean =>
  (ticket.state === 'done' && !doneOnlyInBranch(ticket)) || donePending(ticket)

/** A blocker the ready Wave counts as closed. */
const closed = (ticket: WaveTicket | undefined): boolean => ticket !== undefined && isDone(ticket)

/**
 * In work: claimed, or open with a worktree branch that could not be read (`unreadBranch`): that branch may hold a
 * claim, so the Ticket counts as in work until a read works — for the ready Wave, for the Tickets a resumed run takes
 * (shared/actions/render-template.ts, resumedTickets) and for the end of an Autopilot Wave (shared/autopilot/cycle.ts).
 * A Ticket whose PR is merged and whose `ticket done` waits in the docs queue of `land` (`donePending`,
 * worfy-dev-speed ticket 04) is not in work in either case: nothing runs for it any more, it is not stuck.
 */
export const inWork = (ticket: Pick<Ticket, 'state'> & Partial<Pick<Ticket, 'unreadBranch' | 'donePending'>>): boolean =>
  !donePending(ticket) && (ticket.state === 'work' || (ticket.state === 'open' && ticket.unreadBranch !== undefined))

/** In work (inWork) or done only in its unmerged worktree branch: its files are held, its dependants wait. A done one (isDone) is neither. */
const inFlight = (ticket: WaveTicket): boolean => !isDone(ticket) && (inWork(ticket) || doneOnlyInBranch(ticket))

const byNum = (a: { num: number }, b: { num: number }) => a.num - b.num

/** The Tickets of `epic` (by default the first Ticket's Epic), keyed by number. */
function epicTickets<T extends WaveTicket>(tickets: readonly T[], epic: string | undefined): Map<number, T> {
  const name = epic ?? tickets[0]?.epic
  return new Map(tickets.filter((ticket) => ticket.epic === name).map((ticket) => [ticket.num, ticket]))
}

/**
 * Tickets that sit on a blocking cycle, each mapped to its cycle's members. Tarjan's strongly
 * connected components over the edges Ticket → blocker inside the Epic.
 */
function cycles(tickets: Map<number, WaveTicket>): Map<number, number[]> {
  const index = new Map<number, number>()
  const low = new Map<number, number>()
  const stack: number[] = []
  const onStack = new Set<number>()
  const result = new Map<number, number[]>()
  let counter = 0

  const edges = (num: number) => (tickets.get(num)?.blockedNums ?? []).filter((blocker) => tickets.has(blocker))

  const visit = (num: number): void => {
    index.set(num, counter)
    low.set(num, counter)
    counter += 1
    stack.push(num)
    onStack.add(num)
    for (const next of edges(num)) {
      if (!index.has(next)) {
        visit(next)
        low.set(num, Math.min(low.get(num)!, low.get(next)!))
      } else if (onStack.has(next)) {
        low.set(num, Math.min(low.get(num)!, index.get(next)!))
      }
    }
    if (low.get(num) !== index.get(num)) return
    const component: number[] = []
    let top: number | undefined
    do {
      top = stack.pop()!
      onStack.delete(top)
      component.push(top)
    } while (top !== num)
    const selfLoop = component.length === 1 && edges(num).includes(num)
    if (component.length > 1 || selfLoop) {
      component.sort((a, b) => a - b)
      for (const member of component) result.set(member, component)
    }
  }

  for (const num of [...tickets.keys()].sort((a, b) => a - b)) if (!index.has(num)) visit(num)
  return result
}

/** The Ticket's own defect, if any: an unparsed or absent "Blocked by", a blocker outside the Epic, a cycle. */
type Problem = Extract<Level, { kind: 'unparsed' | 'missing-blocker' | 'cycle' }>

function ownProblem(ticket: WaveTicket, tickets: Map<number, WaveTicket>, cycleOf: Map<number, number[]>): Problem | null {
  if (!ticket.blockedParsed) return { kind: 'unparsed', raw: ticket.blockedRaw }
  const missing = ticket.blockedNums.filter((blocker) => !tickets.has(blocker))
  if (missing.length) return { kind: 'missing-blocker', missing }
  const cycle = cycleOf.get(ticket.num)
  if (cycle) return { kind: 'cycle', cycle }
  return null
}

/** The level of every Ticket of one Epic, keyed by Ticket number. Never throws on a bad graph. */
export function ticketLevels(tickets: readonly WaveTicket[], epic?: string): Map<number, Level> {
  const all = epicTickets(tickets, epic)
  const cycleOf = cycles(all)
  const levels = new Map<number, Level>()

  const levelOf = (num: number): Level => {
    const known = levels.get(num)
    if (known) return known
    const ticket = all.get(num)!
    let level: Level | null = ownProblem(ticket, all, cycleOf)
    if (!level) {
      // No cycle reaches here, so the recursion terminates.
      const blockerLevels = ticket.blockedNums.map((blocker) => [blocker, levelOf(blocker)] as const)
      const broken = blockerLevels.filter(([, l]) => l.kind !== 'level').map(([blocker]) => blocker)
      level = broken.length
        ? { kind: 'after-problem', blockers: broken }
        : { kind: 'level', level: blockerLevels.reduce((max, [, l]) => Math.max(max, l.kind === 'level' ? l.level + 1 : 0), 0) }
    }
    levels.set(num, level)
    return level
  }

  for (const num of all.keys()) levelOf(num)
  return levels
}

/** What makes a trail-section entry a glob, from its first special character. */
const GLOB = /[@!+?*]?\(|[*?[{]/
/** The most entries the lists in braces of one glob are written out into; a glob with more counts as any file. */
const MAX_WRITTEN_OUT = 64

/** A trail-section entry without its `./`: `./src/a.ts` is `src/a.ts`, and `./` is any file. */
const withoutDots = (entry: string): string => entry.replace(/(^|\/)(?:\.\/+)+/g, '$1') || '**'

/** What stands for a part of a glob that is read as any text: with a slash in it (or a part that had one), any folders too. */
const anyText = (part: string): string => (part.includes('/') || part.includes('**') ? '**' : '*')

/**
 * A glob as its folder and file names, once for each choice of its lists in braces: only `*`, `?` and `**` are left in
 * them. In doubt it holds more files, not fewer: a class `[ab]`, a group `(x)` and braces without a list are any text,
 * and a name with a part that may cross folders is any folders and names. A tail of `/`, `/*` or `/**` is the whole folder.
 */
function writtenOut(entry: string): string[][] {
  const done: string[][] = []
  let groups = entry.replace(/\[[^\]]*\]/g, anyText)
  // The innermost groups first, until none is left.
  for (let inner = ''; inner !== groups; ) {
    inner = groups
    groups = inner.replace(/[@!+?*]?\([^()]*\)/g, anyText)
  }
  const left = [groups]
  while (left.length) {
    const glob = left.pop()!
    const list = /^(.*?)\{([^{}]*)\}(.*)$/.exec(glob)
    if (list === null) {
      const names = glob.replace(/\/\*{0,2}$/, '/**').split('/')
      done.push(names.map((name) => (name.includes('**') ? '**' : name)))
    } else for (const choice of list[2]!.includes(',') ? list[2]!.split(',') : [anyText(list[2]!)]) left.push(list[1]! + choice + list[3]!)
    if (left.length + done.length > MAX_WRITTEN_OUT) return [['**']]
  }
  return done
}

/**
 * True when some sequence matches both patterns, where `star` stands for any number of parts, none included, and `same`
 * says whether one part can match another.
 */
function meet(a: readonly string[], b: readonly string[], star: string, same: (x: string, y: string) => boolean): boolean {
  // From the ends: row[j] — the rest of `a` from i and the rest of `b` from j meet; `next` is the row of i + 1.
  let next: boolean[] = []
  for (let i = a.length; i >= 0; i -= 1) {
    const row = new Array<boolean>(b.length + 2).fill(false)
    for (let j = b.length; j >= 0; j -= 1) {
      const x = a[i]
      const y = b[j]
      if (x === undefined && y === undefined) row[j] = true
      else if (x === star) row[j] = next[j]! || row[j + 1]!
      else if (y === star) row[j] = row[j + 1]! || (x !== undefined && next[j]!)
      else row[j] = x !== undefined && y !== undefined && next[j + 1]! && same(x, y)
    }
    next = row
  }
  return next[0]!
}

const sameChar = (x: string, y: string): boolean => x === y || x === '?' || y === '?'
const sameName = (x: string, y: string): boolean => x === y || meet([...x], [...y], '*', sameChar)

/**
 * True when two trail-section entries can name the same file: the same path, a folder (an entry ending in `/`, `/*` or
 * `/**`) and what it holds, a glob and what it matches, two globs that some file could both match. In doubt, true: a
 * Ticket that waits for nothing costs less than two Tickets at work on one file.
 */
export function filesOverlap(entryA: string, entryB: string): boolean {
  const [a, b] = [withoutDots(entryA), withoutDots(entryB)]
  if (a === b) return true
  const [atA, atB] = [a.search(GLOB), b.search(GLOB)]
  if (atA === -1 && atB === -1) return (a.endsWith('/') && b.startsWith(a)) || (b.endsWith('/') && a.startsWith(b))
  // Most pairs part ways before the first special character: they are not written out.
  const [plainA, plainB] = [atA === -1 ? a : a.slice(0, atA), atB === -1 ? b : b.slice(0, atB)]
  if (!plainA.startsWith(plainB) && !plainB.startsWith(plainA)) return false
  const others = writtenOut(b)
  return writtenOut(a).some((one) => others.some((other) => meet(one, other, '**', sameName)))
}

/**
 * The ready Wave of one Epic: open Tickets whose blockers are all done in the checkout, in number
 * order. The files of Tickets in work (claimed in the checkout or in a worktree branch) and of
 * Tickets done only in a worktree branch are held from the start, and so are those of an open Ticket
 * whose worktree branch could not be read (`unreadBranch`), which is not taken; a Ticket whose file overlaps a
 * held file, or a file of a Ticket already taken into this Wave, waits for the next one. Blocked and status-less Tickets never go into the Wave; those
 * whose blockers are all done are listed as `skipped`. A Ticket merged with its done mark in the docs queue (isDone) is in
 * none of the lists and holds no files, whatever its status line still says.
 *
 * `named` (an Autopilot run over named Tickets, worfy-flight-recorder ticket 21): only those Tickets
 * can be ready, waiting or skipped. The others still block, and hold their files while in work; an
 * open one outside the list holds nothing, as it never goes into the Wave.
 */
export function readyWave(tickets: readonly WaveTicket[], epic?: string, named?: readonly number[]): ReadyWave {
  const all = epicTickets(tickets, epic)
  const cycleOf = cycles(all)
  const held: { file: string; num: number }[] = []
  for (const ticket of all.values()) {
    if (inFlight(ticket)) for (const file of ticket.files) held.push({ file, num: ticket.num })
  }

  const ready: ReadyWave['ready'] = []
  const waiting: ReadyWave['waiting'] = []
  const skipped: ReadyWave['skipped'] = []
  for (const ticket of [...all.values()].sort(byNum)) {
    if ((ticket.state !== 'open' && ticket.state !== 'blocked' && ticket.state !== 'none') || isDone(ticket) || inFlight(ticket)) continue
    if (named !== undefined && !named.includes(ticket.num)) continue

    const problem = ownProblem(ticket, all, cycleOf)
    const notDone = ticket.blockedNums.filter((blocker) => !closed(all.get(blocker)))
    if (ticket.state !== 'open') {
      // A cycle whose other members are all done no longer blocks anything, as for an open Ticket.
      if ((!problem || problem.kind === 'cycle') && notDone.length === 0) skipped.push({ num: ticket.num, state: ticket.state })
      continue
    }
    if (problem && problem.kind !== 'cycle') {
      waiting.push({ num: ticket.num, reason: problem })
      continue
    }
    if (notDone.length) {
      // A cycle whose other members are all done no longer blocks anything.
      waiting.push({ num: ticket.num, reason: problem?.kind === 'cycle' ? problem : { kind: 'blockers', blockers: notDone } })
      continue
    }

    const clashes = held.filter((entry) => ticket.files.some((file) => filesOverlap(file, entry.file)))
    if (clashes.length) {
      const files = ticket.files.filter((file) => clashes.some((entry) => filesOverlap(file, entry.file)))
      const heldBy = [...new Set(clashes.map((entry) => entry.num))].sort((a, b) => a - b)
      waiting.push({ num: ticket.num, reason: { kind: 'files', files, heldBy } })
      continue
    }

    ready.push({ num: ticket.num, filesNotListed: !ticket.filesListed })
    for (const file of ticket.files) held.push({ file, num: ticket.num })
  }
  return { ready, waiting, skipped }
}

/**
 * The Wave number of every Ticket of one Epic, keyed by Ticket number: the ready-Wave step
 * repeated to the end, as the waves table of a spec counts it. Wave 1 is the ready Wave now;
 * then its Tickets count as done, and so do Tickets that are in work today or done only in a
 * worktree branch; a Ticket merged with its done mark in the docs queue (`donePending`) is done
 * already. Done and in-work Tickets get no number; neither do Tickets that never become
 * ready (a cycle, an unparsed or missing blocker, or a blocked state upstream).
 */
export function waveNumbers(tickets: readonly WaveTicket[], epic?: string): Map<number, number> {
  let current = [...epicTickets(tickets, epic).values()]
  const waves = new Map<number, number>()
  for (let wave = 1; ; wave += 1) {
    const { ready } = readyWave(current)
    const working = current.some(inFlight)
    if (!ready.length && !working) return waves
    const taken = new Set(ready.map((entry) => entry.num))
    for (const num of taken) waves.set(num, wave)
    current = current.map((ticket) => (taken.has(ticket.num) || inFlight(ticket) ? { ...ticket, state: 'done' as const, fromBranch: null } : ticket))
    // A round with nothing ready only lets the Tickets in work finish; it does not use a number.
    if (!ready.length) wave -= 1
  }
}
