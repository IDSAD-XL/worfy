// A Ticket's card on the Canvas shows every element whole (worfy-canvas ticket 18): no rule of the
// card's CSS ends text with "…" or clamps lines, the card draws the whole title, reason, blockers
// line, repository name and whom the Ticket waits for, and its Node is as tall as ticket-card.ts
// computes for that content.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { Binding } from '../../src/shared/binding/resolve'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { PipelineColumn, PipelineSnapshot, PipelineTicket } from '../../src/shared/ipc/pipeline'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { DEFAULT_PIPELINE, stageId, stageLabel } from '../../src/shared/workflow/pipeline'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import TicketNode, { defaultHeight, defaultWidth } from '../../src/renderer/canvas/nodes/TicketNode'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import { buildEpicNodes } from '../../src/renderer/canvas/sources/epics'
import { buildSubagentNodes } from '../../src/renderer/canvas/sources/subagents'
import { parsePresentSubagents, presentSubagents, ticketAgentsOf } from '../../src/renderer/canvas/sources/workflow-bindings'
import { treeOf } from '../../src/renderer/claude-home/subagents'
import { setTicketAgents, useTicketsWithAgentLine, type BoundAgent } from '../../src/renderer/canvas/ticket-agent-line'
import { acceptSessionNodeView } from '../../src/renderer/session/node-sessions'
import { acceptAgentEvent } from '../../src/renderer/session/store'
import { ACTIONS_LINE, AGENT_LINE, cardHeight, charEm, checkRowsHeight, CONTENT_WIDTH, LIMITS_LINE, REVIEW_LINE, showsChanges, SIDE_EFFECTS_LINE, textLines, TICKET_MIN_HEIGHT, TICKET_WIDTH, type CardInput } from '../../src/renderer/canvas/ticket-card'
import { takeMarks } from '../../src/renderer/autopilot/unknown-side-effects'
import { axeViolations } from './jsdom-axe'

// The badges and actions are their own tests' business: none here.
vi.mock('../../src/renderer/canvas/badges', () => ({ actions: [], badges: [] }))

const css = (path: string) => readFileSync(join(import.meta.dirname, '../../src/renderer', path), 'utf8')

/** The rules of a stylesheet whose selector names one of `parts`, comments left out. */
function rulesFor(source: string, parts: readonly string[]): { selector: string; body: string }[] {
  const plain = source.replace(/\/\*[\s\S]*?\*\//gu, '')
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }))
    .filter((rule) => parts.some((part) => rule.selector.includes(part)))
}

describe('the card CSS cuts nothing', () => {
  // chip.css holds the base `.w-chip` of the Ready, repository and check chips (theme/Chip.tsx).
  const sheets = ['canvas/epic-frame.css', 'pipeline/stepper.css', 'canvas/badges/checks-badges.css', 'theme/chip.css']
  const parts = ['.w-ticket', '.w-stepper', '.w-checks', '.w-chip']
  const WRAPPING_ROWS = ['.w-ticket__top', '.w-ticket__title', '.w-ticket__meta', '.w-ticket__reason', '.w-ticket__slots', '.w-stepper', '.w-checks']

  it.each(sheets)('%s: no rule of the card ends text with «…», clamps lines or keeps text on one line inside a narrower box', (sheet) => {
    const rules = rulesFor(css(sheet), parts)
    expect(rules.length, `${sheet} styles the card`).toBeGreaterThan(0)
    for (const { selector, body } of rules) {
      expect(body, `${selector} ends text with «…»`).not.toMatch(/text-overflow\s*:\s*ellipsis/u)
      expect(body, `${selector} clamps lines`).not.toMatch(/line-clamp/u)
      // A capped height that hides the rest cuts text as a clamp does.
      if (/max-height\s*:/u.test(body)) expect(body, `${selector} caps its height and hides the rest`).not.toMatch(/overflow(-[xy])?\s*:\s*(hidden|clip)/u)
      // A fixed height would cut a row that wraps; these rows grow (min-height) instead.
      if (WRAPPING_ROWS.includes(selector)) expect(body, `${selector} has a fixed height`).not.toMatch(/(^|[;\s])height\s*:\s*\d+px/u)
    }
  })

  it('the stepper keeps one line only in its full form, which it leaves when that does not fit; the narrow form wraps', () => {
    const rules = rulesFor(css('pipeline/stepper.css'), ['.w-stepper'])
    const nowrap = rules.filter((rule) => /white-space\s*:\s*nowrap/u.test(rule.body)).map((rule) => rule.selector)
    expect(nowrap).toEqual(['.w-stepper__label', '.w-stepper__count'])
    const narrow = rules.find((rule) => rule.selector === ".w-stepper[data-narrow='true'] .w-stepper__label")
    expect(narrow?.body).toMatch(/white-space\s*:\s*normal/u)
  })
})

// ── the card drawn ───────────────────────────────────────────────────────────

const ROOT = '/repo'
const PIPELINE: PipelineColumn[] = DEFAULT_PIPELINE.map((stage) => ({ ...stage, id: stageId(stage), title: stageLabel(stage) }))

function ticket(num: number, over: Partial<Ticket> = {}): Ticket {
  return {
    epic: 'demo',
    num,
    slug: `t${num}`,
    title: `Ticket ${num}`,
    statusRaw: 'open',
    state: 'open',
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
    files: [],
    filesListed: true,
    fromBranch: null,
    ...over,
  }
}

function on(id: string, over: Partial<PipelineTicket>): PipelineTicket {
  const index = PIPELINE.findIndex((column) => column.id === id)
  return {
    epic: 'demo',
    num: 1,
    stage: id,
    index,
    kind: PIPELINE[index]!.kind,
    passed: PIPELINE.slice(0, index).map((column) => column.id),
    skipped: [],
    blocked: null,
    rework: false,
    sub: null,
    waits: 'agent',
    enteredAt: null,
    statusAt: null,
    ...over,
  }
}

let snapshot: PipelineSnapshot
let repoNames: string[]

function bridge(): void {
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string) => {
      if (channel === 'pipeline.get') return Promise.resolve({ ok: true, value: snapshot })
      if (channel === 'checks.repos') return Promise.resolve({ ok: true, value: { mode: 'full', repos: repoNames.map((name) => ({ name, path: `${ROOT}/${name}` })) } })
      return Promise.resolve({ ok: true, value: { closed: true } })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
}

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

let project = 0
function renderCards(tickets: Ticket[], root = ROOT) {
  const model: WorkflowModel = { root, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets, error: null, branchErrors: [] }
  const nodes = buildEpicNodes(`p-card-${(project += 1)}`, root, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {})
  const cards = nodes.filter((node) => node.type === 'ticket')
  render(
    <ReactFlowProvider>
      {cards.map((node) => (
        <TicketNode key={node.id} {...({ id: node.id, data: node.data, selected: false } as unknown as CanvasNodeProps)} />
      ))}
    </ReactFlowProvider>,
  )
  return cards
}

