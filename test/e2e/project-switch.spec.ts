// The change of Project in one window (worfy-polish ticket 506): two Projects of this Machine. `big` has the
// size of worfy's own repository — 95 Epics, 35 of them with work left, 2002 Tickets, 0.8 MB of JSON — and
// its `epic-status` answers after half a second, as the real one does there; its Sessions history is long
// (many-epics.ts). `small` has 3 Epics. Each has an Orchestrator with a conversation. The window goes from one
// to the other and back by the Project switcher, once on the Session view and once on the Canvas.
//
// It measures, and does not judge a time — the numbers depend on the load of the machine. For each switch:
// the time from the click to each main part of the new Project on screen, the sum of the layout shifts
// (PerformanceObserver, `layout-shift`) with the elements that moved, and what the main area, the Epics of the
// sidebar and the section In work showed frame by frame: the Project before, a placeholder with its words, an
// empty list, the new Project. A placeholder in place of a whole view moves no element, so the shifts do not
// count it; these steps do. The numbers are printed, a line per switch, and attached to the test as
// `project-switch-<view>.json`. The first switch to `big` is its first opening in the window; every later one
// returns to a Project the window has shown, and goes from the one straight to the other: no placeholder, no empty
// conversation, Canvas or list between them. On the first opening the Project before stays until the parts of the new
// one are read, HOLD_MS at most (src/renderer/projects/switch-hold.ts): the same holds unless that limit ran out. That,
// not a time, is what the test fails on.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { canvasReady, launchApp, showSidebarSection } from './helpers'
import { claudeProjectFolder, writeSessionHistory } from './many-epics'
import { ms } from '../time-scale'
import { HOLD_MS } from '../../src/renderer/projects/hold-limit'

test.setTimeout(ms(240_000))

const SIZE = { width: 1400, height: 900 }
/** How often the window goes to `big` and back; the first time is the first opening of `big`. */
const ROUNDS = 4
/** How long after its last part a switch is watched for shifts that come late. */
const WATCH_AFTER_MS = 2000

interface Fixture {
  id: string
  name: string
  epics: number
  /** How many of the Epics have work left; every Ticket of the others is done. */
  openEpics: number
  /** The Tickets of all its Epics together. */
  tickets: number
  /** How long its `epic-status` takes to answer. */
  readerMs: number
  sessions: number
  saved: string
}

const SMALL: Fixture = { id: 'small-0000000a', name: 'small', epics: 3, openEpics: 3, tickets: 18, readerMs: 0, sessions: 3, saved: '50600000-0000-4000-8000-00000000000a' }
const BIG: Fixture = { id: 'big-0000000b', name: 'big', epics: 95, openEpics: 35, tickets: 2002, readerMs: 500, sessions: 60, saved: '50600000-0000-4000-8000-00000000000b' }
const PROJECTS = [SMALL, BIG]

/** The id of the Orchestrator's Node of a Project. */
const orchestratorOf = (project: Fixture): string => `orch-${project.name}`

function git(cwd: string, ...args: string[]): void {
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, env: gitEnv })
}

/** A committed repository at `path`. */
function repository(path: string): string {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'README.md'), '# A project\n')
  git(path, 'init', '-q')
  git(path, 'add', '.')
  git(path, 'commit', '-q', '-m', 'init')
  return realpathSync.native(path)
}

/** The time of a `Status:` line written `days` ago. */
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString()

/**
 * The answer of `epic-status` for a Project, its Epics named after it. In an Epic with work left the last three
 * Tickets are not done: one claimed, which In work lists, and two open, the last waiting for the one before it.
 * The other Epics ended long ago: the sidebar folds them into «Older».
 */
