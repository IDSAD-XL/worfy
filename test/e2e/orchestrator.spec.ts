import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp } from './helpers'
import { printScript, profileJsonScript } from '../harness-node'
import { ms } from '../time-scale'

// The Orchestrator Node against the built app, on the fake agent: the script
// test/fixtures/agent-scripts/orchestrator.jsonl plays three turns. Turn 1 answers with a status
// block and then holds the turn open until it is interrupted, so `busy` stays on the Node long
// enough to be seen (a message sent during a turn would wait in the queue, ticket 19); turn 2 answers without a block; turn 3 has two blocks. Its costs grow per
// process as Claude Code reports them: 0.0125, 0.02, 0.03. Messages are sent over `agent.send`
// directly: the input field is ticket 33.
//
// Between the two runs the test writes the session's transcript into the Claude home, as Claude
// Code would after the session went on in a terminal: the second run shows the transcript's model,
// not anything worfy kept (ADR 0002, ADR 0005).
//
// The status block on the Node is the one the app builds (worfy-adaptive-rules ticket 15,
// src/shared/agent/app-status.ts), not the model's: the blocks of the script's answers and of the
// transcript are never shown. The Project here has no Tickets, so the block names no Epic, no next
// step and nothing to wait for; its Now line follows the Session's turns.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'

/** The block the app builds for a Project with no Tickets, with the Session's Now line. */
const builtBlock = (now: string): string => ['— Stage: no epic in play', `— Now: ${now}`, '— Waiting: nothing'].join('\n')
/** Idle right after the Session's process started: since when is not known (orchestrator.ts, noteStatusEvent). */
const BLOCK_STARTED = builtBlock('idle')
const BLOCK_WORKING = new RegExp(`^${builtBlock('working since \\d{2}:\\d{2}')}$`, 'u')
const BLOCK_IDLE_AFTER_TURN = new RegExp(`^${builtBlock('idle since \\d{2}:\\d{2}')}$`, 'u')
const BLOCK_TERMINAL = ['— Stage: worfy-mvp · из терминала', '— Now: продолжено через claude --resume', '— Next: вернуться в worfy', '— Waiting: ничего'].join('\n')
const BLOCK_NOT_OURS = ['— Stage: не оркестратор', '— Now: subagent', '— Next: ничего', '— Waiting: ничего'].join('\n')

interface LayoutNode {
  id: string
  kind: string
  x: number
  y: number
  w: number
  h: number
  locked: boolean
  data: Record<string, unknown>
}
interface Envelope {
  sessionId: string
  event: { type: string; state?: string; from?: string }
}

let scratch: string
let dataDir: string
let claudeHome: string
let projectPath: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-orchestrator-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(claudeHome)
  const path = join(scratch, 'alpha')
  projectPath = path
  mkdirSync(path)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path }], activeId: PROJECT }))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }>; on(channel: string, handler: (payload: unknown) => void): number }

async function invoke<T>(window: Page, channel: string, input: unknown): Promise<{ ok: boolean; value?: T; error?: string }> {
  return (await window.evaluate(
    ([name, payload]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, payload),
    [channel, input] as const,
  )) as { ok: boolean; value?: T; error?: string }
}

async function orchestratorNodes(window: Page): Promise<LayoutNode[]> {
  const result = await invoke<{ layout: { nodes: LayoutNode[] } }>(window, 'layout.get', { projectId: PROJECT })
  expect(result.ok).toBe(true)
  return (result.value?.layout.nodes ?? []).filter((node) => node.kind === 'orchestrator')
}

/** Starts recording every `agent.event` in the page, to read back with recorded(). */
async function record(window: Page): Promise<void> {
  await window.evaluate(() => {
    const store = globalThis as unknown as { worfy: Bridge; recorded: unknown[] }
    store.recorded = []
    store.worfy.on('agent.event', (payload) => store.recorded.push(payload))
  })
}
const recorded = (window: Page): Promise<Envelope[]> => window.evaluate(() => (globalThis as unknown as { recorded: Envelope[] }).recorded)