const card = (num: number) => screen.getAllByTestId('ticket-node').find((node) => node.dataset.ticket === String(num))!

const LONG_TITLE = 'Withdraw-lot button for moderators, with a reason the seller sees and an audit record kept for the support team to check'
const LONG_REASON = 'waits for the owner to answer which payment provider the platform uses in production'

describe('the card draws every element whole', () => {
  it('the whole title, blocked reason and blockers line; no inline style cuts them', async () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const blockers = Array.from({ length: 20 }, (_, i) => i + 10)
    renderCards([
      ticket(1, { title: `01 — ${LONG_TITLE}` }),
      ticket(2, { state: 'blocked', statusRaw: `blocked — ${LONG_REASON}`, blockedReason: LONG_REASON }),
      ticket(3, { blockedNums: blockers, blockedRaw: blockers.join(', ') }),
      ...blockers.map((num) => ticket(num, { state: 'done', statusRaw: 'done' })),
    ])
    expect(card(1).querySelector('.w-ticket__title')!.textContent).toBe(LONG_TITLE)
    expect(card(2).querySelector('.w-ticket__reason')!.textContent).toBe(LONG_REASON)
    expect(card(3).querySelector('.w-ticket__meta')!.textContent).toBe(`blocked by ${blockers.join(', ')} · done`)
    for (const element of screen.getAllByTestId('ticket-node').flatMap((node) => [node, ...node.querySelectorAll<HTMLElement>('*')])) {
      expect(element.style.textOverflow, element.className).toBe('')
      expect(element.style.maxWidth, element.className).toBe('')
    }
  })

  it('a narrow stepper beside the Ready chip still says whom the Ticket waits for, whole', async () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [on('queued', { num: 1, waits: 'owner' })], error: null }
    repoNames = ['repo']
    bridge()
    renderCards([ticket(1, { waits: 'owner' })])
    await vi.waitFor(() => expect(screen.getByTestId('ticket-stepper').dataset.narrow).toBe('true'))
    expect(card(1).dataset.ready).toBe('true')
    expect(screen.getByTestId('stepper-count').textContent).toBe('1/7')
    expect(screen.getByTestId('stepper-waits').textContent).toBe('owner')
  })

  it('the repository chip carries the whole name, with no width limit or «…» of its own', async () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['application-server-with-a-long-name', 'web']
    bridge()
    // Repositories are kept per Project root for the whole run: this test asks about a root of its own.
    renderCards([ticket(1, { repo: 'application-server-with-a-long-name' })], '/repo-many')
    const chip = await screen.findByTestId('ticket-repo')
    expect(chip.textContent).toBe('application-server-with-a-long-name')
    expect(chip.getAttribute('style')).toBeNull()
  })

  it('the chip of a Ticket over several repositories names every one, in the order of its Repo: lines (worfy-multi-repo-ticket 06)', async () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['lib', 'app']
    bridge()
    // epic-status gives `repo` as the last Repo: line and `repos` as all of them.
    renderCards([ticket(1, { repo: 'app', repos: ['lib', 'app'] }), ticket(2, { repo: 'lib' })], '/repo-two')
    await vi.waitFor(() => expect(screen.getAllByTestId('ticket-repo')).toHaveLength(2))
    const [several, one] = [card(1), card(2)].map((each) => each.querySelector<HTMLElement>('[data-testid="ticket-repo"]')!)
    expect(several!.textContent).toBe('lib, app')
    expect(several!.dataset.repo).toBe('lib, app')
    expect(several!.title).toBe('repositories lib, app')
    // A Ticket of one repository: its chip as before.
    expect(one!.textContent).toBe('lib')
    expect(one!.dataset.repo).toBe('lib')
    expect(one!.title).toBe('repository lib')
  })
})

// ── the card's height ────────────────────────────────────────────────────────

const base: CardInput = { num: 1, title: 'Short', state: 'open', ready: false, reason: null, meta: { lead: 'no blockers', nums: null, tail: '', attention: false } }