function statusOf(project: Fixture) {
  const epics = Array.from({ length: project.epics }, (_, at) => ({ epic: `${project.name}-epic-${String(at + 1).padStart(2, '0')}`, hasSpec: true, hasMap: false, title: `Epic ${at + 1}: a goal of the team` }))
  const each = Math.floor(project.tickets / project.epics)
  const tickets = epics.flatMap(({ epic }, at) => {
    const size = at === 0 ? project.tickets - each * (project.epics - 1) : each
    return Array.from({ length: size }, (_, index) => {
      const num = index + 1
      const after = size - num
      const open = at < project.openEpics
      const state = !open || after > 2 ? 'done' : after === 2 ? 'work' : 'open'
      const waits = open && after === 0
      return {
        epic,
        num,
        slug: `ticket-${num}-with-a-name-as-long-as-the-real-ones-have`,
        title: `${String(num).padStart(2, '0')} — Ticket ${num} of ${epic}, a title long enough for two lines of its card`,
        statusRaw: state === 'work' ? 'claimed' : state,
        state,
        statusAt: daysAgo(open ? after : 60 + after),
        statusError: null,
        blockedReason: null,
        waits: null,
        pr: null,
        blockedRaw: waits ? String(num - 1) : '—',
        blockedNums: waits ? [num - 1] : [],
        blockedParsed: true,
        branch: null,
        repo: null,
      }
    })
  })
  return { ref: 'main', epics, tickets }
}

/** The conversation the Orchestrator of a Project saved: ten turns. */
function writeConversation(claudeHome: string, project: Fixture, cwd: string): void {
  const folder = join(claudeHome, 'projects', claudeProjectFolder(cwd))
  mkdirSync(folder, { recursive: true })
  const lines = Array.from({ length: 10 }, (_, turn) => {
    const base = { timestamp: new Date(Date.parse('2026-10-05T12:00:00.000Z') + turn * 60_000).toISOString(), cwd, isSidechain: false, sessionId: project.saved, entrypoint: 'sdk-ts' }
    return [
      JSON.stringify({ ...base, type: 'user', uuid: `${project.saved}-u${turn}`, message: { role: 'user', content: `Question ${turn} of ${project.name}` } }),
      JSON.stringify({ ...base, type: 'assistant', uuid: `${project.saved}-a${turn}`, message: { role: 'assistant', id: `msg_${project.name}_${turn}`, model: 'claude', content: [{ type: 'text', text: `Answer ${turn} of ${project.name}. ${'The tickets are moving. '.repeat(10)}` }] } }),
    ]
  }).flat()
  writeFileSync(join(folder, `${project.saved}.jsonl`), `${lines.join('\n')}\n`)
}

/** The data folder and the Claude home of a worfy with both Projects, `small` open. */
function prepare(scratch: string): { WORFY_DATA_DIR: string; WORFY_CLAUDE_HOME: string } {
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answers: Record<string, { file: string; after: number }> = {}
  const projects = PROJECTS.map((project) => {
    const path = repository(join(scratch, project.name))
    answers[path] = { file: join(claudeHome, `epic-status-${project.name}.json`), after: project.readerMs }
    writeFileSync(answers[path].file, JSON.stringify(statusOf(project)))
    writeSessionHistory(claudeHome, path, project.sessions)
    writeConversation(claudeHome, project, path)
    mkdirSync(join(dataDir, project.id), { recursive: true })
    const orchestrator = { id: orchestratorOf(project), kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, hidden: false, locked: true, pinned: false, tags: [], data: { sessionId: project.saved } }
    // Far enough out that Epic frames are on screen wherever the Project puts them first.
    writeFileSync(join(dataDir, project.id, 'layout.json'), JSON.stringify({ nodes: [orchestrator], viewport: { x: 200, y: 200, zoom: 0.25 } }))
    return { id: project.id, name: project.name, path }
  })
  // Runs whether node takes it for CommonJS or for an ES module, like catScript (test/harness-node.ts); answers by the folder it runs in.
  const script = join(claudeHome, 'bin', 'epic-status')
  writeFileSync(script, `import('node:fs').then((fs) => { const answer = ${JSON.stringify(answers)}[process.cwd()]; setTimeout(() => process.stdout.write(answer === undefined ? '{"ref":"main","epics":[],"tickets":[]}' : fs.readFileSync(answer.file, 'utf8')), answer === undefined ? 0 : answer.after) })\n`)
  chmodSync(script, 0o755)
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects, activeId: SMALL.id }))
  return { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome }
}