/** Ends turn 1 of the script, which holds until it is interrupted. */
async function release(window: Page, sessionId: string): Promise<void> {
  const result = await invoke<{ interrupted: boolean }>(window, 'agent.interrupt', { sessionId })
  expect(result.value).toEqual({ interrupted: true })
}

async function send(window: Page, sessionId: string, text: string): Promise<void> {
  const result = await invoke(window, 'agent.send', { sessionId, text })
  expect(result.error).toBeUndefined()
}

/** Every file under `dir` with its size and modification time: what must not change. */
function listing(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name)
      const info = statSync(path)
      return `${path.slice(dir.length)}:${info.size}:${info.mtimeMs}`
    })
    .sort()
}

/** The transcript of `sessionId` as Claude Code keeps it for Sessions started in the Project's root. */
function writeTranscript(sessionId: string): void {
  const dir = join(claudeHome, 'projects', projectPath.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const base = { sessionId, cwd: projectPath, timestamp: '2026-10-05T12:00:00.000Z' }
  const assistant = (uuid: string, model: string, text: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ ...base, type: 'assistant', uuid, isSidechain: false, message: { id: `msg_${uuid}`, type: 'message', role: 'assistant', model, content: [{ type: 'text', text }] }, ...extra })
  const lines = [
    JSON.stringify({ ...base, type: 'user', uuid: 'u1', isSidechain: false, message: { role: 'user', content: 'продолжаем из терминала' } }),
    assistant('a1', 'claude-sonnet-5', `Продолжил.\n\n${BLOCK_TERMINAL}`),
    assistant('a2', 'claude-sonnet-5', `Отчёт.\n${BLOCK_NOT_OURS}`, { isSidechain: true, agentId: 'a0000000000000001' }),
    assistant('a3', '<synthetic>', `API Error.\n${BLOCK_NOT_OURS}`),
  ]
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${lines.join('\n')}\n`)
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('the element has no box')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('the Orchestrator Node: locked, live on the fake agent with its state, cost and status block, and the same Session after a restart', async () => {
  let savedSessionId: unknown
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'orchestrator' }
  const first = await launchApp({ env })
  try {
    const { window } = first
    await record(window)
    // Created on the first open of the Project, locked, before any message.
    const node = window.getByTestId('orchestrator-node')
    await expect(node).toHaveCount(1)
    await expect(node).toContainText('Orchestrator')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    // The app builds the block as the Session starts, before any answer of the model.
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_STARTED, { useInnerText: true })
    await expect(node.getByTestId('orchestrator-status-block-empty')).toHaveCount(0)
    await expect(node.getByTestId('orchestrator-cost')).toHaveAttribute('title', /\$0\.00 API-equivalent/u)
    const [created] = await orchestratorNodes(window)
    if (!created) throw new Error('no Orchestrator Node')
    expect(created).toMatchObject({ locked: true, x: 40, y: 40 })

    // It cannot be removed; it can be moved by its header.
    const removed = await invoke(window, 'layout.apply', { projectId: PROJECT, op: { op: 'remove', id: created.id } })
    expect(removed.ok).toBe(false)
    expect(removed.error).toMatch(/locked/)
    const start = await center(node.locator('.w-orchestrator__header'))
    await window.mouse.move(start.x, start.y)
    await window.mouse.down()
    await window.mouse.move(start.x + 200, start.y + 150, { steps: 12 })
    await window.mouse.up()
    await expect.poll(async () => (await orchestratorNodes(window))[0]?.x ?? 0).toBeGreaterThan(created.x + 150)
    expect(await orchestratorNodes(window)).toHaveLength(1)

    const opened = await invoke<{ sessionId: string; nodeId: string }>(window, 'orchestrator.open', { projectId: PROJECT })
    expect(opened.value?.nodeId).toBe(created.id)
    const sessionId = opened.value?.sessionId ?? ''

    // Turn 1: busy with the built block's Now on the turn, then idle with the turn's cost. The block in the model's
    // answer is not shown.
    await send(window, sessionId, 'прогони волну 5')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('busy')
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_WORKING, { useInnerText: true })
    await release(window, sessionId)
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await expect(node.getByTestId('orchestrator-cost')).toHaveAttribute('title', /\$0\.0125 API-equivalent/u)
    await expect(node.getByTestId('orchestrator-model')).toHaveText('claude-opus-5-5')
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_IDLE_AFTER_TURN, { useInnerText: true })

    // Turn 2: an answer without a block; the built block stays.
    await send(window, sessionId, 'статус')
    await expect(node.getByTestId('orchestrator-cost')).toHaveAttribute('title', /\$0\.0200 API-equivalent/u)
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_IDLE_AFTER_TURN, { useInnerText: true })

    // Turn 3: an answer with two blocks of the model; the Node still shows the built one.
    await send(window, sessionId, 'статус')
    await expect(node.getByTestId('orchestrator-cost')).toHaveAttribute('title', /\$0\.0300 API-equivalent/u)
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_IDLE_AFTER_TURN, { useInnerText: true })
    await expect(node.getByTestId('orchestrator-status-block')).not.toContainText('Этап')

    // The events reached the window too: busy → idle for each turn.
    const states = (await recorded(window)).flatMap((e) => (e.event.type === 'state' && e.event.state ? [e.event.state] : []))
    expect(states.slice(-6)).toEqual(['busy', 'idle', 'busy', 'idle', 'busy', 'idle'])

    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await node.screenshot({ path: test.info().outputPath(`orchestrator-${scheme}.png`) })
    }
    savedSessionId = (await orchestratorNodes(window))[0]?.data.sessionId
    expect(savedSessionId).toMatch(/^[0-9a-f-]{36}$/)
    // The Layout keeps only what nothing else records: the session to resume, the account it ran under (ADR-0125), the summed cost and the last total the
    // conversation reported (worfy-assistant ticket 27). The fake agent's three results are running totals of one process
    // (0.0125, 0.02, 0.03 in test/fixtures/agent-scripts/orchestrator.jsonl), so both are the last of them.
    expect((await orchestratorNodes(window))[0]?.data).toStrictEqual({ sessionId: savedSessionId, costUsd: 0.03, reportedUsd: 0.03, account: 'claude-first' })
  } finally {
    await first.close()
  }
  // ADR 0005: opening the Project and running its Orchestrator wrote nothing into the Project or the Claude home.
  expect(readdirSync(projectPath)).toEqual([])
  expect(listing(claudeHome)).toEqual([])

  writeTranscript(String(savedSessionId))
  const claudeHomeBefore = listing(claudeHome)
  const second = await launchApp({ env })
  try {
    const { window } = second
    await record(window)
    const node = window.getByTestId('orchestrator-node')
    // Before any turn: the model of the transcript and the kept cost; the block is built as the Session starts, not
    // read from the transcript.
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_STARTED, { useInnerText: true })
    await expect(node.getByTestId('orchestrator-model')).toHaveText('claude-sonnet-5')
    await expect(node.getByTestId('orchestrator-cost')).toHaveAttribute('title', /\$0\.0300 API-equivalent/u)
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    expect(await orchestratorNodes(window)).toHaveLength(1)

    const opened = await invoke<{ sessionId: string }>(window, 'orchestrator.open', { projectId: PROJECT })
    const sessionId = opened.value?.sessionId ?? ''
    await send(window, sessionId, 'продолжаем')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('busy')
    await release(window, sessionId)
    // The fake agent answers under the session it was asked to resume: the same one as before.
    await expect.poll(async () => (await recorded(window)).find((e) => e.event.type === 'renamed')?.sessionId).toBe(savedSessionId)
    // A new Claude Code process counts from zero; the Node keeps the sum.
    await expect(node.getByTestId('orchestrator-cost')).toHaveAttribute('title', /\$0\.0425 API-equivalent/u)
    expect((await orchestratorNodes(window))[0]?.data.sessionId).toBe(savedSessionId)
    // After the turn: the built block, idle since the turn ended.
    await expect(node.getByTestId('orchestrator-status-block')).toHaveText(BLOCK_IDLE_AFTER_TURN, { useInnerText: true })
  } finally {
    await second.close()
  }
  expect(readdirSync(projectPath)).toEqual([])
  expect(listing(claudeHome)).toEqual(claudeHomeBefore)
})

// Ticket 27: a status block of four 90-character lines on the Node of the default size, 360×200.
// Each line is cut to one line with an ellipsis; the whole line stays in its tooltip and in the
// Session view. The app builds the block (worfy-adaptive-rules ticket 15), so each long line comes
// from a fact the app reads:
// - Stage: the line of an Epic with a long name and one Ticket at work, from the Stages the window
//   asks for (pipeline.get) over a Project in a temporary git repository; its bin/epic-status and
//   bin/profile in the Claude home are stand-ins, as in test/e2e/pipeline.spec.ts;
// - Now: a Subagent with a long description that the fake agent starts in a turn;
// - Next: the Epic's ready Ticket, with a long title;
// - Waiting: a long question the fake agent asks in that turn (AskUserQuestion), left open.
const LONG_LINE = 90
const LONG_FILLER = ' while the fourth line of the block stays inside the Node at its default size of 360 by 200'
/** The value after `prefix` that makes the whole line LONG_LINE characters long, ending in a dot. */
const longValue = (prefix: string, head: string): string => `${prefix}${head}${LONG_FILLER}`.slice(0, LONG_LINE - 1).trimEnd().padEnd(LONG_LINE - 1, '.').slice(prefix.length) + '.'

const LONG_EPIC = 'orchestrator-node-layout-check-of-four-long-status-lines-ui'
const SUBAGENT = longValue('— Now: subagents: ', 'Review the layout of the status block')
const NEXT_TITLE = longValue('— Next: ticket 03: ', 'The status block keeps four lines')
const QUESTION = longValue('— Waiting: question: ', 'Should the block cut each line with an ellipsis')
const LONG_BLOCK = [
  `— Stage: ${LONG_EPIC} 1/3 · 02 Implementing`,
  `— Now: subagents: ${SUBAGENT}`,
  `— Next: ticket 03: ${NEXT_TITLE}`,
  `— Waiting: question: ${QUESTION}`,
].join('\n')
/** The block before the turn: the same Stage and Next, the Session idle since its start, nothing asked. */
const LONG_BLOCK_BEFORE_TURN = [`— Stage: ${LONG_EPIC} 1/3 · 02 Implementing`, '— Now: idle', `— Next: ticket 03: ${NEXT_TITLE}`, '— Waiting: nothing'].join('\n')

/** worfy's Pipeline (as in test/e2e/pipeline.spec.ts): a claimed Ticket with no PR stands in Implementing. */
const LONG_PIPELINE = [{ kind: 'queued' }, { kind: 'implementing' }, { kind: 'ci' }, { kind: 'agent-review' }, { kind: 'check', name: 'windows' }, { kind: 'gate-merge' }, { kind: 'deploy' }, { kind: 'closing' }, { kind: 'done' }]

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

/**
 * The Project of the long block, in place of the test's empty one: a git repository with the Epic LONG_EPIC, whose
 * Ticket 01 is done, 02 claimed and 03 open with no blockers, and the Claude home's stand-ins that answer them.
 */
function longBlockProject(): string {
  const repo = join(scratch, 'long')
  const issues = join(repo, '.scratch', LONG_EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(repo, '.scratch', LONG_EPIC, 'spec.md'), '# Long status block\n')
  const tickets = [
    { num: 1, slug: 'first', title: 'The first Ticket', status: 'done 2026-12-17T12:00Z', state: 'done' },
    { num: 2, slug: 'second', title: 'The second Ticket', status: 'claimed 2026-12-18T09:00Z', state: 'work' },
    { num: 3, slug: 'third', title: NEXT_TITLE, status: 'open', state: 'open' },
  ]
  for (const ticket of tickets) {
    const text = [`# ${ticket.title}`, '', 'Type: task', `Status: ${ticket.status}`, 'Blocked by: —', '', '## Что делаем', '', 'text', ''].join('\n')
    writeFileSync(join(issues, `${String(ticket.num).padStart(2, '0')}-${ticket.slug}.md`), text)
  }
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')

  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = {
    ref: 'main',
    epics: [{ epic: LONG_EPIC, hasSpec: true, hasMap: false }],
    tickets: tickets.map((ticket) => ({ epic: LONG_EPIC, num: ticket.num, slug: ticket.slug, title: ticket.title, statusRaw: ticket.status, state: ticket.state, blockedRaw: '—', blockedNums: [], blockedParsed: true })),
  }
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), printScript(JSON.stringify(answer)))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)
  const profile = { name: 'long', _resolved: { name: 'long', mode: 'full', workflow_folder: repo, workspace: null, repos: [{ name: 'long', path: repo }], pipeline: LONG_PIPELINE }, workflow: { e2e_lock: null } }
  writeFileSync(join(claudeHome, 'bin', 'profile'), profileJsonScript(JSON.stringify(profile)))
  chmodSync(join(claudeHome, 'bin', 'profile'), 0o755)
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'long', path: repo }], activeId: PROJECT }))
  return repo
}