describe('the card is as tall as what it shows', () => {
  it('the Node is TICKET_WIDTH wide and as tall as cardHeight; the smallest card is TICKET_MIN_HEIGHT, the Node kind\'s default size', () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const cards = renderCards([ticket(1, { title: 'Short' }), ticket(2, { title: LONG_TITLE })])
    const [short, long] = cards
    expect(short!.width).toBe(TICKET_WIDTH)
    expect(short!.height).toBe(TICKET_MIN_HEIGHT)
    expect(long!.height).toBeGreaterThan(short!.height!)
    expect(cardHeight(base)).toBe(TICKET_MIN_HEIGHT)
    expect({ defaultWidth, defaultHeight }).toEqual({ defaultWidth: TICKET_WIDTH, defaultHeight: TICKET_MIN_HEIGHT })
  })

  it('a longer title, reason or blockers line takes more lines, 17, 15 and 15 px each', () => {
    const titleLines = (title: string) => (cardHeight({ ...base, title }) - TICKET_MIN_HEIGHT) / 17 + 1
    expect(titleLines(LONG_TITLE)).toBeGreaterThanOrEqual(3)
    expect(Number.isInteger(titleLines(LONG_TITLE))).toBe(true)
    const reason = cardHeight({ ...base, state: 'blocked', reason: LONG_REASON })
    const shortReason = cardHeight({ ...base, state: 'blocked', reason: 'keys' })
    expect(reason - shortReason).toBeGreaterThanOrEqual(15)
    const nums = Array.from({ length: 30 }, (_, i) => String(i + 1).padStart(2, '0')).join(', ')
    expect(cardHeight({ ...base, meta: { lead: 'blocked by ', nums, tail: ' · done', attention: false } })).toBeGreaterThan(TICKET_MIN_HEIGHT + 15)
  })

  it('a Ticket over several repositories gets room for a checks row per repository: its name on its own lines, then two lines of chips', () => {
    // One repository, or none: the one row of chips every card has room for.
    expect(cardHeight({ ...base, checkRepos: [] })).toBe(cardHeight(base))
    expect(cardHeight({ ...base, checkRepos: ['backend'] })).toBe(cardHeight(base))
    expect(checkRowsHeight([])).toBe(34)
    // Two names of 7 and 8 characters: each row is a 16 px name line, 2 px, two lines of chips (34 px); 2 px between rows.
    expect(checkRowsHeight(['backend', 'frontend'])).toBe(2 * (16 + 2 + 34) + 2)
    expect(cardHeight({ ...base, checkRepos: ['backend', 'frontend'] }) - cardHeight(base)).toBe(2 * (16 + 2 + 34) + 2 - 34)
    expect(checkRowsHeight(['lib', 'app', 'docs'])).toBe(3 * (16 + 2 + 34) + 2 * 2)
    // A name longer than the line takes more lines of its own, and the card gets them.
    const long = 'design-system-tokens-for-every-customer-facing-application'
    expect(checkRowsHeight([long, 'app']) - checkRowsHeight(['lib', 'app'])).toBeGreaterThanOrEqual(16)
    expect((checkRowsHeight([long, 'app']) - checkRowsHeight(['lib', 'app'])) % 16).toBe(0)
  })

  it('the name of a checks row has a whole line of its own and wraps, so the four chips keep their two lines', () => {
    const rule = rulesFor(css('canvas/badges/checks-badges.css'), ['.w-checks__repo'])
    expect(rule.map((each) => each.selector)).toEqual(['.w-checks > .w-checks__repo'])
    expect(rule[0]!.body).toMatch(/flex\s*:\s*1 1 100%/u)
    expect(rule[0]!.body).toMatch(/white-space\s*:\s*normal/u)
    expect(rule[0]!.body).toMatch(/line-height\s*:\s*16px/u)
  })

  it('a word longer than the line is broken inside it, as overflow-wrap: anywhere does', () => {
    const word = 'x'.repeat(200)
    expect(cardHeight({ ...base, title: word })).toBeGreaterThan(cardHeight({ ...base, title: 'x'.repeat(10) }))
  })

  it('a long path breaks after «-» and «/» as the browser does, which can take more lines than breaking anywhere', () => {
    const path = 'src/renderer/canvas/epic-arrangement-and-k-column-strip-lay'
    const at = (text: string) => textLines([{ text, font: { size: 12 } }], 206)
    // The browser draws it on 3 lines at 12 px in 206 px (the blocked reason's width).
    expect(at(path)).toBeGreaterThanOrEqual(3)
    // Never fewer lines than breaking at white space only.
    expect(at(path)).toBeGreaterThanOrEqual(at(path.replace(/[-/]/gu, 'x')))
    // Four parts of about 60-67 px in 100 px: one part a line, where breaking anywhere would fill three.
    expect(textLines([{ text: 'aaaaaaaa-aaaaaaaa-aaaaaaaa-aaaaaaaa', font: { size: 12 } }], 100)).toBe(4)
  })

  it('the character widths stay at or above what the UI fonts draw', () => {
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i))
    const floor = (chars: readonly string[], em: number, label: string) => {
      for (const ch of chars) expect(charEm(ch), `${label} ${ch}`).toBeGreaterThanOrEqual(em)
    }
    floor([...'abcdeghknopqsuvxyz'], 0.62, 'Latin small')
    floor([...'ABCDEFGHKLNOPQRSTUVXYZ'], 0.78, 'Latin capital')
    floor([...'0123456789-"'], 0.66, 'digit or sign')
    floor(range(0x430, 0x44f), 0.66, 'Cyrillic small')
    floor(range(0x410, 0x42f), 0.78, 'Cyrillic capital')
    floor(['W', 'M', 'm', String.fromCodePoint(0x428)], 0.95, 'wide')
    // Symbols and emoji, such as the check marks of a verdict.
    floor([0x2600, 0x2705, 0x274c, 0x1f600].map((code) => String.fromCodePoint(code)), 1.5, 'emoji')
    for (const ch of 'aZ0-') expect(charEm(ch, true), `monospace ${ch}`).toBeGreaterThanOrEqual(0.62)
  })

  it('room for the Stage names the Project uses: a long custom name takes another line of the top row', () => {
    const custom = ['Waiting to start for a really long while', 'Implementing', 'Done']
    expect(cardHeight({ ...base, stages: custom })).toBeGreaterThan(cardHeight(base))
    expect(cardHeight({ ...base, state: 'done', stages: custom })).toBe(cardHeight({ ...base, state: 'done' }))
  })

  it('room for a long Waits: value, a repository name and the Ready chip in the top row', () => {
    expect(cardHeight({ ...base, waits: 'the owner of the payment provider account, after the vendor answers' })).toBeGreaterThan(cardHeight(base))
    expect(cardHeight({ ...base, repo: 'x'.repeat(60) })).toBeGreaterThan(cardHeight(base))
    // Ready fits beside a short card's stepper; beside a repository chip it goes to a row of its own.
    expect(cardHeight({ ...base, ready: true })).toBe(cardHeight(base))
    expect(cardHeight({ ...base, repo: 'abcdefghij', ready: true })).toBeGreaterThan(cardHeight({ ...base, repo: 'abcdefghij' }))
  })

  it('CONTENT_WIDTH is the card less its 1 px border and 10 px padding on each side', () => {
    expect(CONTENT_WIDTH).toBe(TICKET_WIDTH - 22)
  })

  // The approvals chip (worfy-pr-review ticket 03, Q5 (a)): drawn by the review threads badge (its own test,
  // review-threads-badge.test.tsx); here only the room the card gets for it. REVIEW_LINE itself does not grow.
  it('a card whose open PR is short of approvals gets one review line of its own for the chip; at ✓ none', async () => {
    const { reviewChipsOf } = await import('../../src/renderer/canvas/badges/review-threads')
    const approvals = { have: 1, need: 2, source: 'ruleset', codeOwnersPending: [], stale: 0, lastPushNeedsOther: false, moreRules: false, decision: 'review-required', reviewers: [] } as const
    const pull = { repo: 'example-org/app', number: 7, title: 'PR 7', url: 'https://github.com/example-org/app/pull/7', isDraft: false, author: 'dev-me', headRefName: 'demo/01', headRefOid: 'sha7', createdAt: '2026-11-08T10:00:00Z', updatedAt: '2026-11-09T10:00:00Z', ci: 'passing', reviewDecision: null, mergeStateStatus: 'CLEAN', additions: null, deletions: null, viaTeam: false, unresolvedThreads: 0, newSinceSeen: 0, lastActivityAt: '2026-11-09T10:00:00Z', threads: [], comments: [] } as const
    const inbox = (row: Record<string, unknown>) => ({ projectId: 'p', enabled: true, viewer: 'dev-me', groups: [{ group: 'waiting' as const, rows: [{ ...pull, ...row } as never] }], readAt: null, nextSearchAt: null, error: null, notice: null })
    const tickets = [ticket(1, { pr: 7 })]
    const room = (row: Record<string, unknown>) => cardHeight({ ...base, reviewChips: reviewChipsOf(inbox(row), tickets)['demo/1'] ?? 0 }) - cardHeight(base)
    expect(REVIEW_LINE).toBe(18)
    expect(room({ approvals })).toBe(REVIEW_LINE)
    expect(room({ approvals: { ...approvals, need: null, source: 'hidden' } })).toBe(REVIEW_LINE)
    expect(room({ approvals: { ...approvals, have: 2, decision: 'approved' } })).toBe(0)
    expect(room({ reviewDecision: 'CHANGES_REQUESTED', approvals: { ...approvals, decision: 'changes-requested' } })).toBe(2 * REVIEW_LINE)
    expect(room({})).toBe(0)
  })
})

