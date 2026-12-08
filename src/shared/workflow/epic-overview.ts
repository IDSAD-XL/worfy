// The model of the Epic overview (worfy-epic-overview ticket 02): one pure function from the files of an Epic — its
// spec.md and the texts of its Ticket files — and the facts epic-status gives for it, to what the overview shows: the
// header, the sections and header lines of the spec, the Waves, the Tickets with their results and PRs, the Overview
// tab, and the parts the Epic does not have, named.
//
// It works the same in both modes. Only the source line and the time of a result differ: in Full mode the files are
// one commit of main (ADR-0107) and a result is dated by its commit; in Silent mode they are the Workflow folder on
// disk (ADR-0042) and a result is dated by the file's mtime (ADR-0107, the spec without a commit). The caller reads
// the files and gives both times it has; nothing here reads a file.
//
// The model carries titles and results, never the full text of a Ticket: an Epic of 200 Tickets keeps a small model,
// and the view loads a Ticket's text when the person opens it (ticket 06).
import { accepted, sectionHeadings } from './doc-headings'
import { parseWavePlan } from './wave-plan'
import { readyWave, ticketLevels } from './waves'
import { repoFactsOf, type Epic, type EpicStatusSnapshot, type TicketPr, type TicketState } from './types'

/** Where the files were read from: one commit of main (null: main did not resolve, the Project folder) or the Workflow folder. */
export type OverviewSource = { mode: 'full'; sha: string | null } | { mode: 'silent' }

/** One file of the Epic's `issues/` folder with the two times a result can be dated by; the model takes the one of the mode. */
export interface TicketFile {
  /** The file name in `issues/`: `02-checkout.md`. */
  name: string
  text: string
  /** When the commit of main that last changed the file was made (ISO); null or absent when unknown. */
  committedAt?: string | null
  /** The file's mtime (ISO); null or absent when unknown. */
  mtime?: string | null
}

type StatusTicket = EpicStatusSnapshot['tickets'][number]

/** The epic-status facts of one Ticket the model reads; the header facts beyond these are optional, as in the schema. */
export type OverviewTicketFacts = Pick<StatusTicket, 'epic' | 'num' | 'slug' | 'title' | 'state' | 'blockedRaw' | 'blockedNums' | 'blockedParsed'> &
  Partial<Pick<StatusTicket, 'branch' | 'repo' | 'pr' | 'repos' | 'prs' | 'releases' | 'donePending'>>

export interface EpicOverviewInput {
  source: OverviewSource
  /** The Epic of the workflow model: the epic-status facts and the H1 of spec.md the reader parsed (`title`). */
  epic: Pick<Epic, 'epic' | 'hasSpec' | 'hasMap' | 'title'> & Partial<Pick<Epic, 'acceptedAt'>>
  /** The Tickets of epic-status; those of other Epics are left out. */
  tickets: readonly OverviewTicketFacts[]
  /** The text of spec.md; null without one. */
  spec: string | null
  ticketFiles: readonly TicketFile[]
  /** The heading of a Ticket's result section; `## Result` by default. */
  resultSection?: string
}

/** Where the Epic is in the process, by the rule of epic-status (harness/bin/TICKETS.md, "Stage"); null: neither spec, map nor Tickets. */
export type EpicStage = '/to-spec' | '/wayfinder' | '/to-tickets' | '/implement' | 'closed'

export interface OverviewHeader {
  name: string
  /** The H1 of spec.md; null without a spec or an H1. */
  title: string | null
  stage: EpicStage | null
  progress: { done: number; total: number }
  /** `N of M`: Tickets done of all. */
  progressText: string
  /** The date of the spec's Status line that says the owner accepted it (epic-status `acceptedAt`). */
  acceptedAt: string | null
  /** `Spec accepted <date>`; null when the spec is not accepted. */
  acceptedLine: string | null
  source: OverviewSource
  /** `read from main · <commit>` in Full mode, `Workflow folder` in Silent mode. */
  sourceLine: string
}

export interface OverviewSpec {
  /** The second-level headings outside code blocks, for the table of contents; `line` from 1. */
  sections: { title: string; line: number }[]
  /** The `Key: value` lines between the H1 and the first section (`Status:`, `Critic:`, `Source:`…), continuation lines joined. */
  fields: { key: string; value: string; line: number }[]
}

export interface OverviewResult {
  /** The text of the result section, without its heading and the blank lines around it. */
  text: string
  /** When the result was written, by the mode: the commit of main, or the file's mtime; null when unknown. */
  at: string | null
  atFrom: 'commit' | 'mtime'
}