/**
 * A turn that starts a Subagent and asks a question; once the question is answered, the Subagent's call gets its result
 * and the turn ends. Left open, the Agent call (no result yet) would hold the app's quit for its whole grace
 * (src/main/quit-grace.ts, GRACE_MS), as it holds a real Subagent's.
 */
function longBlockScript(): string {
  const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['AskUserQuestion', 'Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-000000000101' }
  const agent = { type: 'assistant', message: { id: 'msg_long_1', model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_long_subagent', name: 'Agent', input: { description: SUBAGENT, subagent_type: 'reviewer', prompt: 'Review the layout' } }], stop_reason: null }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000103' }
  const subagent = { type: 'system', subtype: 'task_started', task_id: 'aaafake00000long1', tool_use_id: 'toolu_long_subagent', description: SUBAGENT, subagent_type: 'reviewer', is_backgrounded: false, task_type: 'local_agent', session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000102' }
  const question = { fake: 'question', toolUseId: 'toolu_fake_long_question', questions: [{ question: QUESTION, header: 'Layout', multiSelect: false, options: [{ label: 'Cut', description: 'One line each' }, { label: 'Wrap', description: 'As long as it is' }] }] }
  const agentResult = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_long_subagent', content: 'The layout holds.', is_error: false }] }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000104' }
  const text = 'The block keeps four lines.'
  const answer = { type: 'assistant', message: { id: 'msg_long_2', model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: null }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000105' }
  const result = { type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.01, duration_ms: 1500, duration_api_ms: 1100, num_turns: 1, usage: { input_tokens: 20, output_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, modelUsage: {}, permission_denials: [], terminal_reason: 'completed', stop_reason: 'end_turn', session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000106' }
  return `${[{ fake: 'wait_message' }, init, agent, subagent, question, agentResult, answer, result].map((line) => JSON.stringify(line)).join('\n')}\n`
}

test('a status block of four 90-character lines fits the Orchestrator Node: the old fourth label (Waiting) is seen without scrolling', async () => {
  for (const line of LONG_BLOCK.split('\n')) expect(line).toHaveLength(LONG_LINE)
  const repo = longBlockProject()
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts)
  writeFileSync(join(scripts, 'long-block.jsonl'), longBlockScript())
  const app = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'long-block' } })
  try {
    const { window } = app
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    const [created] = await orchestratorNodes(window)
    expect(created).toMatchObject({ w: 360, h: 200 })
    // The window asks for the Stages of the Project: the block names its Epic and the next Ticket.
    const stages = await invoke(window, 'pipeline.get', { root: repo })
    expect(stages.error).toBeUndefined()
    const block = node.getByTestId('orchestrator-status-block')
    await expect(block).toHaveText(LONG_BLOCK_BEFORE_TURN, { useInnerText: true, timeout: ms(15_000) })
    // The turn starts the Subagent and asks the question: Now and Waiting name them.
    const opened = await invoke<{ sessionId: string }>(window, 'orchestrator.open', { projectId: PROJECT })
    const sessionId = opened.value?.sessionId ?? ''
    await send(window, sessionId, 'статус')
    await expect(block).toHaveText(LONG_BLOCK, { useInnerText: true })

    const fit = await block.evaluate((found) => {
      // Where the text of the old fourth label (Waiting) is drawn, against the block's box and the Node's. The e2e
      // tsconfig has no DOM types: the few members used are typed here.
      type Box = { top: number; bottom: number; left: number; right: number }
      type Text = { textContent: string | null }
      type Element = {
        scrollHeight: number
        clientHeight: number
        getBoundingClientRect(): Box
        closest(selector: string): Element | null
        ownerDocument: {
          createTreeWalker(root: Element, whatToShow: number): { nextNode(): Text | null }
          createRange(): { setStart(node: Text, offset: number): void; setEnd(node: Text, offset: number): void; getBoundingClientRect(): Box }
        }
      }
      const SHOW_TEXT = 4
      const element = found as unknown as Element
      const walker = element.ownerDocument.createTreeWalker(element, SHOW_TEXT)
      let waiting: Box | null = null
      for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
        const at = text.textContent?.indexOf('— Waiting:') ?? -1
        if (at < 0) continue
        const range = element.ownerDocument.createRange()
        range.setStart(text, at)
        range.setEnd(text, at + '— Waiting:'.length)
        waiting = range.getBoundingClientRect()
      }
      const box = element.getBoundingClientRect()
      const nodeBox = element.closest('[data-testid="orchestrator-node"]')?.getBoundingClientRect()
      return {
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        waiting: waiting && { top: waiting.top, bottom: waiting.bottom, left: waiting.left, right: waiting.right },
        box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
        nodeBottom: nodeBox?.bottom ?? 0,
      }
    })
    expect(fit.scrollHeight).toBeLessThanOrEqual(fit.clientHeight)
    expect(fit.waiting).not.toBeNull()
    expect(fit.waiting?.top ?? -1).toBeGreaterThanOrEqual(fit.box.top)
    expect(fit.waiting?.bottom ?? Infinity).toBeLessThanOrEqual(fit.box.bottom)
    expect(fit.waiting?.right ?? Infinity).toBeLessThanOrEqual(fit.box.right)
    expect(fit.box.bottom).toBeLessThanOrEqual(fit.nodeBottom)

    // The whole line is in the tooltip of its row.
    const lines = LONG_BLOCK.split('\n')
    await expect(block.getByTestId('orchestrator-status-line')).toHaveCount(4)
    for (const [index, line] of lines.entries()) await expect(block.getByTestId('orchestrator-status-line').nth(index)).toHaveAttribute('title', line)

    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await node.screenshot({ path: test.info().outputPath(`orchestrator-long-block-${scheme}.png`) })
    }

    // The question declined, the turn ends: the Node is idle, Waiting names nothing, and no call holds the quit.
    const requests = await invoke<{ requests: { type: string; requestId: string }[] }>(window, 'agent.requests', { sessionId })
    const asked = requests.value?.requests.find((request) => request.type === 'question_request')
    expect(asked).toBeDefined()
    const answered = await invoke<{ answered: boolean }>(window, 'agent.answerQuestion', { sessionId, requestId: asked?.requestId ?? '', answers: null })
    expect(answered.value).toEqual({ answered: true })
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await expect(block.getByTestId('orchestrator-status-line').last()).toHaveText('— Waiting: nothing')
  } finally {
    await app.close()
  }
})