describe('the second line of actions of a card with Changes (worfy-changes-view ticket 03)', () => {
  it('a Ticket in work, with a Branch: line or from a worktree branch shows Changes; an open or done one with none does not', () => {
    expect(showsChanges({ state: 'work' })).toBe(true)
    expect(showsChanges({ state: 'open', branch: 'feature/cart' })).toBe(true)
    expect(showsChanges({ state: 'done', fromBranch: 'demo/04' })).toBe(true)
    expect(showsChanges({ state: 'open', branch: '', fromBranch: null })).toBe(false)
    expect(showsChanges({ state: 'done' })).toBe(false)
    expect(showsChanges({ state: 'blocked', branch: null })).toBe(false)
  })

  it('such a card has one more line of actions, 4 px and a 20 px button; the others keep their height', () => {
    expect(ACTIONS_LINE).toBe(24)
    expect(cardHeight({ ...base, state: 'work', changes: true }) - cardHeight({ ...base, state: 'work' })).toBe(ACTIONS_LINE)
    expect(cardHeight({ ...base, changes: false })).toBe(TICKET_MIN_HEIGHT)
  })

  it('the layout gives that line by the Ticket: a card in work is ACTIONS_LINE taller than an open one', () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const cards = renderCards([ticket(1, { title: 'Short' }), ticket(2, { title: 'Short', state: 'work', statusRaw: 'claimed' }), ticket(3, { title: 'Short', branch: 'feature/cart' })])
    expect(cards.map((node) => node.height)).toEqual([TICKET_MIN_HEIGHT, TICKET_MIN_HEIGHT + ACTIONS_LINE, TICKET_MIN_HEIGHT + ACTIONS_LINE])
  })

  it('the action row wraps, right-aligned, within the card: the rule the second line is for', () => {
    const rules = rulesFor(css('canvas/epic-frame.css'), ['.w-ticket__actions']).filter((rule) => rule.selector === '.w-ticket__actions')
    const body = rules.map((rule) => rule.body).join('')
    expect(body).toMatch(/flex-wrap:\s*wrap/u)
    expect(body).toMatch(/justify-content:\s*flex-end/u)
    expect(body).toMatch(/max-width:\s*100%/u)
    expect(body).toMatch(/row-gap:\s*4px/u)
  })
})

describe('the mark of Unknown side effects (worfy-continuity ticket 07)', () => {
  it('a card in work that the Autopilot state marks draws «unknown side effects» with the calls in its tooltip, and has the room for it', () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const projectId = `p-card-${(project += 1)}`
    takeMarks({ projectId, unknownSideEffects: [{ epic: 'demo', ticket: 1, actions: ['gh pr merge 41'] }, { epic: 'demo', ticket: 2, actions: ['git push origin demo/02'] }] })
    const model: WorkflowModel = {
      root: ROOT,
      epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }],
      // 02 is done by now: a mark of a Ticket no longer in work draws nothing.
      tickets: [ticket(1, { state: 'work', statusRaw: 'claimed' }), ticket(2, { state: 'done', statusRaw: 'done' }), ticket(3, { state: 'work', statusRaw: 'claimed' })],
      error: null,
      branchErrors: [],
    }
    const nodes = buildEpicNodes(projectId, ROOT, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}, [], {}, { sideEffects: { 'demo/1': true, 'demo/2': true } })
    const cards = nodes.filter((node) => node.type === 'ticket')
    render(
      <ReactFlowProvider>
        {cards.map((node) => (
          <TicketNode key={node.id} {...({ id: node.id, data: node.data, selected: false } as unknown as CanvasNodeProps)} />
        ))}
      </ReactFlowProvider>,
    )
    const marks = screen.getAllByTestId('ticket-unknown-side-effects')
    expect(marks).toHaveLength(1)
    expect(card(1).contains(marks[0]!)).toBe(true)
    expect(marks[0]!.textContent).toBe('unknown side effects')
    expect(marks[0]!.getAttribute('title')).toBe('gh pr merge 41 may or may not have run. Check it, then choose Checked, include')
    const height = (num: number) => cards.find((node) => (node.data as unknown as { node: { data: { ticket: Ticket } } }).node.data.ticket.num === num)!.height!
    expect(height(1) - height(3)).toBe(SIDE_EFFECTS_LINE)
    expect(cardHeight({ ...base, state: 'work', sideEffects: true }) - cardHeight({ ...base, state: 'work' })).toBe(SIDE_EFFECTS_LINE)
    expect(cardHeight({ ...base, state: 'done', sideEffects: true })).toBe(cardHeight({ ...base, state: 'done' }))
  })
})

describe('the line of the share of the week (worfy-limits-ledger ticket 10)', () => {
  it('a card the ledger has tokens for is LIMITS_LINE taller, 2 px and the 16 px chip; the others keep their height', () => {
    expect(LIMITS_LINE).toBe(18)
    expect(cardHeight({ ...base, limits: true }) - cardHeight(base)).toBe(LIMITS_LINE)
    expect(cardHeight({ ...base, limits: false })).toBe(TICKET_MIN_HEIGHT)
  })

  it("the layout gives the line only to a card the ledger's snapshot names", () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const model: WorkflowModel = { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets: [ticket(1, { title: 'Short' }), ticket(2, { title: 'Short' })], error: null, branchErrors: [] }
    const nodes = buildEpicNodes(`p-card-${(project += 1)}`, ROOT, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}, [], {}, { limits: { 'demo/1': true } })
    expect(nodes.filter((node) => node.type === 'ticket').map((node) => node.height)).toEqual([TICKET_MIN_HEIGHT + LIMITS_LINE, TICKET_MIN_HEIGHT])
  })

  it('the chip stands out of the row of badges and actions, at the bottom of the room the slots get only while they hold it', () => {
    const rules = rulesFor(css('canvas/badges/limits-share.css'), ['.w-limits-share'])
    const slots = rules.find((rule) => rule.selector === '.w-ticket__slots:has(.w-limits-share)')!.body
    expect(slots).toMatch(/position:\s*relative/u)
    expect(slots).toMatch(new RegExp(`padding-bottom:\\s*${LIMITS_LINE}px`, 'u'))
    const chip = rules.find((rule) => rule.selector === '.w-ticket__slots .w-limits-share')!.body
    expect(chip).toMatch(/position:\s*absolute/u)
    expect(chip).toMatch(/bottom:\s*0/u)
    const own = rules.find((rule) => rule.selector === '.w-limits-share')!.body
    expect(own).toMatch(/height:\s*16px/u)
    expect(own).toMatch(/white-space:\s*nowrap/u)
  })
})

