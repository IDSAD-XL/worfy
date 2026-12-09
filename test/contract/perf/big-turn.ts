// The big turn of worfy-agent-turn ticket 11: one turn of a Claude Code Session — from a message of the person to the end
// of its answer — of the shape of the largest turn the measure of the Epic found (docs/product/affectui/notes/
// fit-agent-turn.md, section 8): 5638 calls with the steps of its Subagents, 474 of them its own, 60 background Subagents,
// whose files hold about 72 MB. Generated at test time into the test's own Claude home, from the shape alone: nothing in
// it comes from a real transcript, and nothing this size is committed.
//
// What it writes, as Claude Code writes it:
//   - `projects/<project>/<session>.jsonl`: the person's message, then the Session's own calls — single ones, a few
//     answers with three calls at once, some errors and some long calls — every eighth an Agent call that starts a
//     background Subagent (its launch names the Subagent's file by `agentId`), the task-notification of each Subagent
//     where it ended, and the last answer;
//   - `projects/<project>/<session>/subagents/agent-<id>.jsonl` and `.meta.json` per Subagent: its prompt, its steps one
//     after another — Read, Grep, Bash and Edit in turn, so no three of one tool stand in a row and fold into one row of
//     the Sequence view —, each result a short first line and a long rest, and its last answer.
// Every file is written a line at a time, never as one string of its whole size.
import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { projectDirName } from '../../../src/main/claude-home/registry'

const MB = 1024 * 1024

/** The shape of the turn: the largest of the measure. */
export const BIG_TURN = {
  /** Every call of the turn: the Session's own and its Subagents' steps. */
  calls: 5638,
  /** The Session's own calls, its Agent calls among them. */
  ownCalls: 474,
  /** The Subagents the turn starts, all in the background. */
  subagents: 60,
  /** The bytes of the Subagents' files together, about. */
  subagentBytes: 72 * MB,
  /** An Agent call is every this many of the Session's own calls. */
  agentEvery: 8,
  /** An answer of three calls at once is every this many of the Session's own calls. */
  parallelEvery: 40,
} as const

/** The tools of the steps, in turn. */
const TOOLS = ['Read', 'Grep', 'Bash', 'Edit'] as const
const SUBAGENT_TYPES = ['worfy:implementer', 'worfy:reviewer', 'worfy:scout', 'Explore', 'general-purpose']
/** A call answers in this long; every LONG_EVERY-th takes LONG_MS, an answer of its own in the view. */
const CALL_MS = 400
const LONG_MS = 12_000
const LONG_EVERY = 29
/** Every ERROR_EVERY-th call fails: a dozen in the turn, as the measure's most. */
const ERROR_EVERY = 460
/** The pause between one call's answer and the next call of the same caller. */
const GAP_MS = 2_100
const SUBAGENT_GAP_MS = 600
/** How long after the last answer the turn ends. */
const END_MS = 2_000

export interface BigTurnOptions {
  sessionId: string
  /** The Project the Session runs in: its cwd. */
  projectRoot: string
  /** When the turn's last answer comes, ms; the rest lies before it. */
  end: number
  /** The bytes of the Subagents' files together; BIG_TURN.subagentBytes by default. */
  subagentBytes?: number
}

export interface BigTurn {
  sessionId: string
  transcript: string
  /** `<session>/subagents/`. */
  subagents: string
  agentIds: string[]
  /** The person's message: the turn's start. */
  start: number
  end: number
  /** Every call written: the Session's own and the Subagents' steps. */
  calls: number
  ownCalls: number
  /** The call that starts last. */
  lastCallId: string
  /** The bytes written into the Subagents' files. */
  subagentBytes: number
}

const iso = (ms: number): string => new Date(ms).toISOString()
const line = (record: unknown): string => `${JSON.stringify(record)}\n`
const usage = { input_tokens: 3, output_tokens: 40, cache_creation_input_tokens: 120, cache_read_input_tokens: 30_000 }

/** The input of a call of `tool`, the `n`-th of its caller `who`. */
function inputOf(tool: string, who: string, n: number): Record<string, unknown> {
  if (tool === 'Read') return { file_path: `src/${who}/module-${n}.ts` }
  if (tool === 'Grep') return { pattern: `name${n}`, path: `src/${who}` }
  if (tool === 'Bash') return { command: `pnpm test ${who}-${n}` }
  return { file_path: `src/${who}/module-${n}.ts`, old_string: `before ${n}`, new_string: `after ${n}` }
}

/** One call: the record of the assistant's message and the result of each of its tool uses. */
interface Call {
  id: string
  tool: string
  input: Record<string, unknown>
  start: number
  end: number
  isError: boolean
}

