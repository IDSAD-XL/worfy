// A long Session of an Orchestrator with thousands of Subagents (worfy-polish ticket 216), generated at test time into
// the test's own temporary folder: its transcript — a bulk of turns (test/big-transcript.ts), then an Agent call, its
// launch and a task-notification with the Subagent's report for each Subagent — and `<session>/subagents/` with an
// `agent-<id>.jsonl` and an `agent-<id>.meta.json` per Subagent, as Claude Code writes them. Reports and last answers
// are 12 to 30 thousand characters: longer than real ones, so that one read of the Subagents push before ticket 216
// held the main thread over the budget on a fast machine too (in the app it held it 760-830 ms). Nothing of it is real
// data, and nothing this size is committed.
import { appendFileSync, closeSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { projectDirName } from '../../../src/main/claude-home/registry'
import { writeBigTranscript } from '../../big-transcript'
import { random } from './heavy-user'

export interface LongSessionOptions {
  /** The same seed writes the same files. */
  seed: number
  /** How many Subagents the Session started. */
  agents: number
  /** How many of them still run (the last ones). */
  running: number
  /** The size of the bulk of the transcript before the Agent calls, roughly. */
  bulkBytes: number
}

export interface LongSession {
  /** The Claude home: `<root>/home/.claude`. */
  claudeHome: string
  /** The Project of the Session: its cwd. */
  projectRoot: string
  sessionId: string
  transcript: string
  /** `<session>/subagents/`. */
  subagents: string
  agentIds: string[]
  /** The Subagents that still run. */
  running: string[]
}

const WORDS = ['ticket', 'review', 'branch', 'merge', 'gate', 'lint', 'tests', 'canvas', 'session', 'agent', 'wave', 'epic', 'worker', 'reader', 'index', 'budget', 'verified', 'exit', 'code', 'green']
/** The words of reports and last answers: the Orchestrator's agents report in the owner's language, two bytes a character in V8. */
const REPORT_WORDS = ['тикет', 'ревью', 'ветка', 'проверка', 'готово', 'тесты', 'красный', 'зелёный', 'код', 'выхода', 'файл', 'исправлено', 'gate', 'lint', 'PR', 'exit']
const TYPES = ['worfy:implementer', 'worfy:reviewer', 'worfy:scout', 'Explore', 'general-purpose']
const AT = Date.parse('2026-12-05T06:00:00.000Z')

const iso = (ms: number): string => new Date(ms).toISOString()
const line = (record: unknown): string => `${JSON.stringify(record)}\n`

/** Writes the Session under `root` (an empty folder of the test). */
export function writeLongSession(root: string, options: LongSessionOptions): LongSession {
  const next = random(options.seed)
  const words = (count: number): string => Array.from({ length: count }, () => WORDS[Math.floor(next() * WORDS.length)]).join(' ')
  const reportWords = (count: number): string => Array.from({ length: count }, () => REPORT_WORDS[Math.floor(next() * REPORT_WORDS.length)]).join(' ')
  /** A report of a few kilobytes: a verdict line, then paragraphs. */
  const report = (): string => `VERIFIED: ${reportWords(12)}\n\n${Array.from({ length: 32 + Math.floor(next() * 17) }, () => reportWords(60 + Math.floor(next() * 40))).join('\n\n')}`
  const claudeHome = join(root, 'home', '.claude')
  const projectRoot = join(root, 'repos', 'workflow')
  mkdirSync(projectRoot, { recursive: true })
  const transcripts = join(claudeHome, 'projects', projectDirName(projectRoot))
  mkdirSync(join(claudeHome, 'sessions'), { recursive: true })
  const sessionId = '21600000-0000-4000-8000-000000000216'
  const transcript = join(transcripts, `${sessionId}.jsonl`)
  const subagents = join(transcripts, sessionId, 'subagents')
  mkdirSync(subagents, { recursive: true })
  const agentIds = Array.from({ length: options.agents }, (_, n) => `a${n.toString(16).padStart(5, '0')}${Math.floor(next() * 0xffffffff).toString(16).padStart(8, '0')}`)
  const running = agentIds.slice(-options.running)
  writeBigTranscript(transcript, { sessionId, cwd: projectRoot, bytes: options.bulkBytes })
  const base = { isSidechain: false, sessionId, cwd: projectRoot }
  let calls: string[] = []
  agentIds.forEach((agentId, n) => {
    const at = AT + n * 5_000
    const toolUseId = `toolu_${agentId}`
    const type = TYPES[n % TYPES.length]!
    const description = `${type.replace(/^worfy:/, '')} ${words(3)}`
    calls.push(line({ ...base, type: 'assistant', uuid: `${toolUseId}-c`, timestamp: iso(at), message: { id: `msg_${toolUseId}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: toolUseId, name: 'Agent', input: { subagent_type: type, description, prompt: words(300), run_in_background: true } }] } }))
    calls.push(line({ ...base, type: 'user', uuid: `${toolUseId}-r`, timestamp: iso(at + 500), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agentId}` }] }] }, toolUseResult: { isAsync: true, status: 'async_launched', agentId, description } }))
    const isRunning = running.includes(agentId)
    const answer = report()
    if (!isRunning) {
      const notification = `<task-notification>\n<task-id>${agentId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>completed</status>\n<summary>Agent "${description}" completed</summary>\n<result>${answer}</result>\n</task-notification>`
      calls.push(line({ ...base, type: 'user', uuid: `${toolUseId}-n`, timestamp: iso(at + 4_000), message: { role: 'user', content: notification } }))
    }
    writeSubagent(join(subagents, `agent-${agentId}.jsonl`), { agentId, sessionId, cwd: projectRoot, at: at + 1_000, steps: 4 + Math.floor(next() * 12), words, answer: isRunning ? null : answer })
    writeFileSync(join(subagents, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: type, description, toolUseId, spawnDepth: 1, requestShape: 'background' }))
    if (calls.length >= 600) {
      appendFileSync(transcript, calls.join(''))
      calls = []
    }
  })
  appendFileSync(transcript, calls.join(''))
  writeFileSync(join(claudeHome, 'sessions', '42160.json'), JSON.stringify({ pid: 42160, sessionId, cwd: projectRoot, procStart: 'Sat Dec  5 06:00:00 2026', startedAt: AT - 60_000, status: 'busy', kind: 'interactive' }))
  return { claudeHome, projectRoot, sessionId, transcript, subagents, agentIds, running }
}