// ── the status line of the agent working on the Ticket (worfy-agent-activity ticket 06) ──────────────────────────────

// The card takes the agents bound to its Ticket from the Bindings the Canvas resolves (workflow-bindings.ts,
// ticketAgentsOf → setTicketAgents), and the line from their live events (agent-status.ts): a Session's main thread while
// its turn runs, a running Subagent's own line. These tests feed the stores the app feeds: main's views of the Sessions
// (acceptSessionNodeView) and the Sessions' events (acceptAgentEvent).
describe('the status line of the agent working on the Ticket', () => {
  const T0 = Date.parse('2026-12-05T10:00:00.000Z')
  let version = 1_000_000
  let count = 0
  /** Ids of their own for each test: the stores of views and events are the window's. */
  const unique = (name: string): string => `${name}-${String((count += 1))}`
  const send = (sessionId: string, ...events: AgentEvent[]) => act(() => events.forEach((event) => acceptAgentEvent({ sessionId, event })))
  /** main's view of the Session `sessionId` worfy runs on a Session Node, in `state`. */
  const view = (projectId: string, sessionId: string, state: SessionNodeView['state']) =>
    act(() => acceptSessionNodeView({ projectId, nodeId: `session:${sessionId}`, vendor: 'claude', sessionId, sdkSessionId: sessionId, state, error: null, cwd: ROOT, model: null, version: (version += 1) }))
  const prompt = (at: number): AgentEvent => ({ type: 'prompt', text: 'Ship it', at })
  const call = (id: string, name: string, input: unknown, at: number, parent: string | null = null): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: parent, at })
  const answered = (id: string, at: number, parent: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId: parent, at })
  const session = (sessionId: string): BoundAgent => ({ sessionId, agentId: null, lineKey: null })

  function bridgeWithViews(): void {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => {
        if (channel === 'pipeline.get') return Promise.resolve({ ok: true, value: snapshot })
        if (channel === 'checks.repos') return Promise.resolve({ ok: true, value: { mode: 'full', repos: [{ name: 'repo', path: `${ROOT}/repo` }] } })
        if (channel === 'sessions.views') return Promise.resolve({ ok: true, value: { views: [] } })
        return Promise.resolve({ ok: true, value: { closed: true } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
  }

  /** The cards of `tickets` in a Project of their own, laid out with `agentLines` as the Canvas lays them. */
  function drawCards(projectId: string, tickets: Ticket[], agentLines?: Record<string, true>) {
    const model: WorkflowModel = { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets, error: null, branchErrors: [] }
    const nodes = buildEpicNodes(projectId, ROOT, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}, [], {}, agentLines === undefined ? undefined : { agentLines })
    const cards = nodes.filter((node) => node.type === 'ticket')
    render(
      <ReactFlowProvider>
        {cards.map((node) => (
          <TicketNode key={node.id} {...({ id: node.id, data: node.data, selected: false } as unknown as CanvasNodeProps)} />
        ))}
      </ReactFlowProvider>,
    )
    return cards
  }

  const lineOf = (num: number) => card(num).querySelector<HTMLElement>('[data-testid="ticket-agent-line"]')
  const textOf = (num: number) => card(num).querySelector<HTMLElement>('[data-testid="ticket-agent-line-text"]')?.textContent ?? null
  const timeOf = (num: number) => card(num).querySelector<HTMLElement>('[data-testid="ticket-agent-line-time"]')?.textContent ?? null
  const moreOf = (num: number) => card(num).querySelector<HTMLElement>('[data-testid="ticket-agent-more"]')

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('one working agent: the card says what it does now and for how long; once its turn ended, the card is as before', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 3000)
    bridgeWithViews()
    const projectId = unique('p-agent-one')
    const sessionId = unique('s-ship')
    setTicketAgents(projectId, { 'demo/1': [session(sessionId)] })
    view(projectId, sessionId, 'busy')
    send(sessionId, prompt(T0), call('t1', 'Read', { file_path: '/repo/src/deep/folder/notes.md' }, T0 + 1000))
    drawCards(projectId, [ticket(1, { state: 'work', statusRaw: 'claimed' }), ticket(2, { state: 'work', statusRaw: 'claimed' })])
    expect(textOf(1)).toBe('Reading notes.md')
    expect(timeOf(1)).toBe('· 2 s')
    expect(lineOf(1)!.title).toBe('Reading notes.md')
    expect(moreOf(1)).toBeNull()
    // One line of 16 px under the title, which neither grows nor shrinks: the room AGENT_LINE gives it.
    const row = card(1).querySelector<HTMLElement>('[data-testid="ticket-agent"]')!
    expect(row.previousElementSibling?.className).toBe('w-ticket__title')
    expect([row.style.height, row.style.lineHeight, row.style.flex]).toEqual(['16px', '16px', '0 0 auto'])
    // A Ticket no working agent is bound to has no line.
    expect(lineOf(2)).toBeNull()
    act(() => vi.advanceTimersByTime(2000))
    expect(timeOf(1)).toBe('· 4 s')
    // The next step: its text, the count started again.
    send(sessionId, answered('t1', T0 + 5000), call('t2', 'Bash', { command: 'pnpm lint' }, T0 + 5000))
    expect(textOf(1)).toBe('Running pnpm lint')
    expect(timeOf(1)).toBe('· 0 s')
    // The turn ended (main says idle): no line.
    view(projectId, sessionId, 'idle')
    expect(lineOf(1)).toBeNull()
  })

  it('a Session waiting for the user\'s answer still has its line; a Session worfy does not run gives none', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 3000)
    bridgeWithViews()
    const projectId = unique('p-agent-wait')
    const waiting = unique('s-wait')
    const longStep = unique('s-long')
    const outside = unique('s-outside')
    setTicketAgents(projectId, { 'demo/1': [session(waiting)], 'demo/2': [session(outside)], 'demo/3': [session(longStep)] })
    // A window opened during the wait has no event of the Session at all, the request's included: main's state says
    // the Session waits, and so does the line, as on its Session Node.
    view(projectId, waiting, 'needs_permission')
    // A window opened during one long step has none of its events either: the turn runs, «Thinking…» as on the Node.
    view(projectId, longStep, 'busy')
    // Events of a Session with no view of main's (a Session run outside worfy has none): no line.
    send(outside, prompt(T0), call('t9', 'Read', { file_path: '/repo/a.md' }, T0 + 1000))
    drawCards(projectId, [1, 2, 3].map((num) => ticket(num, { state: 'work', statusRaw: 'claimed' })))
    expect(textOf(1)).toBe('Waiting for your permission')
    expect(lineOf(2)).toBeNull()
    expect(textOf(3)).toBe('Thinking…')
    // The layout gives both of them the room.
    const { result } = renderHook(() => useTicketsWithAgentLine(projectId))
    expect(JSON.parse(result.current)).toEqual({ 'demo/1': true, 'demo/3': true })
  })

  it('two working agents: the line of the one whose step began later, and «+1»', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 4000)
    bridgeWithViews()
    const projectId = unique('p-agent-two')
    const implementer = unique('s-impl')
    const orchestrator = unique('s-orch')
    // The implementer's Session, and a reviewer: a running Subagent of another Session, bound to the same Ticket.
    setTicketAgents(projectId, { 'demo/1': [session(implementer), { sessionId: orchestrator, agentId: 'a-review', lineKey: 'toolu_review' }] })
    view(projectId, implementer, 'busy')
    send(implementer, prompt(T0), call('t1', 'Read', { file_path: '/repo/src/a.ts' }, T0 + 1000))
    send(orchestrator, prompt(T0), call('toolu_review', 'Agent', { subagent_type: 'reviewer', description: 'Review 01' }, T0 + 500), call('t2', 'Bash', { command: 'pnpm test' }, T0 + 2000, 'toolu_review'))
    drawCards(projectId, [ticket(1, { state: 'work', statusRaw: 'claimed' })])
    expect(textOf(1)).toBe('Running pnpm test')
    expect(moreOf(1)!.textContent).toBe('+1')
    expect(moreOf(1)!.title).toBe('1 more agent works on this Ticket')
    // The implementer's next step is the newer one now: its line, still «+1».
    send(implementer, answered('t1', T0 + 3000), call('t3', 'Edit', { file_path: '/repo/src/b.ts' }, T0 + 3000))
    expect(textOf(1)).toBe('Editing b.ts')
    expect(moreOf(1)!.textContent).toBe('+1')
    // The implementer's turn ended: the reviewer's line alone, with no «+1».
    view(projectId, implementer, 'idle')
    expect(textOf(1)).toBe('Running pnpm test')
    expect(moreOf(1)).toBeNull()
  })

  it('no working agent: the card is as it was before the line — no line, the height of a card without it', () => {
    bridgeWithViews()
    const projectId = unique('p-agent-none')
    const idle = unique('s-idle')
    setTicketAgents(projectId, { 'demo/1': [session(idle)] })
    view(projectId, idle, 'idle')
    const cards = drawCards(projectId, [ticket(1, { title: 'Short' })])
    expect(lineOf(1)).toBeNull()
    expect(card(1).querySelector('[data-testid="ticket-agent"]')).toBeNull()
    expect(cards[0]!.height).toBe(TICKET_MIN_HEIGHT)
  })

  it('the layout names a card only while its line is shown', () => {
    bridgeWithViews()
    const projectId = unique('p-agent-layout')
    const busy = unique('s-busy')
    const idle = unique('s-idle')
    setTicketAgents(projectId, { 'demo/1': [session(busy)], 'demo/2': [session(idle)] })
    view(projectId, busy, 'busy')
    view(projectId, idle, 'idle')
    send(busy, prompt(T0))
    const { result } = renderHook(() => useTicketsWithAgentLine(projectId))
    expect(JSON.parse(result.current)).toEqual({ 'demo/1': true })
    view(projectId, busy, 'idle')
    expect(JSON.parse(result.current)).toEqual({})
  })
})