/** A Subagent of the turn: its Agent call, its steps and its end, in time from the turn's start. */
interface SubagentPlan {
  agentId: string
  toolUseId: string
  type: string
  description: string
  launched: number
  steps: Call[]
  ended: number
}

/**
 * The plan of the turn, in ms from the person's message: the Session's own answers (each one call, or three at once) and
 * its Subagents with their steps. Pure: the same shape every time.
 */
function planOf(): { answers: Call[][]; subagents: SubagentPlan[]; last: number } {
  const answers: Call[][] = []
  const subagents: SubagentPlan[] = []
  const totalSteps = BIG_TURN.calls - BIG_TURN.ownCalls
  let at = 1_000
  let own = 0
  let calls = 0
  const nextCall = (tool: string, who: string, n: number, start: number): Call => {
    calls += 1
    const long = calls % LONG_EVERY === 0
    return { id: `toolu_big_${String(calls).padStart(5, '0')}`, tool, input: inputOf(tool, who, n), start, end: start + (long ? LONG_MS : CALL_MS), isError: calls % ERROR_EVERY === 0 }
  }
  while (own < BIG_TURN.ownCalls) {
    if (own % BIG_TURN.agentEvery === 0 && subagents.length < BIG_TURN.subagents) {
      const k = subagents.length
      const agentId = `abigturn${String(k).padStart(9, '0')}`
      const toolUseId = `toolu_big_agent_${String(k).padStart(2, '0')}`
      const type = SUBAGENT_TYPES[k % SUBAGENT_TYPES.length]!
      const launched = at
      // The steps left are shared out as evenly as they go: the first Subagents take one more.
      const count = Math.floor(totalSteps / BIG_TURN.subagents) + (k < totalSteps % BIG_TURN.subagents ? 1 : 0)
      const steps: Call[] = []
      let step = launched + 1_000
      for (let n = 0; n < count; n++) {
        const call = nextCall(TOOLS[n % TOOLS.length]!, `agent-${k}`, n, step)
        steps.push(call)
        step = call.end + SUBAGENT_GAP_MS
      }
      subagents.push({ agentId, toolUseId, type, description: `${type.replace(/^worfy:/u, '')} part ${k}`, launched, steps, ended: step })
      answers.push([{ id: toolUseId, tool: 'Agent', input: {}, start: launched, end: launched + 500, isError: false }])
      own += 1
      at += 500 + GAP_MS
      continue
    }
    // Three calls at once — unless one of them would be the next Agent call or past the Session's own calls.
    const together = own % BIG_TURN.parallelEvery === 1 && own + 3 <= BIG_TURN.ownCalls ? 3 : 1
    const answer: Call[] = []
    for (let n = 0; n < together; n++) answer.push(nextCall(TOOLS[(own + n) % TOOLS.length]!, 'session', own + n, at + n * 50))
    answers.push(answer)
    own += together
    at = Math.max(...answer.map((call) => call.end)) + GAP_MS
  }
  const last = Math.max(at, ...subagents.map((subagent) => subagent.ended))
  return { answers, subagents, last }
}

/** The text of a result: a short first line, the one a window gets, and `bytes` more of the rest. */
function resultText(call: Call, filler: string, bytes: number): string {
  const first = call.isError ? `Error: ${call.tool} failed on ${call.id}` : `${call.tool} ok: ${call.id}`
  return bytes <= 0 ? first : `${first}\n${filler.slice(0, bytes)}`
}