type View = 'session' | 'canvas'

/** The main parts of a Project on a view: what must be seen before the switch counts as done. */
function partsOf(view: View, project: Fixture): Record<string, string> {
  const sidebar = { epics: `[data-testid="sidebar-epics-project"][data-project="${project.id}"] [data-testid="sidebar-epic"][data-epic^="${project.name}-"]` }
  if (view === 'canvas') {
    const canvas = `[data-testid="canvas"][data-project-id="${project.id}"]`
    return { ...sidebar, frames: `${canvas} [data-testid="epic-frame"][data-epic^="${project.name}-"]`, orchestrator: `${canvas} [data-testid="orchestrator-node"]` }
  }
  const session = `[data-view="session"] [data-testid="session-view"][data-node-id="${orchestratorOf(project)}"]`
  return { ...sidebar, conversation: `${session} [data-testid="transcript-text"]`, inWork: `${session} [data-testid="in-work-row"][data-ticket^="${project.name}-"]` }
}

/**
 * Watches one switch from the next click on: at each animation frame, when each part is first seen
 * and what the main area shows; every layout shift with the elements that moved. Text, not a
 * function: the e2e typecheck has no DOM library.
 */
const recorder = (view: View, parts: Record<string, string>): string => `(() => {
  const parts = ${JSON.stringify(parts)}
  const record = { clickAt: null, parts: {}, screens: [], sidebar: [], panel: [], shifts: [], longest: 0 }
  window.__worfySwitch = record
  const seen = (element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && element.getBoundingClientRect().width > 0
  const words = (element) => element.textContent.trim().slice(0, 60)
  const screen = () => {
    if (${JSON.stringify(view)} === 'canvas') {
      const canvas = document.querySelector('[data-testid="canvas"]')
      if (canvas && seen(canvas)) return canvas.getAttribute('data-project-id') + ' ' + (canvas.querySelector('[data-testid="epic-frame"]') ? 'with frames' : 'empty')
      return document.querySelector('[data-testid="canvas-loading-placeholder"]') ? 'placeholder' : 'nothing'
    }
    const main = document.querySelector('[data-view="session"]')
    const shown = main && main.querySelector('[data-testid="session-view"]')
    if (shown) return shown.getAttribute('data-node-id') + ' ' + (shown.querySelector('[data-testid="transcript-text"]') ? 'with messages' : 'empty')
    const empty = main && main.querySelector('[data-testid="session-view-empty"]')
    return empty ? words(empty) : 'nothing'
  }
  const epics = () => {
    const block = document.querySelector('[data-testid="sidebar-epics-project"]')
    if (!block) return 'nothing'
    const status = block.querySelector('[role="status"]')
    return block.getAttribute('data-project') + ' ' + block.querySelectorAll('[data-testid="sidebar-epic"]').length + (status && words(status) !== '' ? ' ' + words(status) : '')
  }
  const inWork = () => {
    const rows = [...document.querySelectorAll('[data-view="session"] [data-testid="in-work-row"]')].filter(seen)
    return rows.length === 0 ? 'nothing' : rows[0].getAttribute('data-ticket').split('-epic-')[0] + ' ' + rows.length
  }
  const note = (list, at, text) => { if (list.length === 0 || list[list.length - 1].text !== text) list.push({ at, text }) }
  const name = (node) => {
    if (!node) return '(gone)'
    const element = node.nodeType === 1 ? node : node.parentElement
    if (!element) return '(gone)'
    return element.getAttribute('data-testid') || (typeof element.className === 'string' && element.className !== '' ? element.className : element.tagName.toLowerCase())
  }
  let last = 0
  const frame = () => {
    if (window.__worfySwitch !== record) return
    const now = performance.now()
    if (record.clickAt !== null) {
      const at = Math.round(now - record.clickAt)
      if (last > 0) record.longest = Math.max(record.longest, Math.round(now - last))
      for (const part of Object.keys(parts)) if (record.parts[part] === undefined && [...document.querySelectorAll(parts[part])].some(seen)) record.parts[part] = at
      note(record.screens, at, screen())
      note(record.sidebar, at, epics())
      note(record.panel, at, inWork())
    }
    last = now
    requestAnimationFrame(frame)
  }
  document.addEventListener('click', () => { record.clickAt = performance.now() }, { capture: true, once: true })
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (window.__worfySwitch !== record || record.clickAt === null || entry.startTime < record.clickAt) continue
      record.shifts.push({ at: Math.round(entry.startTime - record.clickAt), value: entry.value, moved: entry.sources.map((source) => name(source.node)) })
    }
  }).observe({ type: 'layout-shift' })
  requestAnimationFrame(frame)
})()`