export interface OverviewTicket {
  num: number
  slug: string
  title: string
  state: TicketState
  /** The Wave of the plan or of the order of `Blocked by:`; null — outside the plan, or a blocking graph that does not read. */
  wave: number | null
  /** The `Branch:` line, otherwise `<epic>/<NN>`: where its PR is looked for. */
  branch: string
  branchFromLine: boolean
  /** The `Repo:` lines, in file order. */
  repos: string[]
  /** The `PR:` lines; a bare `PR: #N` of a Ticket with one `Repo:` line belongs to that repository. */
  prs: TicketPr[]
  /** The result section; null when the Ticket has none (or its file was not given). */
  result: OverviewResult | null
}

export interface OverviewWave {
  /** null: the Tickets outside the plan, last. */
  wave: number | null
  tickets: number[]
  done: number
  total: number
}

/** A part the Epic does not have: no spec.md, no Waves table that reads, no Tickets. */
export type MissingPart = 'spec' | 'waves-table' | 'tickets'

export interface EpicOverview {
  header: OverviewHeader
  spec: OverviewSpec | null
  waves: { from: 'plan' | 'blocked-by'; list: OverviewWave[] }
  tickets: OverviewTicket[]
  overview: {
    /** The first open Ticket whose blockers are all done; null when none is. */
    next: number | null
    /** The Tickets with the newest results, newest first, at most LATEST_RESULTS. */
    latestResults: number[]
  }
  missing: MissingPart[]
}

export const RESULT_SECTION = '## Result'
// shortcut: accepts the old Russian token, remove once the Profile names the result section (worfy-neutral)
const OLD_RESULT_SECTION = '## Итог'

/** How many results the Overview tab lists. */
export const LATEST_RESULTS = 5

const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/u

/**
 * Each line of a markdown text with whether it lies in a code block (its fence lines count as inside). The fence rule of
 * the reader's `firstHeading` and the Harness's code-fence.cjs: a block closes only with a line of the same character, at
 * least as long, and nothing after it.
 */
function linesWithFences(markdown: string): { text: string; code: boolean }[] {
  let fence = ''
  return markdown
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .map((text) => {
      const f = FENCE.exec(text)
      if (fence !== '') {
        if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && /^[ \t]*$/u.test(f[2]!)) fence = ''
        return { text, code: true }
      }
      if (f) {
        fence = f[1]!
        return { text, code: true }
      }
      return { text, code: false }
    })
}

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*$/u
const FIELD = /^([\p{L}\p{N}][\p{L}\p{N} _-]{0,39}):[ \t]+(\S.*?)[ \t]*$/u
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/u

function parseSpec(markdown: string): OverviewSpec {
  const lines = linesWithFences(markdown)
  const sections: OverviewSpec['sections'] = []
  const fields: OverviewSpec['fields'] = []
  let seenTitle = false
  let inHeader = true
  let field: OverviewSpec['fields'][number] | null = null
  lines.forEach(({ text, code }, at) => {
    const heading = code ? null : HEADING.exec(text)
    if (heading) {
      if (heading[1]!.length === 1 && !seenTitle && sections.length === 0) {
        seenTitle = true
        return
      }
      inHeader = false
      if (heading[1]!.length === 2) sections.push({ title: heading[2]!, line: at + 1 })
      return
    }
    if (!inHeader) return
    if (code || text.trim() === '') {
      field = null
      return
    }
    const match = FIELD.exec(text)
    if (match) {
      field = { key: match[1]!, value: match[2]!, line: at + 1 }
      fields.push(field)
    } else if (field && !LIST_ITEM.test(text)) field.value = `${field.value} ${text.trim()}`
    else field = null
  })
  return { sections, fields }
}

/** The text of the result section: from its heading to the next heading of its level or above, outside code blocks. */
function resultText(markdown: string, headings: readonly string[]): string | null {
  const section = sectionHeadings(headings)
  let inside = false
  let found = false
  const body: string[] = []
  for (const { text, code } of linesWithFences(markdown)) {
    const at = code ? null : section.at(text)
    if (at !== null) {
      // A deeper heading inside the section stays in it; any other heading opens or ends it.
      if (inside && at) {
        body.push(text)
        continue
      }
      if (found && !at) break
      inside = at
      found ||= at
      continue
    }
    if (inside) body.push(text)
  }
  if (!found) return null
  return body.join('\n').replace(/^\s*\n/u, '').trimEnd()
}

/** The Stage line's rule of epic-status: from the Ticket states and whether spec.md or map.md exist. */
function stageOf(epic: EpicOverviewInput['epic'], tickets: readonly OverviewTicketFacts[]): EpicStage | null {
  if (tickets.length === 0) return epic.hasSpec ? '/to-spec' : epic.hasMap ? '/wayfinder' : null
  const done = tickets.filter((each) => each.state === 'done').length
  if (done === tickets.length) return 'closed'
  const working = tickets.some((each) => each.state === 'work' || each.state === 'blocked')
  return working || done > 0 ? '/implement' : '/to-tickets'
}

