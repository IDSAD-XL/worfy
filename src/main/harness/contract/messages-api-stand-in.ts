// A local stand-in of the Anthropic Messages API for running the real Claude Code (the Agent SDK's
// own binary) without a model. Two scripts:
// - startMessagesApiStandIn: one call for the whole run. The first request that offers the tool gets
//   a scripted tool_use of it, the request that carries that tool's result is recorded and gets a
//   short text answer, every other request (a title, a count of tokens) a short text;
// - startScriptedStandIn: a chain of calls per conversation. A conversation (the main thread, each
//   Subagent) is told by a marker in its first user message and gets its calls in order, one per
//   request, then text. A Subagent's Write takes two calls in two conversations: Agent in the main
//   thread, Write in the Subagent (spike worfy-harness-guarantees/01, scripts/spikes/harness-hooks/probe.ts).
// Nothing leaves the machine: ANTHROPIC_BASE_URL points Claude Code here, and the environment it gets
// (claudeEnv) has no key of the user, a HOME of its own and no non-essential traffic.
// It lives in src/main, not in test/, so worfy runs the contract set of the Harness (./cases.ts) too.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const MODEL = 'claude-sonnet-4-5'

/** The tool call the stand-in makes the "model" write. */
export interface ScriptedToolUse {
  id: string
  name: string
  input: Record<string, unknown>
}

/** The tool_result block Claude Code sent back for the scripted call. */
export interface RecordedToolResult {
  content: unknown
  is_error?: boolean
}

export interface MessagesApiStandIn {
  url: string
  /** The tool's result as Claude Code reported it to the model; null until it came. */
  toolResult(): RecordedToolResult | null
  /** Whether a request offered the scripted tool at all. */
  offered(): boolean
  /** The names of every tool a request offered, in the order first seen. */
  toolsOffered(): string[]
  close(): Promise<void>
}

type Block = Record<string, unknown>

function sse(res: ServerResponse, events: Block[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const event of events) res.write(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
  res.end()
}

const messageStart = (id: string): Block => ({
  type: 'message_start',
  message: { id, type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
})

function text(res: ServerResponse, stream: boolean, said: string): void {
  if (!stream) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({ id: 'msg_text', type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: said }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 3 } }),
    )
    return
  }
  sse(res, [
    messageStart('msg_text'),
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: said } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ])
}

function toolUse(res: ServerResponse, call: ScriptedToolUse): void {
  sse(res, [
    messageStart(`msg_${call.id}`),
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ])
}

async function body(req: IncomingMessage): Promise<Block> {
  // Bytes first, decoded once: a character split between two chunks would turn into U+FFFD.
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Block
  } catch {
    return {}
  }
}

export interface StandInOptions {
  /**
   * Make the "model" write the call in the first request of the conversation even when that request does not offer
   * the tool: what Claude Code does with a call of a tool it does not have.
   */
  unoffered?: boolean
}

