// The heavy-user fixture of worfy-perf (ticket 01): the data of a user with a long history, written at
// test time into the test's own temporary folder, from a seed. Nothing here comes from a real
// transcript, and nothing this size is committed.
//
// What it holds (spec, the implementation decisions, the heavy-user fixture):
//   - a Claude home (`home/.claude`, the test's CLAUDE_CONFIG_DIR and WORFY_CLAUDE_HOME) with the
//     transcript of one Orchestrator Session of about 142 MB — test/big-transcript.ts writes the bulk
//     of it, this file adds the Agent calls — and about 1700 Subagent files of that Session in the
//     form src/main/claude-home/subagents.ts reads (`<session>/subagents/agent-<id>.jsonl` and
//     `.meta.json`); `sessions/<pid>.json` says the Session runs;
//   - about 30 Projects (`repos/<name>`), each with a folder of small transcripts;
//   - a Workflow folder in the first Project (`.scratch/<epic>/issues/NN-*.md`, written by
//     test/contract/scratch-gen.ts): about 500 Tickets in several Epics, the branches of the Tickets in
//     work (the refs of their worktrees, which a scenario's git stand-in lists), HANDOFF.md and ADRs;
//   - live streaming (startStreaming): a writer that appends records to the Session's transcript and
//     to the files of its five running Subagents while a scenario runs, and stops with it.
//
// Every file is written in pieces (the transcript through writeBigTranscript's own loop), never as
// one string of its whole size.
import { appendFile } from 'node:fs/promises'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectDirName } from '../../../src/main/claude-home/registry'
import { writeBigTranscript } from '../../big-transcript'
import { generateScratch, type GeneratedScratch } from '../scratch-gen'

const MB = 1024 * 1024

/** The heavy user at scale 1 (spec, owner's answer Q1). */
export const HEAVY_USER = {
  transcriptBytes: 142 * MB,
  subagents: 1700,
  projects: 30,
  tickets: 500,
  epics: 10,
  /** The Subagents that still run: the streaming writer appends to their files. */
  running: 5,
  /** Branches of Tickets in work: refs of their worktrees. */
  worktreeRefs: 24,
  /** Small transcripts of each Project but the heavy one. */
  sessionsPerProject: 4,
  /** The Results of the Workflow Project (worfy-results ticket 03): its Cards, each with a few files, and the prototypes of its topics. */
  resultCards: 40,
  cardFiles: 4,
  topics: 12,
  prototypesPerTopic: 3,
} as const

export interface HeavyUserOptions {
  /** The same seed writes the same files. */
  seed: number
  /**
   * A factor on the transcript's size and on the number of Subagents and Tickets (1: the heavy user
   * of the spec). A test that has no time for the whole fixture names its factor.
   */
  scale?: number
}

export interface HeavyProject {
  /** The Project's root: the cwd of its Sessions. */
  root: string
  /** Its folder of transcripts in the Claude home. */
  transcripts: string
  /** The Session ids of its transcripts. */
  sessions: string[]
}

export interface HeavyUser {
  /** The test's HOME. */
  home: string
  /** The Claude home: `home/.claude`. */
  claudeHome: string
  /** worfy's own data folder (WORFY_DATA_DIR). */
  dataDir: string
  /** The heavy Session: its transcript, its Subagents and the pid its `sessions/` entry names. */
  session: { id: string; cwd: string; transcript: string; subagents: string; agentIds: string[]; running: string[]; pid: number; transcriptBytes: number }
  /** Every Project; the first one holds the heavy Session and the Workflow folder. */
  projects: HeavyProject[]
  /** The Workflow folder: its root, Epics, Ticket count, the branches of the Tickets in work, and what `epic-status --json` prints for it. */
  workflow: { root: string; epics: string[]; tickets: number; branches: string[]; epicStatus: GeneratedScratch['json'] }
  /** The Results of the Workflow Project: its data folder (with `cards/`), its Card ids, and its prototypes below its root (`docs/product/<topic>/<file>`). */
  results: { dataDir: string; cards: string[]; prototypes: string[] }
  /** What it wrote: files and bytes. */
  written: { files: number; bytes: number }
}

/** mulberry32: a small PRNG, so one seed gives one sequence on every machine. */
export function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['ticket', 'review', 'branch', 'merge', 'gate', 'lint', 'tests', 'canvas', 'session', 'agent', 'wave', 'epic', 'worker', 'reader', 'index', 'budget']
const AGENT_TYPES = ['worfy:implementer', 'worfy:reviewer', 'worfy:scout', 'Explore', 'general-purpose']