interface Recorded {
  clickAt: number | null
  parts: Record<string, number>
  screens: { at: number; text: string }[]
  sidebar: { at: number; text: string }[]
  panel: { at: number; text: string }[]
  shifts: { at: number; value: number; moved: string[] }[]
  longest: number
}

const recorded = (window: Page): Promise<Recorded> => window.evaluate(() => (globalThis as unknown as { __worfySwitch: Recorded }).__worfySwitch)

/** Opens `project` by the Project switcher and measures the switch. */
async function switchTo(window: Page, view: View, project: Fixture): Promise<Recorded> {
  const parts = partsOf(view, project)
  await window.getByTestId('project-switcher').click()
  const item = window.locator(`[data-testid="project-switcher-item"][data-project="${project.id}"]`)
  await expect(item).toBeVisible()
  await window.evaluate(recorder(view, parts))
  await item.click()
  await expect.poll(async () => Object.keys(parts).filter((part) => !(part in ({} as Record<string, number>))).length - Object.keys((await recorded(window)).parts).length, { timeout: ms(60_000), message: `every part of ${project.name} on screen` }).toBe(0)
  await window.waitForTimeout(WATCH_AFTER_MS)
  return recorded(window)
}

const steps = (list: readonly { at: number; text: string }[]): string => list.map(({ at, text }) => `${at} ${text}`).join(' > ')
const shiftOf = (taken: Recorded): number => taken.shifts.reduce((sum, shift) => sum + shift.value, 0)
/** What the main area, the Epics and In work showed that is neither Project with its content: a placeholder, an empty list. */
const bareSteps = (view: View, taken: Recorded): string[] => [
  ...taken.screens.filter(({ text }) => !/ with (messages|frames)$/.test(text)).map(({ text }) => `main: ${text}`),
  ...taken.sidebar.filter(({ text }) => !/ [1-9]\d*$/.test(text)).map(({ text }) => `epics: ${text}`),
  ...(view === 'session' ? taken.panel.filter(({ text }) => text === 'nothing').map(({ text }) => `in work: ${text}`) : []),
]
/**
 * The first opening: when the Project before left the main area, whether the limit had run out by then, and what was
 * bare although it had not. A Canvas without its frames is not bare here: they are being placed for the first time.
 */