export async function startMessagesApiStandIn(call: ScriptedToolUse, standInOptions: StandInOptions = {}): Promise<MessagesApiStandIn> {
  let recorded: RecordedToolResult | null = null
  let offered = false
  let called = false
  const seen = new Set<string>()
  const server: Server = createServer((req, res) => {
    void body(req).then((json) => {
      const url = req.url ?? ''
      if (!url.startsWith('/v1/messages') || url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ input_tokens: 10 }))
        return
      }
      const stream = json.stream === true
      const messages = Array.isArray(json.messages) ? (json.messages as Block[]) : []
      const last = messages.at(-1)
      const content = Array.isArray(last?.content) ? (last.content as Block[]) : []
      const result = content.find((block) => block.type === 'tool_result' && block.tool_use_id === call.id)
      if (result !== undefined) {
        recorded = { content: result.content, ...(result.is_error === true ? { is_error: true } : {}) }
        text(res, stream, 'done')
        return
      }
      const tools = Array.isArray(json.tools) ? (json.tools as Block[]).map((tool) => tool.name) : []
      for (const name of tools) if (typeof name === 'string') seen.add(name)
      if (tools.includes(call.name) && recorded === null) {
        offered = true
        called = true
        toolUse(res, call)
        return
      }
      // The conversation's request carries the prompt as its one user message; a title or a count does not offer tools.
      if (standInOptions.unoffered === true && !called && tools.length > 0) {
        called = true
        toolUse(res, call)
        return
      }
      text(res, stream, 'ok')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    toolResult: () => recorded,
    offered: () => offered,
    toolsOffered: () => [...seen],
    close: () =>
      new Promise<void>((resolve) => {
        // A request still open (Claude Code waiting on an answer) would hold server.close() for ever.
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** A conversation's calls: the conversation whose first user message has `marker` in it gets `calls` in order. */
export interface ScriptedChain {
  marker: string
  calls: ScriptedToolUse[]
}

/** What one request of Claude Code carried, as text. */
export interface RecordedRequest {
  /** The system prompt. */
  system: string
  /** The first user message: the prompt, with what the SessionStart hooks added to it. */
  first: string
  /** The last message: a tool's result, or what a hook told the model. */
  last: string
  /** The names of the tools the request offered. */
  tools: string[]
  /** The model asked for. */
  model: string
  /** Every message, the first and the last among them: what the model sees of the conversation. */
  messages: string[]
}

export interface ScriptedStandIn {
  url: string
  /** Every request to /v1/messages that offered tools (a conversation's turn), in the order they came. */
  requests(): RecordedRequest[]
  /** Every other request to /v1/messages, which offered none: a title, the summary of a compaction, a request without tools. */
  toolFree(): RecordedRequest[]
  /** The result Claude Code sent back for the scripted call `id`; undefined until it came. */
  toolResult(id: string): RecordedToolResult | undefined
  /** From now on every request is refused with this error of the API, and Claude Code is told not to try again; null ends it. */
  refuse(error: { status: number; type: string; message: string } | null): void
  close(): Promise<void>
}

/** The text of a message's content or of a system prompt: strings and the text of every block, nested ones too. */
const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? (content as Block[]).map((b) => (typeof b.text === 'string' ? b.text : textOf(b.content))).join('\n') : ''

export async function startScriptedStandIn(chains: ScriptedChain[]): Promise<ScriptedStandIn> {
  const requests: RecordedRequest[] = []
  const toolFree: RecordedRequest[] = []
  const results = new Map<string, RecordedToolResult>()
  const scripted = new Set(chains.flatMap((chain) => chain.calls.map((call) => call.id)))
  let refusal: { status: number; type: string; message: string } | null = null
  const server: Server = createServer((req, res) => {
    void body(req).then((json) => {
      const url = req.url ?? ''
      if (refusal !== null) {
        const { status, type, message } = refusal
        res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' })
        res.end(JSON.stringify({ type: 'error', error: { type, message } }))
        return
      }
      if (!url.startsWith('/v1/messages') || url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ input_tokens: 10 }))
        return
      }
      const stream = json.stream === true
      const messages = Array.isArray(json.messages) ? (json.messages as Block[]) : []
      const answered = new Set<string>()
      for (const message of messages)
        for (const block of Array.isArray(message.content) ? (message.content as Block[]) : [])
          if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
            answered.add(block.tool_use_id)
            if (scripted.has(block.tool_use_id)) results.set(block.tool_use_id, { content: block.content, ...(block.is_error === true ? { is_error: true } : {}) })
          }
      const tools = Array.isArray(json.tools) ? (json.tools as Block[]).map((tool) => String(tool.name)) : []
      const first = textOf(messages[0]?.content)
      const recorded: RecordedRequest = { system: textOf(json.system), first, last: textOf(messages.at(-1)?.content), tools, model: String(json.model), messages: messages.map((message) => textOf(message.content)) }
      // A title or a summary offers no tools: it is no turn of a conversation.
      if (tools.length === 0) {
        toolFree.push(recorded)
        text(res, stream, 'ok')
        return
      }
      requests.push(recorded)
      const next = chains.find((chain) => first.includes(chain.marker))?.calls.find((call) => !answered.has(call.id))
      if (next !== undefined && tools.includes(next.name)) {
        toolUse(res, next)
        return
      }
      text(res, stream, 'done')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests: () => [...requests],
    toolFree: () => [...toolFree],
    toolResult: (id) => results.get(id),
    refuse: (error) => void (refusal = error),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/**
 * The whole environment Claude Code gets: the stand-in as its API, a key that is no key, `home` as
 * its HOME and config folder (its transcripts go there, not to ~/.claude), and no telemetry, update
 * check or other traffic of its own.
 */
export function claudeEnv(standIn: Pick<MessagesApiStandIn, 'url'>, home: string): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: `${home}/.claude`,
    ANTHROPIC_BASE_URL: standIn.url,
    ANTHROPIC_API_KEY: 'sk-ant-stand-in-not-a-key',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_AUTOUPDATER: '1',
  }
  // Windows needs these to start a process at all.
  for (const name of ['SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'ComSpec']) {
    const value = process.env[name]
    if (value !== undefined) env[name] = value
  }
  return env
}