describe('the room of the agent status line', () => {
  it('a card with the line is AGENT_LINE taller, its 16 px line and the 4 px gap; the others keep their height', () => {
    expect(AGENT_LINE).toBe(20)
    expect(cardHeight({ ...base, agentLine: true }) - cardHeight(base)).toBe(AGENT_LINE)
    expect(cardHeight({ ...base, agentLine: false })).toBe(TICKET_MIN_HEIGHT)
  })

  it('the layout gives the room only to a card whose line is shown, and the card under it starts below it', () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const model: WorkflowModel = { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets: [ticket(1, { title: 'Short' }), ticket(2, { title: 'Short' })], error: null, branchErrors: [] }
    const nodes = buildEpicNodes(`p-card-${(project += 1)}`, ROOT, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}, [], {}, { agentLines: { 'demo/1': true } })
    const [first, second] = nodes.filter((node) => node.type === 'ticket')
    expect([first!.height, second!.height]).toEqual([TICKET_MIN_HEIGHT + AGENT_LINE, TICKET_MIN_HEIGHT])
    // One column: the second card stands under the first, past its whole height.
    expect(second!.position.x).toBe(first!.position.x)
    expect(second!.position.y).toBeGreaterThanOrEqual(first!.position.y + first!.height!)
  })
})