/** A uuid-shaped id from the PRNG. */
function uuidOf(next: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16)).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const sentence = (next: () => number, words: number): string => Array.from({ length: words }, () => WORDS[Math.floor(next() * WORDS.length)]).join(' ')
const iso = (ms: number): string => new Date(ms).toISOString()
const line = (record: unknown): string => `${JSON.stringify(record)}\n`

/** The fixture's now: the heavy Session's last records lie a few hours before it, the small Projects' a month. */
export const HEAVY_NOW = Date.parse('2026-12-01T12:00:00.000Z')
const T0 = HEAVY_NOW - 30 * 86_400_000

class Counter {
  files = 0
  bytes = 0
  write(path: string, text: string): void {
    writeFileSync(path, text)
    this.files += 1
    this.bytes += Buffer.byteLength(text)
  }
}

/**
 * One Subagent's transcript: a prompt, tool calls with results and, unless it still runs, a final answer. Written in one
 * call: a call for each record made 70 000 of them for the 1700 Subagents, the largest part of the fixture's time.
 */
function writeSubagent(path: string, agentId: string, sessionId: string, cwd: string, next: () => number, at: number, running: boolean): number {
  const records = 6 + Math.floor(next() * 30)
  const text: string[] = []
  const base = { isSidechain: true, sessionId, agentId, cwd }
  text.push(line({ ...base, type: 'user', uuid: `${agentId}-p`, timestamp: iso(at), message: { role: 'user', content: `Work on ${sentence(next, 12)}` } }))
  for (let n = 0; n < records; n++) {
    const when = iso(at + (n + 1) * 2000)
    const tool = `${agentId}-t${n}`
    text.push(line({ ...base, type: 'assistant', uuid: `${tool}-c`, timestamp: when, message: { id: `msg_${tool}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: tool, name: 'Bash', input: { command: `echo ${n}` } }], usage: { input_tokens: 1, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } }))
    text.push(line({ ...base, type: 'user', uuid: `${tool}-r`, timestamp: when, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: sentence(next, 40 + Math.floor(next() * 120)) }] } }))
  }
  if (!running) {
    text.push(line({ ...base, type: 'assistant', uuid: `${agentId}-end`, timestamp: iso(at + (records + 1) * 2000), message: { id: `msg_${agentId}_end`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `Done: ${sentence(next, 20)}` }] } }))
  }
  const whole = text.join('')
  writeFileSync(path, whole)
  return Buffer.byteLength(whole)
}

/** The heavy user under `root` (an empty folder of the test). */
export function writeHeavyUser(root: string, options: HeavyUserOptions): HeavyUser {
  const scale = options.scale ?? 1
  const next = random(options.seed)
  const count = new Counter()
  const home = join(root, 'home')
  const claudeHome = join(home, '.claude')
  const dataDir = join(root, 'data')
  mkdirSync(join(claudeHome, 'projects'), { recursive: true })
  mkdirSync(join(claudeHome, 'sessions'), { recursive: true })
  mkdirSync(dataDir, { recursive: true })

  // The Projects: the first one is the Workflow Project of the heavy Session.
  const projects: HeavyProject[] = []
  for (let p = 0; p < HEAVY_USER.projects; p++) {
    const name = p === 0 ? 'workflow' : `project-${String(p).padStart(2, '0')}`
    const projectRoot = join(root, 'repos', name)
    mkdirSync(join(projectRoot, 'src'), { recursive: true })
    count.write(join(projectRoot, 'README.md'), `# ${name}\n\n${sentence(next, 30)}\n`)
    const transcripts = join(claudeHome, 'projects', projectDirName(projectRoot))
    mkdirSync(transcripts, { recursive: true })
    const sessions: string[] = []
    for (let s = 0; s < (p === 0 ? 1 : HEAVY_USER.sessionsPerProject); s++) {
      const id = uuidOf(next)
      sessions.push(id)
      if (p === 0) continue
      const at = T0 + s * 3_600_000
      const turns = 20 + Math.floor(next() * 40)
      const text: string[] = []
      for (let t = 0; t < turns; t++) {
        const base = { isSidechain: false, sessionId: id, cwd: projectRoot, timestamp: iso(at + t * 60_000) }
        text.push(line({ ...base, type: 'user', uuid: `${id}-u${t}`, message: { role: 'user', content: sentence(next, 15) } }))
        text.push(line({ ...base, type: 'assistant', uuid: `${id}-a${t}`, message: { id: `msg_${id}_${t}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: sentence(next, 80) }], usage: { input_tokens: 3, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 } } }))
      }
      count.write(join(transcripts, `${id}.jsonl`), text.join(''))
    }
    projects.push({ root: projectRoot, transcripts, sessions })
  }

  // The heavy Session: the bulk from big-transcript.ts, then the Agent calls of its Subagents.
  const workflowProject = projects[0]!
  const sessionId = workflowProject.sessions[0]!
  const cwd = workflowProject.root
  const transcript = join(workflowProject.transcripts, `${sessionId}.jsonl`)
  const subagents = join(workflowProject.transcripts, sessionId, 'subagents')
  mkdirSync(subagents, { recursive: true })
  const agents = Math.max(HEAVY_USER.running + 1, Math.round(HEAVY_USER.subagents * scale))
  const agentIds = Array.from({ length: agents }, (_, n) => `a${n.toString(16).padStart(4, '0')}${Math.floor(next() * 0xffffffff).toString(16).padStart(8, '0')}`)
  const running = agentIds.slice(-HEAVY_USER.running)
  const calls: string[] = []
  // 1700 agents a minute apart end about 20 hours before now.
  const agentStart = HEAVY_NOW - 2 * 86_400_000
  agentIds.forEach((agentId, n) => {
    const at = agentStart + n * 60_000
    const toolUseId = `toolu_${agentId}`
    const type = AGENT_TYPES[Math.floor(next() * AGENT_TYPES.length)]!
    const description = `${type.replace(/^worfy:/, '')} ${sentence(next, 3)}`
    const base = { isSidechain: false, sessionId, cwd }
    calls.push(line({ ...base, type: 'assistant', uuid: `${toolUseId}-c`, timestamp: iso(at), message: { id: `msg_${toolUseId}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: toolUseId, name: 'Agent', input: { subagent_type: type, description, prompt: sentence(next, 40), run_in_background: true } }] } }))
    calls.push(line({ ...base, type: 'user', uuid: `${toolUseId}-r`, timestamp: iso(at + 500), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agentId}` }] }] }, toolUseResult: { isAsync: true, status: 'async_launched', agentId, description } }))
    const isRunning = running.includes(agentId)
    if (!isRunning) {
      const notification = `<task-notification>\n<task-id>${agentId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>completed</status>\n<summary>Agent "${description}" completed</summary>\n<result>${sentence(next, 30)}</result>\n</task-notification>`
      calls.push(line({ ...base, type: 'user', uuid: `${toolUseId}-n`, timestamp: iso(at + 50_000), message: { role: 'user', content: notification } }))
    }
    count.bytes += writeSubagent(join(subagents, `agent-${agentId}.jsonl`), agentId, sessionId, cwd, next, at + 1000, isRunning)
    count.files += 1
    count.write(join(subagents, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: type, description, toolUseId, spawnDepth: 1, requestShape: 'background' }))
  })
  const callBytes = calls.reduce((sum, text) => sum + Buffer.byteLength(text), 0)
  const seedWord = (turn: number): string => WORDS[(turn * 31 + options.seed) % WORDS.length]!
  const big = writeBigTranscript(transcript, { sessionId, cwd, bytes: Math.max(0, Math.round(HEAVY_USER.transcriptBytes * scale) - callBytes), answer: (turn) => `Answer number ${turn}: ${seedWord(turn)}` })
  for (let start = 0; start < calls.length; start += 500) appendFileSync(transcript, calls.slice(start, start + 500).join(''))
  count.files += 1
  count.bytes += big.size + callBytes
  const pid = 40_000 + Math.floor(next() * 20_000)
  count.write(join(claudeHome, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, procStart: 'Sun Nov 30 09:00:00 2026', startedAt: T0, status: 'busy', kind: 'interactive' }))

  // The Workflow folder: Epics with their Tickets (test/contract/scratch-gen.ts writes them and the
  // answer epic-status gives for them), the branches of the Tickets in work — their worktrees — and
  // the documents docs watch reads.
  const tickets = Math.max(HEAVY_USER.epics, Math.round(HEAVY_USER.tickets * scale))
  const scratch = generateScratch(cwd, HEAVY_USER.epics, tickets)
  count.files += scratch.json.epics.length + scratch.ticketCount
  const branches = scratch.json.tickets
    .filter((ticket) => ticket.state === 'work')
    .slice(0, HEAVY_USER.worktreeRefs)
    .map((ticket) => `${ticket.epic}/${String(ticket.num).padStart(2, '0')}`)
  mkdirSync(join(cwd, 'docs', 'adr'), { recursive: true })
  count.write(join(cwd, 'HANDOFF.md'), `# HANDOFF\n\n${sentence(next, 200)}\n`)
  for (let n = 1; n <= 40; n++) {
    const id = String(n).padStart(4, '0')
    count.write(join(cwd, 'docs', 'adr', `${id}-${WORDS[n % WORDS.length]}.md`), `# ${id} ${sentence(next, 5)}\n\nStatus: accepted\n\n${sentence(next, 150)}\n`)
  }

  // The Results of the Workflow Project: Cards in its data folder, prototypes in the topic folders of its Product Session.
  const resultsDir = join(dataDir, 'results')
  const cards = Array.from({ length: HEAVY_USER.resultCards }, (_, n) => `card-${String(n).padStart(2, '0')}`)
  for (const card of cards) {
    mkdirSync(join(resultsDir, 'cards', card, 'assets'), { recursive: true })
    count.write(join(resultsDir, 'cards', card, 'index.html'), `<!doctype html><title>${sentence(next, 3)}</title><p>${sentence(next, 80)}</p>\n`)
    for (let f = 1; f < HEAVY_USER.cardFiles; f++) count.write(join(resultsDir, 'cards', card, 'assets', `part-${f}.js`), `export const words = ${JSON.stringify(sentence(next, 60))}\n`)
  }
  const prototypes: string[] = []
  for (let t = 0; t < HEAVY_USER.topics; t++) {
    const topic = join('docs', 'product', `topic-${String(t).padStart(2, '0')}`)
    mkdirSync(join(cwd, topic), { recursive: true })
    count.write(join(cwd, topic, 'map.md'), `# Topic ${t}\n\n${sentence(next, 40)}\n`)
    for (let p = 0; p < HEAVY_USER.prototypesPerTopic; p++) {
      const file = `${topic}/prototype-${p}.html`.split('\\').join('/')
      prototypes.push(file)
      count.write(join(cwd, file), `<!doctype html><title>${sentence(next, 4)}</title>\n${`<p>${sentence(next, 40)}</p>\n`.repeat(200)}`)
    }
  }

  return {
    home,
    claudeHome,
    dataDir,
    session: { id: sessionId, cwd, transcript, subagents, agentIds, running, pid, transcriptBytes: big.size + callBytes },
    projects,
    workflow: { root: cwd, epics: scratch.json.epics.map((epic) => epic.epic), tickets: scratch.ticketCount, branches, epicStatus: scratch.json },
    results: { dataDir: resultsDir, cards, prototypes },
    written: { files: count.files, bytes: count.bytes },
  }
}

export interface Streaming {
  /** Stops the writer and waits for its last append; says how many records it appended. */
  stop(): Promise<{ records: number }>
}

/**
 * Live streaming while a scenario runs: every `everyMs` one assistant record goes to the end of the
 * Session's transcript and one to each running Subagent's file, as Claude Code writes them from its
 * own process. The appends are asynchronous, so the writer adds no block of its own.
 */
export function startStreaming(user: HeavyUser, everyMs = 100): Streaming {
  const { id: sessionId, cwd, transcript, subagents, running } = user.session
  let stopped = false
  let records = 0
  let tick = 0
  let pending: Promise<void> = Promise.resolve()
  let timer: NodeJS.Timeout | undefined
  const write = async (): Promise<void> => {
    const at = iso(HEAVY_NOW - 3 * 3_600_000 + tick * everyMs)
    const n = tick++
    await appendFile(transcript, line({ isSidechain: false, sessionId, cwd, type: 'assistant', uuid: `live-${n}`, timestamp: at, message: { id: `msg_live_${n}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `Streaming ${n}: ${WORDS[n % WORDS.length]}` }] } }))
    records += 1
    for (const agentId of running) {
      await appendFile(join(subagents, `agent-${agentId}.jsonl`), line({ isSidechain: true, sessionId, agentId, cwd, type: 'assistant', uuid: `${agentId}-live-${n}`, timestamp: at, message: { id: `msg_${agentId}_live_${n}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `Working ${n}` }] } }))
      records += 1
    }
  }
  const schedule = (): void => {
    timer = setTimeout(() => {
      pending = pending.then(write)
      if (!stopped) schedule()
    }, everyMs)
  }
  schedule()
  return {
    async stop() {
      stopped = true
      clearTimeout(timer)
      await pending
      return { records }
    },
  }
}