function firstOpening(view: View, before: Fixture, taken: Recorded): { at: number; ranOut: boolean; bare: string[] } {
  const old = view === 'canvas' ? before.id : orchestratorOf(before)
  const at = taken.screens.find(({ text }) => !text.startsWith(`${old} `))?.at ?? Infinity
  const ranOut = at >= HOLD_MS
  const judged = <Step extends { at: number }>(list: Step[]): Step[] => (ranOut ? list.filter((step) => step.at < HOLD_MS) : list)
  const seen = { ...taken, screens: judged(taken.screens), sidebar: judged(taken.sidebar), panel: judged(taken.panel) }
  return { at, ranOut, bare: bareSteps(view, seen).filter((step) => !(view === 'canvas' && /^main: \S+ empty$/.test(step))) }
}
const readyOf = (taken: Recorded): number => Math.max(...Object.values(taken.parts))

function line(view: View, kind: string, project: Fixture, taken: Recorded): string {
  const moved = [...taken.shifts].sort((a, b) => b.value - a.value).slice(0, 4)
  return [
    `[project-switch] ${view} ${kind} ${project.name}: ready ${readyOf(taken)} ms (${Object.entries(taken.parts).map(([part, at]) => `${part} ${at}`).join(', ')})`,
    `shift ${shiftOf(taken).toFixed(4)} in ${taken.shifts.length}${moved.length === 0 ? '' : ` [${moved.map((shift) => `${shift.at} ms ${shift.value.toFixed(4)} ${shift.moved.slice(0, 3).join('+')}`).join('; ')}]`}`,
    `longest frame ${taken.longest} ms`,
    `main: ${steps(taken.screens)}`,
    `epics: ${steps(taken.sidebar)}`,
    ...(view === 'session' ? [`in work: ${steps(taken.panel)}`] : []),
  ].join(' | ')
}

for (const view of ['session', 'canvas'] as const) {
  test(`the change of Project on the ${view === 'session' ? 'Session view' : 'Canvas'}: the first and the repeated one measured`, async () => {
    const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-project-switch-')))
    const launched = await launchApp({ env: { ...prepare(scratch), WORFY_OPEN_ON: view === 'session' ? 'orchestrator' : 'canvas' } })
    try {
      const { app, window } = launched
      if (view === 'canvas') await canvasReady({ app, window }, { size: SIZE, timeout: ms(30_000) })
      else await app.evaluate(({ BrowserWindow }, wanted) => BrowserWindow.getAllWindows()[0]?.setContentSize(wanted.width, wanted.height), SIZE)
      await showSidebarSection(window, 'Epics')
      // The sidebar on the open Project alone, as it is after any pick: no other Project keeps its copy by being listed.
      await window.getByTestId('project-switcher').click()
      await window.locator(`[data-testid="project-switcher-item"][data-project="${SMALL.id}"]`).click()
      for (const selector of Object.values(partsOf(view, SMALL))) await expect(window.locator(selector).first()).toBeVisible({ timeout: ms(30_000) })

      const taken: { kind: string; project: string; switch: Recorded }[] = []
      for (let round = 0; round < ROUNDS; round += 1) {
        for (const project of [BIG, SMALL]) {
          const kind = round === 0 && project === BIG ? 'first' : 'repeated'
          const measured = await switchTo(window, view, project)
          taken.push({ kind, project: project.name, switch: measured })
          console.info(line(view, kind, project, measured))
        }
      }
      await test.info().attach(`project-switch-${view}.json`, { body: JSON.stringify(taken, null, 2), contentType: 'application/json' })
      expect(taken).toHaveLength(ROUNDS * 2)
      const opening = firstOpening(view, SMALL, taken[0]!.switch)
      const how = `${BIG.name} took the screen ${opening.at} ms after the click, ${opening.ranOut ? `the limit of ${HOLD_MS} ms had run out` : 'before the limit ran out'}`
      console.info(`[project-switch] ${view} first ${BIG.name}: ${how}`)
      expect(opening.bare, `the first opening: ${how}`).toEqual([])
      const repeated = taken.filter((each) => each.kind === 'repeated')
      expect(repeated.map((each) => [each.project, bareSteps(view, each.switch)])).toEqual(repeated.map((each) => [each.project, []]))
    } finally {
      await launched.close()
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
}