describe('a Subagent of an Autopilot run or a Run wave: from its Node on the Canvas to the line on the card', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('the Subagent Node gives the id its steps carry (its Agent call), and the card of its Ticket shows its line', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const T0 = Date.parse('2026-12-05T11:00:00.000Z')
    vi.setSystemTime(T0 + 3000)
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const projectId = `p-card-${(project += 1)}`
    const orchestrator = `s-orchestrator-${project}`
    // The Orchestrator's live events: an implementer started by its Agent call, then a step of it.
    const events: AgentEvent[] = [
      { type: 'prompt', text: '/epic-wave demo', at: T0 },
      { type: 'tool_use', id: 'toolu_impl', name: 'Agent', input: { subagent_type: 'implementer', description: 'Ship demo 01' }, parentToolUseId: null, at: T0 + 500 },
      { type: 'subagent', phase: 'started', taskId: 'task-impl', toolUseId: 'toolu_impl', description: 'Ship demo 01', subagentType: 'implementer', status: null, summary: null, isBackgrounded: false, taskType: 'local_agent', at: T0 + 500 },
      { type: 'tool_use', id: 'toolu_step', name: 'Bash', input: { command: 'pnpm typecheck' }, parentToolUseId: 'toolu_impl', at: T0 + 1000 },
    ]
    act(() => events.forEach((event) => acceptAgentEvent({ sessionId: orchestrator, event })))
    // Its tree, with the id of its transcript file, which its Binding is kept by, as the Subagent tree reads it.
    const tree = treeOf(undefined, events).map((info) => ({ ...info, agentId: 'a-impl' }))
    expect(tree.map((info) => [info.toolUseId, info.status])).toEqual([['toolu_impl', 'running']])
    const layout = { nodes: [{ id: `session:${orchestrator}`, kind: 'orchestrator', x: 0, y: 0, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: orchestrator } }], viewport: { x: 0, y: 0, zoom: 1 } }
    const subagentNodes = buildSubagentNodes(projectId, layout, new Map([[orchestrator, tree]]), {})
    const lookup = new Map(subagentNodes.map((node) => [node.id, node as unknown as { type?: string; data: Record<string, unknown> }]))
    // What the Binding source reads off React Flow's Nodes, and what it publishes for the card.
    const present = parsePresentSubagents(presentSubagents(lookup))
    expect(present).toEqual([expect.objectContaining({ sessionId: orchestrator, agentId: 'a-impl', running: true, lineKey: 'toolu_impl' })])
    const bindings = new Map<string, Binding>([[`${orchestrator}/a-impl`, { target: { kind: 'ticket', epic: 'demo', num: 1 }, source: 'claim', detail: 'ticket claim demo 01' }]])
    setTicketAgents(projectId, ticketAgentsOf(bindings, present))
    const model: WorkflowModel = { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets: [ticket(1, { state: 'work', statusRaw: 'claimed' })], error: null, branchErrors: [] }
    const cards = buildEpicNodes(projectId, ROOT, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}).filter((node) => node.type === 'ticket')
    render(
      <ReactFlowProvider>
        {cards.map((node) => (
          <TicketNode key={node.id} {...({ id: node.id, data: node.data, selected: false } as unknown as CanvasNodeProps)} />
        ))}
      </ReactFlowProvider>,
    )
    expect(card(1).querySelector('[data-testid="ticket-agent-line-text"]')?.textContent).toBe('Running pnpm typecheck')
  })
})

describe('the frame laid out before the line came (epics.ts cache)', () => {
  it('the same Project and Epic laid out again with a line: the card grows, the cached frame is not reused', () => {
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const projectId = `p-card-${(project += 1)}`
    const model: WorkflowModel = { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets: [ticket(1, { title: 'Short' }), ticket(2, { title: 'Short' })], error: null, branchErrors: [] }
    const empty = { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }
    const heights = (agentLines: Record<string, true>) =>
      buildEpicNodes(projectId, ROOT, model, empty, {}, [], {}, { agentLines })
        .filter((node) => node.type === 'ticket')
        .map((node) => node.height)
    expect(heights({})).toEqual([TICKET_MIN_HEIGHT, TICKET_MIN_HEIGHT])
    expect(heights({ 'demo/1': true })).toEqual([TICKET_MIN_HEIGHT + AGENT_LINE, TICKET_MIN_HEIGHT])
    expect(heights({})).toEqual([TICKET_MIN_HEIGHT, TICKET_MIN_HEIGHT])
  })
})

describe('which agents a Ticket card reads (workflow-bindings.ts)', () => {
  const claim = (num: number): Binding => ({ target: { kind: 'ticket', epic: 'demo', num }, source: 'claim', detail: null })
  it('every Session bound to a Ticket, and each running Subagent on the Canvas bound to one; an Epic gives no Ticket an agent', () => {
    const bindings = new Map<string, Binding>([
      ['s1', claim(1)],
      ['s2', { target: { kind: 'epic', epic: 'demo' }, source: 'skill', detail: '/epic-wave demo' }],
      ['s2/a1', claim(1)],
      ['s2/a2', claim(2)],
      ['s2/a3', claim(3)],
    ])
    const subagents = [
      { nodeId: 'n1', sessionId: 's2', agentId: 'a1', running: true, lineKey: 'toolu_1' },
      // Done: works no more.
      { nodeId: 'n2', sessionId: 's2', agentId: 'a2', running: false, lineKey: 'toolu_2' },
      // Its Agent call unknown and no id of its own to name its steps by.
      { nodeId: 'n3', sessionId: 's2', agentId: 'a3', running: true },
    ]
    expect(ticketAgentsOf(bindings, subagents)).toEqual({
      'demo/1': [
        { sessionId: 's1', agentId: null, lineKey: null },
        { sessionId: 's2', agentId: 'a1', lineKey: 'toolu_1' },
      ],
    })
  })
})

// ── the count of returns (worfy-ticket-path ticket 04) ───────────────────────

/** A path read by main's reader with `returnCount` returns, as `ticketPath.changed` carries it. */
const readPath = (ticketId: string, returnCount: number) => ({
  state: 'read' as const,
  path: { ticket: ticketId, done: false, attempts: [], stages: [], returns: [], arcs: [], returnCount, unknownReturns: 0, journal: null },
  at: 1,
  problems: [],
})

/** This Machine's preload that answers the Pipeline and the checks, keeps every call and fires main's events. */
function watchingBridge() {
  const calls: { channel: string; input: unknown }[] = []
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      if (channel === 'pipeline.get') return Promise.resolve({ ok: true, value: snapshot })
      if (channel === 'checks.repos') return Promise.resolve({ ok: true, value: { mode: 'full', repos: repoNames.map((name) => ({ name, path: `${ROOT}/${name}` })) } })
      if (channel === 'ticketPath.open') return Promise.resolve({ ok: true, value: { watching: true } })
      return Promise.resolve({ ok: true, value: { closed: true } })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      next += 1
      handlers.set(next, { channel, handler })
      return next
    },
    off: (id: number) => void handlers.delete(id),
  } as unknown as WorfyBridge
  const emit = (channel: string, payload: unknown) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  return { calls, emit }
}