function sourceLine(source: OverviewSource): string {
  if (source.mode === 'silent') return 'Workflow folder'
  return source.sha === null ? 'read from the Project folder' : `read from main · ${source.sha.slice(0, 7)}`
}

/** The file of a Ticket: the one whose number and slug match, otherwise the first with its number. */
function fileOf(files: readonly TicketFile[], ticket: OverviewTicketFacts): TicketFile | undefined {
  const numbered = files.filter((file) => {
    const match = /^(\d+)(?:-(.*))?\.md$/u.exec(file.name)
    return match !== null && Number(match[1]) === ticket.num
  })
  return numbered.find((file) => file.name.replace(/^\d+-/u, '').replace(/\.md$/u, '') === ticket.slug) ?? numbered[0]
}

const byNum = (a: number, b: number) => a - b

export function epicOverview(input: EpicOverviewInput): EpicOverview {
  const { source, epic } = input
  const facts = input.tickets.filter((each) => each.epic === epic.epic).sort((a, b) => a.num - b.num)
  const headings = accepted(input.resultSection?.trim() || RESULT_SECTION, OLD_RESULT_SECTION)
  const missing: MissingPart[] = []
  if (input.spec === null) missing.push('spec')
  if (facts.length === 0) missing.push('tickets')

  // The Waves: the plan of the spec's Waves table, otherwise the levels of the blocking graph.
  const plan = input.spec === null ? null : parseWavePlan(input.spec)
  if (plan === null) missing.push('waves-table')
  const graph = facts.map((each) => ({ ...each, files: [], filesListed: true }))
  const levels = plan === null ? ticketLevels(graph, epic.epic) : null
  // A row that could not be read (null) places none of its Tickets; a Ticket in two rows takes the first Wave.
  const rows = plan === null ? [] : [...plan.entries()].sort(([a], [b]) => a - b)
  const waveOf = (num: number): number | null => {
    if (levels === null) return rows.find(([, row]) => row?.includes(num))?.[0] ?? null
    const level = levels.get(num)
    return level?.kind === 'level' ? level.level + 1 : null
  }

  const tickets: OverviewTicket[] = facts.map((each) => {
    const { repos, prs } = repoFactsOf({ repo: each.repo, pr: each.pr, repos: each.repos, prs: each.prs, releases: each.releases })
    const file = fileOf(input.ticketFiles, each)
    const text = file === undefined ? null : resultText(file.text, headings)
    const atFrom = source.mode === 'full' ? 'commit' : 'mtime'
    return {
      num: each.num,
      slug: each.slug,
      title: each.title,
      state: each.state,
      wave: waveOf(each.num),
      branch: each.branch ?? `${epic.epic}/${String(each.num).padStart(2, '0')}`,
      branchFromLine: Boolean(each.branch),
      repos,
      prs: prs.map((pr) => (pr.repo === null && repos.length === 1 ? { repo: repos[0]!, number: pr.number } : pr)),
      result: text === null ? null : { text, at: (atFrom === 'commit' ? file!.committedAt : file!.mtime) ?? null, atFrom },
    }
  })

  const groups = new Map<number | null, OverviewTicket[]>()
  for (const each of tickets) groups.set(each.wave, [...(groups.get(each.wave) ?? []), each])
  const order = [...groups.keys()].sort((a, b) => (a === null ? 1 : b === null ? -1 : a - b))
  const waves: OverviewWave[] = order.map((wave) => {
    const members = groups.get(wave)!
    return { wave, tickets: members.map((each) => each.num).sort(byNum), done: members.filter((each) => each.state === 'done').length, total: members.length }
  })

  const latestResults = tickets
    .filter((each) => each.result !== null)
    .sort((a, b) => {
      const [x, y] = [a.result!.at, b.result!.at]
      if (x !== y) return x === null ? 1 : y === null ? -1 : y.localeCompare(x)
      return b.num - a.num
    })
    .slice(0, LATEST_RESULTS)
    .map((each) => each.num)

  const done = facts.filter((each) => each.state === 'done').length
  const acceptedAt = epic.acceptedAt ?? null
  return {
    header: {
      name: epic.epic,
      title: epic.title,
      stage: stageOf(epic, facts),
      progress: { done, total: facts.length },
      progressText: `${done} of ${facts.length}`,
      acceptedAt,
      acceptedLine: acceptedAt === null ? null : `Spec accepted ${acceptedAt}`,
      source,
      sourceLine: sourceLine(source),
    },
    spec: input.spec === null ? null : parseSpec(input.spec),
    waves: { from: plan === null ? 'blocked-by' : 'plan', list: waves },
    tickets,
    overview: { next: readyWave(graph, epic.epic).ready[0]?.num ?? null, latestResults },
    missing,
  }
}