interface SubagentWrite {
  agentId: string
  sessionId: string
  cwd: string
  at: number
  steps: number
  words: (count: number) => string
  /** Its last answer; null while it runs. */
  answer: string | null
}

/** One Subagent's transcript: a prompt, tool calls with their results and, unless it still runs, its last answer. */
function writeSubagent(path: string, { agentId, sessionId, cwd, at, steps, words, answer }: SubagentWrite): void {
  const fd = openSync(path, 'w')
  try {
    const base = { isSidechain: true, sessionId, agentId, cwd }
    writeSync(fd, line({ ...base, type: 'user', uuid: `${agentId}-p`, timestamp: iso(at), message: { role: 'user', content: words(300) } }))
    for (let n = 0; n < steps; n++) {
      const tool = `${agentId}-t${n}`
      const when = iso(at + (n + 1) * 100)
      writeSync(fd, line({ ...base, type: 'assistant', uuid: `${tool}-c`, timestamp: when, message: { id: `msg_${tool}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: words(20) }, { type: 'tool_use', id: tool, name: 'Bash', input: { command: `echo ${n}` } }] } }))
      writeSync(fd, line({ ...base, type: 'user', uuid: `${tool}-r`, timestamp: when, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: words(80) }] } }))
    }
    if (answer !== null) writeSync(fd, line({ ...base, type: 'assistant', uuid: `${agentId}-end`, timestamp: iso(at + (steps + 1) * 100), message: { id: `msg_${agentId}_end`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: answer }], stop_reason: 'end_turn' } }))
  } finally {
    closeSync(fd)
  }
}

/** One record more at the end of the Session's own transcript, as the Session writes while it works. */
export async function appendToSession(session: LongSession, n: number): Promise<void> {
  const { sessionId, projectRoot: cwd, transcript } = session
  await appendFile(transcript, line({ isSidechain: false, sessionId, cwd, type: 'assistant', uuid: `live-${n}`, timestamp: iso(AT + 86_400_000 + n), message: { id: `msg_live_${n}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `Streaming ${n}` }] } }))
}

/** One record more at the end of a running Subagent's transcript: its last answer so far. */
export async function appendToSubagent(session: LongSession, agentId: string, n: number): Promise<void> {
  const { sessionId, projectRoot: cwd, subagents } = session
  await appendFile(join(subagents, `agent-${agentId}.jsonl`), line({ isSidechain: true, sessionId, agentId, cwd, type: 'assistant', uuid: `${agentId}-live-${n}`, timestamp: iso(AT + 86_400_000 + n), message: { id: `msg_${agentId}_live_${n}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `Working ${n}` }] } }))
}