describe('the count of returns on the card (worfy-ticket-path ticket 04)', () => {
  it('↺ until the reader has read the path, then ↺N with the number in its label; a Ticket that went back from a later Stage has ↺N too', async () => {
    snapshot = {
      root: ROOT,
      pipeline: PIPELINE,
      tickets: [on('implementing', { num: 1, rework: true }), on('ci', { num: 2 }), on('ci', { num: 3 })],
      error: null,
    }
    repoNames = ['repo']
    const main = watchingBridge()
    const cards = renderCards([ticket(1, { state: 'work', statusRaw: 'claimed' }), ticket(2, { state: 'work', statusRaw: 'claimed' }), ticket(3, { state: 'work', statusRaw: 'claimed' })])
    const projectId = (cards[0]!.data as unknown as { node: { data: { projectId: string } } }).node.data.projectId
    await waitFor(() => expect(card(1).querySelector('[data-testid="ticket-stepper"]')).not.toBeNull())
    // The window watches the Project, so main reads its Tickets in work; no Ticket is asked for by itself.
    await waitFor(() => expect(main.calls.filter((call) => call.channel === 'ticketPath.open')).toEqual([{ channel: 'ticketPath.open', input: { projectId } }]))
    expect(main.calls.filter((call) => call.channel === 'ticketPath.get')).toEqual([])
    const flag = (num: number) => card(num).querySelector<HTMLElement>('[data-testid="stepper-rework"]')
    // Not read yet: the flag of rework as before, with no count; nothing on the Tickets without rework.
    expect(flag(1)!.textContent).toBe('↺')
    // On the Card the flag is the button of the Ticket's path (worfy-ticket-path ticket 05): its words say so.
    expect(flag(1)!.getAttribute('aria-label')).toBe('rework: show the path')
    expect(flag(2)).toBeNull()

    act(() => {
      main.emit('ticketPath.changed', { projectId, ticket: 'demo/01', state: readPath('demo/01', 3) })
      main.emit('ticketPath.changed', { projectId, ticket: 'demo/02', state: readPath('demo/02', 1) })
      main.emit('ticketPath.changed', { projectId, ticket: 'demo/03', state: readPath('demo/03', 0) })
      // Another Project's path changes nothing here.
      main.emit('ticketPath.changed', { projectId: 'p-other', ticket: 'demo/03', state: readPath('demo/03', 5) })
    })
    expect(flag(1)!.textContent).toBe('↺3')
    expect(flag(1)!.getAttribute('aria-label')).toBe('3 returns to an earlier Stage: show the path')
    expect(flag(1)!.dataset.returns).toBe('3')
    expect(card(1).querySelector<HTMLElement>('[data-testid="ticket-stepper"]')!.title).toBe('Implementing · rework · 3 returns · waits for agent · Stage 2 of 7')
    // On CI after one return: the count, though the Ticket is not in rework now.
    expect(flag(2)!.textContent).toBe('↺1')
    expect(flag(2)!.getAttribute('aria-label')).toBe('1 return to an earlier Stage: show the path')
    expect(flag(3)).toBeNull()
    expect(await axeViolations(card(1))).toEqual([])
    expect(await axeViolations(card(2))).toEqual([])

    // A path main could not read again: back to what the Stage says.
    act(() => main.emit('ticketPath.changed', { projectId, ticket: 'demo/01', state: { state: 'failed', reason: 'gh is not signed in', at: 2 } }))
    expect(flag(1)!.textContent).toBe('↺')
  })

  it('the room for ↺12: wider than ↺, so it never takes the room of the Stage name or whom the Ticket waits for; a Ticket without returns keeps its height', () => {
    const work: CardInput = { ...base, state: 'work' }
    // Without a count, or with none, the card is as tall as before.
    for (const state of ['open', 'work', 'blocked', 'done'] as const) {
      expect(cardHeight({ ...base, state, returns: 0 }), state).toBe(cardHeight({ ...base, state }))
      expect(cardHeight({ ...base, state, returns: undefined }), state).toBe(cardHeight({ ...base, state }))
    }
    // Whom the Ticket waits for, a character longer each time: ↺12 needs another line of the top row sooner than ↺.
    const waits = Array.from({ length: 80 }, (_, at) => 'w'.repeat(at + 1))
    const taller = waits.filter((each) => cardHeight({ ...work, waits: each, returns: 12 }) > cardHeight({ ...work, waits: each }))
    expect(taller.length).toBeGreaterThan(0)
    for (const each of waits) expect(cardHeight({ ...work, waits: each, returns: 12 })).toBeGreaterThanOrEqual(cardHeight({ ...work, waits: each }))
    // A done Ticket read before it left work shows its count too, and has the room for it beside a long last Stage.
    const names = Array.from({ length: 80 }, (_, at) => ['Queued', 'Implementing', 'D'.repeat(at + 1)])
    const doneTaller = names.filter((stages) => cardHeight({ ...base, state: 'done', stages, returns: 12 }) > cardHeight({ ...base, state: 'done', stages }))
    expect(doneTaller.length).toBeGreaterThan(0)
    // No returns, over the same long rows: every card keeps its height, in work or not.
    for (const state of ['open', 'work', 'blocked', 'done'] as const) {
      for (const each of waits) expect(cardHeight({ ...base, state, waits: each, returns: 0 }), `${state}, waits ${each.length}`).toBe(cardHeight({ ...base, state, waits: each }))
      for (const stages of names) expect(cardHeight({ ...base, state, stages, returns: 0 }), `${state}, Stage ${stages[2]!.length}`).toBe(cardHeight({ ...base, state, stages }))
    }

    // The layout gives the room by the reader's counts: only the card with ↺12 is taller.
    snapshot = { root: ROOT, pipeline: PIPELINE, tickets: [], error: null }
    repoNames = ['repo']
    bridge()
    const at = taller[0]!
    const model: WorkflowModel = {
      root: ROOT,
      epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }],
      tickets: [ticket(1, { title: 'Short', state: 'work', statusRaw: 'claimed', waits: at }), ticket(2, { title: 'Short', state: 'work', statusRaw: 'claimed', waits: at })],
      error: null,
      branchErrors: [],
    }
    const nodes = buildEpicNodes(`p-card-${(project += 1)}`, ROOT, model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}, [], {}, { returns: { 'demo/1': 12 } })
    const [twelve, none] = nodes.filter((node) => node.type === 'ticket').map((node) => node.height!)
    expect(twelve! - none!).toBe(cardHeight({ ...work, waits: at, returns: 12 }) - cardHeight({ ...work, waits: at }))
    expect(twelve).toBeGreaterThan(none!)
  })

  it('a Ticket in Done without returns has the room of its path button ↺ (worfy-ticket-path ticket 05)', () => {
    // Over a last Stage a character longer each time: the first name that takes another line with ↺1, and without a count.
    const names = Array.from({ length: 120 }, (_, at) => ['Queued', 'Implementing', 'D'.repeat(at + 1)])
    const oneLine = cardHeight({ ...base, state: 'done', stages: ['Queued', 'Implementing', 'Done'] })
    const firstTaller = (returns: number | undefined): number => names.findIndex((stages) => cardHeight({ ...base, state: 'done', stages, returns }) > oneLine)
    const withCount = firstTaller(1)
    expect(withCount).toBeGreaterThan(0)
    // ↺ is one digit narrower than ↺1: the card without a count wraps at most a character later, not at the width of a
    // whole flag later — its row already holds the button.
    expect(firstTaller(undefined) - withCount).toBeGreaterThanOrEqual(0)
    expect(firstTaller(undefined) - withCount).toBeLessThanOrEqual(1)
    expect(firstTaller(0)).toBe(firstTaller(undefined))
  })
})