/** Writes the turn into `claudeHome`; answers what it wrote. */
export function writeBigTurn(claudeHome: string, options: BigTurnOptions): BigTurn {
  const { sessionId, projectRoot } = options
  const plan = planOf()
  const start = options.end - plan.last - END_MS
  const time = (ms: number): string => iso(start + ms)
  const folder = join(claudeHome, 'projects', projectDirName(projectRoot))
  const subagentsDir = join(folder, sessionId, 'subagents')
  mkdirSync(subagentsDir, { recursive: true })
  const base = { isSidechain: false, sessionId, cwd: projectRoot, version: '2.1.332' }
  let uuid = 0
  const id = (): string => `b0000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`

  // The Session's transcript: records in the order of their time.
  const records: { at: number; order: number; text: string }[] = []
  const add = (at: number, record: Record<string, unknown>): void => {
    records.push({ at, order: records.length, text: line({ ...base, ...record, uuid: id(), timestamp: time(at) }) })
  }
  add(0, { type: 'user', message: { role: 'user', content: 'Ship the Wave: start the agents, review each Ticket and keep me posted.' } })
  const byToolUse = new Map(plan.subagents.map((subagent) => [subagent.toolUseId, subagent]))
  for (const answer of plan.answers) {
    const content = answer.map((call) => {
      const subagent = byToolUse.get(call.id)
      const input = subagent === undefined ? call.input : { description: subagent.description, subagent_type: subagent.type, prompt: `Work on ${subagent.description}.`, run_in_background: true }
      return { type: 'tool_use', id: call.id, name: call.tool, input }
    })
    add(answer[0]!.start, { type: 'assistant', message: { id: `msg_${answer[0]!.id}`, model: 'claude-opus-5-5', type: 'message', role: 'assistant', content, stop_reason: 'tool_use', usage } })
    for (const call of answer) {
      const subagent = byToolUse.get(call.id)
      if (subagent !== undefined) {
        add(call.end, {
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${subagent.agentId}` }] }] },
          toolUseResult: { isAsync: true, status: 'async_launched', agentId: subagent.agentId, description: subagent.description, agentType: subagent.type },
        })
        continue
      }
      add(call.end, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: resultText(call, '', 0), is_error: call.isError }] } })
    }
  }
  for (const subagent of plan.subagents) {
    const notification = `<task-notification>\n<task-id>${subagent.agentId}</task-id>\n<tool-use-id>${subagent.toolUseId}</tool-use-id>\n<status>completed</status>\n<summary>Agent "${subagent.description}" completed</summary>\n<result>${subagent.description}: done.</result>\n</task-notification>`
    // Claude Code hands a report over between two answers of the Session, never while its own call runs.
    const at = subagent.ended + 300
    const running = plan.answers.find((answer) => answer[0]!.start <= at && at <= Math.max(...answer.map((call) => call.end)))
    add(running === undefined ? at : Math.max(...running.map((call) => call.end)) + 100, { type: 'user', message: { role: 'user', content: notification } })
  }
  add(plan.last + END_MS, { type: 'assistant', message: { id: 'msg_big_end', model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Every Ticket of the Wave is reviewed.' }], stop_reason: 'end_turn', usage } })
  records.sort((a, b) => a.at - b.at || a.order - b.order)
  const transcript = join(folder, `${sessionId}.jsonl`)
  writeLines(transcript, records.map((record) => record.text))

  // The Subagents' files: the bytes shared out over their steps.
  const steps = plan.subagents.reduce((sum, subagent) => sum + subagent.steps.length, 0)
  const perStep = Math.max(0, Math.floor((options.subagentBytes ?? BIG_TURN.subagentBytes) / steps) - 400)
  const filler = 'reviewed the module and its tests, nothing to change here; '.repeat(Math.ceil(perStep / 58) + 1)
  let subagentBytes = 0
  for (const subagent of plan.subagents) {
    const own = { isSidechain: true, sessionId, agentId: subagent.agentId, cwd: projectRoot, version: '2.1.332' }
    let n = 0
    const record = (at: number, rest: Record<string, unknown>): string => line({ ...own, ...rest, uuid: `${subagent.agentId}-${(n += 1)}`, timestamp: time(at) })
    const lines = [record(subagent.launched + 500, { type: 'user', message: { role: 'user', content: `Work on ${subagent.description}.` } })]
    for (const call of subagent.steps) {
      lines.push(record(call.start, { type: 'assistant', message: { id: `msg_${call.id}`, model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: call.id, name: call.tool, input: call.input }], stop_reason: 'tool_use', usage } }))
      lines.push(record(call.end, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: resultText(call, filler, perStep), is_error: call.isError }] } }))
    }
    lines.push(record(subagent.ended, { type: 'assistant', message: { id: `msg_${subagent.agentId}_end`, model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'text', text: `${subagent.description}: done.` }], stop_reason: 'end_turn', usage } }))
    subagentBytes += writeLines(join(subagentsDir, `agent-${subagent.agentId}.jsonl`), lines)
    writeFileSync(join(subagentsDir, `agent-${subagent.agentId}.meta.json`), JSON.stringify({ agentType: subagent.type, description: subagent.description, toolUseId: subagent.toolUseId, spawnDepth: 1, requestShape: 'background' }))
  }

  const ownCalls = plan.answers.reduce((sum, answer) => sum + answer.length, 0)
  const all = [...plan.answers.flat(), ...plan.subagents.flatMap((subagent) => subagent.steps)]
  const lastCall = all.reduce((latest, call) => (call.start > latest.start ? call : latest))
  return {
    sessionId,
    transcript,
    subagents: subagentsDir,
    agentIds: plan.subagents.map((subagent) => subagent.agentId),
    start,
    end: options.end,
    calls: all.length,
    ownCalls,
    lastCallId: lastCall.id,
    subagentBytes,
  }
}

/** Writes `lines` into `path` one at a time; answers the bytes written. */
function writeLines(path: string, lines: readonly string[]): number {
  const fd = openSync(path, 'w')
  let bytes = 0
  try {
    for (const text of lines) bytes += writeSync(fd, text)
  } finally {
    closeSync(fd)
  }
  return bytes
}
