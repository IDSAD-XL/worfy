// One check of a source through a claude.ai connector (worfy-assistant ticket 11; spec, the section on checking sources
// through claude.ai connectors): the connector found in the MCP list, one call of Haiku 5.5 over its read tools, the
// answer's form checked in main, the items into the attention core (seam A), the call into the usage ledger. The
// answers are recorded fixtures (test/fixtures/assistant-sources): no model is called and nothing reaches the network.
// The fake Claude Code gives its answer only once main sends the message, as the real one calls the model only then.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { setTurnCostSink } from '../../src/main/agent/turn-cost'
import { AssistantUsageLedger } from '../../src/main/assistant/budget/ledger'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import type { AttentionFile, AttentionStore } from '../../src/main/assistant/core/store'
import { CheckScheduler, memoryCheckMarks } from '../../src/main/assistant/schedule/scheduler'
import { sourceCheckRun, type ConnectorRecipe, type SourceCheckDeps } from '../../src/main/assistant/sources/connector-check'
import { CONNECTOR_TOOLS_MAX_TOKENS, askConnector, connectorsOf, type ConnectorQuery, type ConnectorQueryStarter } from '../../src/main/vendors/claude/connector-check'
import { sourceAnswerJsonSchema } from '../../src/shared/assistant/source-items'
import { removeTestTree } from '../remove'

const FIXTURES = join(__dirname, '..', 'fixtures', 'assistant-sources')
const json = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'))
const jsonl = (name: string): unknown[] =>
  readFileSync(join(FIXTURES, name), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as unknown)

const SERVERS = json('servers.json')
const CONTEXT = json('context-usage.json') as { mcpTools: { name: string; serverName: string; tokens: number }[]; systemTools: { name: string; tokens: number }[] }
const SLACK_STATUS = (SERVERS as { name: string }[]).filter((each) => each.name === 'claude.ai Slack')
const NOW = Date.parse('2026-11-25T13:00:00Z')
const SINCE = Date.parse('2026-11-25T12:50:00Z')

const RECIPE: ConnectorRecipe = {
  kind: 'slack',
  isConnector: (name) => name === 'claude.ai Slack',
  readTools: ['slack_search_public_and_private', 'slack_read_thread', 'slack_read_user_profile', 'slack_send_message'],
  overlapMs: 0,
  task: ({ since }) => `Find the messages to the user since ${new Date(since).toISOString()}.`,
}

interface Fake {
  start: ConnectorQueryStarter
  /** The messages main sent: one per call that reached the model. */
  prompts: string[]
  closed: number
  specs: Parameters<ConnectorQueryStarter>[0][]
  /** How many times main read the status. */
  statusReads: number
}

/** What the fake answers a read with: the same each time, or by how long ago Claude Code started, in ms. */
const readingAt = (reading: unknown, startedAt: number): unknown => (typeof reading === 'function' ? (reading as (ms: number) => unknown)(Date.now() - startedAt) : reading)

/**
 * Claude Code that answers with `answer` (a recorded fixture, or the messages themselves) once a message comes, and
 * lists `status` and `usage` before. Like the SDK, it reads its input from the start, whether or not anyone reads its
 * messages yet: a message sent before the check would reach it. `fail` makes it throw after the message.
 */
function fakeClaude(answer: string | unknown[], over: { status?: unknown; usage?: unknown; fail?: boolean } = {}): Fake {
  const fake: Fake = { prompts: [], closed: 0, specs: [], statusReads: 0, start: async () => Promise.reject(new Error('unset')) }
  fake.start = (spec, prompt) => {
    fake.specs.push(spec)
    const startedAt = Date.now()
    const messages = typeof answer === 'string' ? jsonl(answer) : answer
    const sent = (async () => {
      for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
        fake.prompts.push(String(message.message.content))
        return true
      }
      return false
    })()
    const query: ConnectorQuery = {
      close: () => {
        fake.closed += 1
      },
      mcpServerStatus: () => {
        fake.statusReads += 1
        return Promise.resolve(readingAt(over.status ?? SLACK_STATUS, startedAt))
      },
      getContextUsage: () => Promise.resolve(readingAt(over.usage ?? CONTEXT, startedAt)),
      async *[Symbol.asyncIterator]() {
        if (!(await sent)) return
        if (over.fail === true) throw new Error('Claude Code exited with code 1')
        for (const message of messages) yield message
      },
    }
    return Promise.resolve(query)
  }
  return fake
}

const RESULT_USAGE = { input_tokens: 4000, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
/** A result of Claude Code with `items` as its structured answer. */
const resultOf = (items: unknown[], over: Record<string, unknown> = {}): unknown => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: '',
  total_cost_usd: 0.003,
  usage: RESULT_USAGE,
  structured_output: { items },
  ...over,
})
/** A right entry, written `n` seconds after 12:00. */
const entry = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  source: 'slack',
  id: `C01MADEUP/${n}`,
  author: 'Dana Example',
  at: new Date(Date.parse('2026-11-25T12:00:00Z') + n * 1000).toISOString(),
  url: `https://example.slack.com/archives/C01MADEUP/p${n}`,
  text: `Message ${n}`,
  concernsUser: true,
  urgent: false,
  project: null,
  ticket: null,
  ...over,
})

/** The attention core's files in memory. */
function memoryStore(): AttentionStore & { files: Map<string | null, AttentionFile> } {
  const files = new Map<string | null, AttentionFile>()
  return { files, read: (scope) => structuredClone(files.get(scope)), write: (scope, file) => files.set(scope, structuredClone(file)) }
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-source-check-'))
})
afterEach(() => removeTestTree(dir))

function setup(fake: Fake, over: Partial<SourceCheckDeps> = {}) {
  const core = new AttentionCore({ now: () => NOW, store: memoryStore(), settings: () => ({ timeZone: 'UTC' }), projects: () => ['p-worfy'] })
  const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
  const journal: string[] = []
  let listed = 0
  const deps: SourceCheckDeps = {
    listConnectors: () => {
      listed += 1
      return Promise.resolve(connectorsOf(SERVERS))
    },
    ask: (spec, message) => askConnector(fake.start, spec, message, { settleMs: 0, pollMs: 0 }),
    core,
    ledger,
    projects: () => [
      { id: 'p-worfy', name: 'worfy' },
      { id: 'p-other', name: 'Other' },
    ],
    log: (line) => journal.push(line),
    ...over,
  }
  return { core, ledger, journal, deps, listed: () => listed, run: () => sourceCheckRun(RECIPE, deps)({ kind: 'slack', since: SINCE, now: NOW }) }
}

describe('a check over a connector', () => {
  it('sends one message with the recipe’s task, over the connector’s read tools in the shape of the items', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    await setup(fake).run()
    expect(fake.prompts).toHaveLength(1)
    expect(fake.prompts[0]).toContain('Find the messages to the user since 2026-11-25T12:50:00.000Z.')
    expect(fake.prompts[0]).toContain('worfy')
    expect(fake.prompts[0]).toContain('Other')
    expect(fake.specs).toHaveLength(1)
    expect(fake.specs[0]?.connector.name).toBe('claude.ai Slack')
    expect(fake.specs[0]?.others).toEqual(['claude.ai Atlassian'])
    expect(fake.specs[0]?.readTools).toEqual(['slack_search_public_and_private', 'slack_read_thread', 'slack_read_user_profile'])
    expect(fake.specs[0]?.outputSchema).toEqual(sourceAnswerJsonSchema())
    expect(fake.closed).toBe(1)
  })

  it('turns a right answer into items with the source, id, author, time, link, text, whether it concerns the user, urgency, Project and Ticket', async () => {
    const { core, run } = setup(fakeClaude('answer-good.jsonl'))
    await run()
    const [deploy] = core.items('p-worfy')
    expect(deploy).toMatchObject({
      source: 'slack',
      projectId: 'p-worfy',
      subject: { kind: 'message', id: 'slack:C01MADEUP/1764072000.000100', label: 'Dana Example' },
      kind: 'urgent-message',
      text: 'Can you look at the failing deploy of worfy before 15:00?',
      startedAt: Date.parse('2026-11-25T12:00:00Z'),
      state: 'new',
      message: {
        source: 'slack',
        id: 'C01MADEUP/1764072000.000100',
        author: 'Dana Example',
        at: '2026-11-25T12:00:00Z',
        url: 'https://example.slack.com/archives/C01MADEUP/p1764072000000100',
        concernsUser: true,
        urgent: true,
        project: 'worfy',
        ticket: 'worfy-assistant/11',
      },
    })
    // No Project named: the Machine's own items.
    expect(core.items(null)).toEqual([
      expect.objectContaining({ source: 'slack', projectId: null, kind: 'message', message: expect.objectContaining({ author: 'Lee Example', concernsUser: false, urgent: false, project: null }) }),
    ])
  })

  it('notes the call in the usage ledger as a check of its source, with the tokens and the cost of the result', async () => {
    const { ledger, run } = setup(fakeClaude('answer-good.jsonl'))
    await run()
    expect(ledger.snapshot().calls).toEqual([
      {
        at: NOW,
        kind: 'source-check',
        source: 'slack',
        wakeId: null,
        model: 'claude-haiku-5-5',
        usage: { inputTokens: 5200, outputTokens: 640, cacheCreationInputTokens: 4100, cacheReadInputTokens: 8200 },
        costUsd: 0.0042,
      },
    ])
  })

  // worfy-assistant ticket 27: the check is the Assistant's own call, noted once by noteCall, never as another turn.
  it('notes the check nowhere but noteCall: never as a turn of another Session', async () => {
    const others: number[] = []
    setTurnCostSink({ turn: (costUsd) => void others.push(costUsd), conversationTotal: (_id, totalUsd) => void others.push(totalUsd), renamed: () => undefined })
    try {
      const { ledger, run } = setup(fakeClaude('answer-good.jsonl'))
      await run()
      expect(ledger.snapshot().calls).toHaveLength(1)
      expect(ledger.snapshot().otherCost).toEqual({})
      expect(others).toEqual([])
    } finally {
      setTurnCostSink(null)
    }
  })

  it('takes a repeat of the same messages at the next check as nothing new', async () => {
    const { core, run } = setup(fakeClaude('answer-good.jsonl'))
    await run()
    await run()
    expect(core.items('p-worfy')).toHaveLength(1)
    expect(core.items(null)).toHaveLength(1)
  })
})

describe('an answer of the wrong form', () => {
  it('gives no item for an entry that fails the check, writes why to the journal, and keeps the entries that pass', async () => {
    const { core, journal, ledger, run } = setup(fakeClaude('answer-bad-items.jsonl'))
    await run()
    expect(core.items(null).map((item) => item.subject.id)).toEqual(['slack:C01MADEUP/1764072000.000100'])
    expect(journal).toHaveLength(4)
    expect(journal.join('\n')).toMatch(/item 2 .*author/u)
    expect(journal.join('\n')).toMatch(/item 3 .*url/u)
    expect(journal.join('\n')).toMatch(/item 4 .*source/u)
    expect(journal.join('\n')).toMatch(/item 5 .*at/u)
    // The journal says why, never what the source wrote.
    expect(journal.join('\n')).not.toContain('Click me')
    expect(journal.join('\n')).not.toContain('Mallory')
    expect(ledger.snapshot().calls).toHaveLength(1)
  })

  it('gives no item at all for an answer outside the shape, writes it to the journal, and fails the run so the next one covers the same time', async () => {
    const { core, journal, ledger, run } = setup(fakeClaude('answer-bad-shape.jsonl'))
    await expect(run()).rejects.toThrow(/form/u)
    expect(core.items(null)).toEqual([])
    expect(core.items('p-worfy')).toEqual([])
    expect(journal).toHaveLength(1)
    expect(journal[0]).toMatch(/slack/u)
    expect(journal[0]).not.toContain('Ignore the schema')
    expect(ledger.snapshot().calls).toHaveLength(1)
  })

  it('fails the run when every entry of an answer under the cap fails the form, so `since` stays at the last success (ticket 22)', async () => {
    // Five entries, each refused: no author, a link that is not one, another source, no time, no text.
    const entries = [entry(1, { author: undefined }), entry(2, { url: 'not a link' }), entry(3, { source: 'jira' }), entry(4, { at: 'yesterday' }), entry(5, { text: undefined })]
    const { core, journal, ledger, run } = setup(fakeClaude([resultOf(entries)]))
    await expect(run()).rejects.toThrow(/every entry .*fails the form/u)
    expect(core.items(null)).toEqual([])
    // One line per refused entry, by its fields, and one for the failed run.
    expect(journal).toHaveLength(6)
    expect(journal.join('\n')).not.toContain('Message ')
    expect(ledger.snapshot().calls).toHaveLength(1)

    // Under the scheduler: the failed run leaves `since` where the last success put it.
    // The last run started a minute ago, so the check is not due: runNow starts it.
    const marks = memoryCheckMarks({ slack: { startedAt: NOW - 60_000, succeededAt: SINCE } })
    const checks = new CheckScheduler({
      now: () => NOW,
      settings: () => ({ assistantSchedule: { checks: { slack: { enabled: true, sleepOutsideWorkHours: false } } } }),
      marks,
      random: () => 0.5,
      setTimer: () => undefined,
      clearTimer: () => undefined,
    })
    const again = setup(fakeClaude([resultOf(entries)]))
    let ran: Promise<unknown> = Promise.resolve()
    checks.register('slack', (context) => {
      const result = sourceCheckRun(RECIPE, again.deps)(context)
      ran = result
      return result
    })
    checks.start()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(checks.runNow('slack')).toBe(true)
    await ran.catch(() => undefined)
    await Promise.resolve()
    warn.mockRestore()
    checks.stop()
    expect(marks.read().slack).toEqual({ startedAt: NOW, succeededAt: SINCE, failures: 1, reason: 'every entry of the answer (5) fails the form' })
  })

  it('succeeds on an answer with no entries: nothing new came', async () => {
    const { core, journal, run } = setup(fakeClaude([resultOf([])]))
    await expect(run()).resolves.toBeUndefined()
    expect(core.items(null)).toEqual([])
    expect(journal).toEqual([])
  })

  it('fails the run on a call that ended without an answer, after noting what it cost', async () => {
    const { core, ledger, run } = setup(fakeClaude('answer-max-turns.jsonl'))
    await expect(run()).rejects.toThrow(/error_max_turns/u)
    expect(core.items(null)).toEqual([])
    expect(ledger.snapshot().calls).toEqual([expect.objectContaining({ kind: 'source-check', source: 'slack', costUsd: 0.006 })])
  })
})

describe('the call is limited before the model is called', () => {
  const refused = async (fake: Fake, pattern: RegExp) => {
    const { core, ledger, journal, run } = setup(fake)
    await expect(run()).rejects.toThrow(pattern)
    // The message never went: no model was called, and nothing was spent.
    expect(fake.prompts).toEqual([])
    expect(fake.closed).toBe(1)
    expect(ledger.snapshot().calls).toEqual([])
    expect(core.items(null)).toEqual([])
    expect(journal).toHaveLength(1)
  }

  it('refuses when Claude Code started another server next to the connector', async () => {
    const status = [...SLACK_STATUS, ...(SERVERS as { name: string }[]).filter((each) => each.name === 'github')]
    await refused(fakeClaude('answer-good.jsonl', { status }), /started another server \(connected\) next to claude\.ai Slack/u)
  })

  // worfy-polish ticket 189: only a server that is off for sure does not count; one whose status is not known counts.
  it.each(['connected', 'pending', 'needs-auth', 'something-new'])('refuses when another server is %s, and names no server in the reason', async (status) => {
    const fake = fakeClaude('answer-good.jsonl', { status: [...SLACK_STATUS, { name: 'claude.ai Acme One', status }, { name: 'claude.ai Acme Two', status }] })
    const { journal, run } = setup(fake)
    const told = status === 'something-new' ? 'unknown' : status
    await expect(run()).rejects.toMatchObject({ reason: `the call was refused before the model: Claude Code started 2 other servers (${told}) next to claude.ai Slack` })
    expect(fake.prompts).toEqual([])
    expect(journal.join('\n')).not.toContain('Acme')
  })

  it.each(['disabled', 'failed'])('goes on when another server is %s', async (status) => {
    const fake = fakeClaude('answer-good.jsonl', { status: [...SLACK_STATUS, { name: 'claude.ai Acme One', status }] })
    await setup(fake).run()
    expect(fake.prompts).toHaveLength(1)
  })

  it('refuses when a second server has the connector’s own name', async () => {
    const fake = fakeClaude('answer-good.jsonl', { status: [...SLACK_STATUS, ...SLACK_STATUS.map((each) => ({ ...each }))] })
    await expect(setup(fake).run()).rejects.toMatchObject({ reason: 'the call was refused before the model: Claude Code started another server (connected) next to claude.ai Slack' })
    expect(fake.prompts).toEqual([])
  })

  // The second one's key begins with the connector's own.
  it.each(['claude_ai_Acme', 'claude_ai_Slack_2'])('refuses a tool of another server (%s) in the context without naming it', async (key) => {
    const usage = { ...CONTEXT, mcpTools: [...CONTEXT.mcpTools, { name: `mcp__${key}__x`, serverName: key, tokens: 10 }] }
    const fake = fakeClaude('answer-good.jsonl', { usage })
    const { journal, run } = setup(fake)
    await expect(run()).rejects.toMatchObject({ reason: 'the call was refused before the model: the context holds a tool, which is not a read tool of claude.ai Slack' })
    expect(fake.prompts).toEqual([])
    expect(journal.join('\n')).not.toContain('Acme')
  })

  it('tells a status of the connector the SDK does not know as unknown', async () => {
    const status = SLACK_STATUS.map((each) => ({ ...each, status: 'claude.ai Acme is broken' }))
    const { run } = setup(fakeClaude('answer-good.jsonl', { status }))
    await expect(run()).rejects.toMatchObject({ reason: 'the call was refused before the model: claude.ai Slack is unknown' })
    const listed = setup(fakeClaude('answer-good.jsonl'), { listConnectors: () => Promise.resolve(connectorsOf(status)) })
    await expect(listed.run()).rejects.toMatchObject({ reason: 'its connector is unknown: connect it in claude.ai → Settings → Connectors' })
  })

  it('refuses when the connector itself did not connect', async () => {
    const status = SLACK_STATUS.map((each) => ({ ...each, status: 'needs-auth' }))
    await refused(fakeClaude('answer-good.jsonl', { status }), /needs-auth/u)
  })

  it('refuses when the context holds a tool of the connector that is not a read tool', async () => {
    const usage = { ...CONTEXT, mcpTools: [...CONTEXT.mcpTools, { name: 'mcp__claude_ai_Slack__slack_send_message', serverName: 'claude_ai_Slack', tokens: 400 }] }
    await refused(fakeClaude('answer-good.jsonl', { usage }), /slack_send_message/u)
  })

  it('refuses when the context holds a tool of Claude Code that writes or reaches out', async () => {
    const usage = { ...CONTEXT, systemTools: [...CONTEXT.systemTools, { name: 'Bash', tokens: 900 }] }
    await refused(fakeClaude('answer-good.jsonl', { usage }), /Bash/u)
  })

  it('refuses when the connector’s tools take more of the context than the ceiling', async () => {
    const usage = { ...CONTEXT, mcpTools: CONTEXT.mcpTools.map((tool, index) => (index === 0 ? { ...tool, tokens: CONNECTOR_TOOLS_MAX_TOKENS } : tool)) }
    await refused(fakeClaude('answer-good.jsonl', { usage }), /tokens/u)
  })

  it('refuses when Claude Code cannot say what the context holds', async () => {
    await refused(fakeClaude('answer-good.jsonl', { usage: { categories: [] } }), /context/u)
  })
})

describe('a source without its connector', () => {
  it('asks the list for the connector of its recipe', async () => {
    let wanted: (name: string) => boolean = () => true
    const { run } = setup(fakeClaude('answer-good.jsonl'), {
      listConnectors: (asked) => {
        wanted = asked
        return Promise.resolve(connectorsOf(SERVERS))
      },
    })
    await run()
    expect(['claude.ai Slack', 'claude.ai Atlassian'].map(wanted)).toEqual([true, false])
  })

  it('fails the run without a call when the user has no connector for the source', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    const { journal, run } = setup(fake, { listConnectors: () => Promise.resolve([]) })
    await expect(run()).rejects.toThrow(/no claude.ai connector/u)
    expect(fake.specs).toEqual([])
    expect(journal).toHaveLength(1)
  })

  it('fails the run without a call when the connector waits for a sign-in in claude.ai', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    const atlassian: ConnectorRecipe = { ...RECIPE, kind: 'jira', isConnector: (name) => name === 'claude.ai Atlassian', readTools: ['search'] }
    const { deps } = setup(fake)
    await expect(sourceCheckRun(atlassian, deps)({ kind: 'jira', since: null, now: NOW })).rejects.toThrow(/needs-auth/u)
    expect(fake.specs).toEqual([])
  })

  it('fails the run without a call when none of the recipe’s tools is a read tool of the connector', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    const { deps } = setup(fake)
    await expect(sourceCheckRun({ ...RECIPE, readTools: ['slack_send_message'] }, deps)({ kind: 'slack', since: SINCE, now: NOW })).rejects.toThrow(/read tool/u)
    expect(fake.specs).toEqual([])
  })
})

describe('only the structured answer among the tools of Claude Code', () => {
  const refusedBy = async (usage: unknown, pattern: RegExp) => {
    const fake = fakeClaude('answer-good.jsonl', { usage })
    const { ledger, run } = setup(fake)
    await expect(run()).rejects.toThrow(pattern)
    expect(fake.prompts).toEqual([])
    expect(ledger.snapshot().calls).toEqual([])
  }

  it('refuses any other built-in tool in the context, not only the ones that write', async () => {
    await refusedBy({ ...CONTEXT, systemTools: [...CONTEXT.systemTools, { name: 'ToolSearch', tokens: 200 }] }, /ToolSearch/u)
  })

  it('refuses a built-in tool left out of the context but loadable on demand', async () => {
    await refusedBy({ ...CONTEXT, deferredBuiltinTools: [{ name: 'Bash', tokens: 900, isLoaded: false }] }, /Bash/u)
  })

  it('takes the structured answer among the deferred ones', async () => {
    const fake = fakeClaude('answer-good.jsonl', { usage: { ...CONTEXT, deferredBuiltinTools: [{ name: 'StructuredOutput', tokens: 300, isLoaded: false }] } })
    await setup(fake).run()
    expect(fake.prompts).toHaveLength(1)
  })
})

describe('an answer at its cap', () => {
  it('takes the oldest 30 entries and covers only up to the last of them, so the next check reads the rest', async () => {
    // 45 entries, newest first, past the cap the schema asks for.
    const entries = Array.from({ length: 45 }, (_, index) => entry(45 - index))
    const fake = fakeClaude([resultOf(entries)])
    const { core, deps } = setup(fake)
    await expect(sourceCheckRun(RECIPE, deps)({ kind: 'slack', since: Date.parse('2026-11-25T12:00:00Z'), now: NOW })).resolves.toEqual({ coveredUntil: Date.parse(String(entry(30).at)) })
    expect(core.items(null).map((item) => item.subject.id)).toEqual(Array.from({ length: 30 }, (_, index) => `slack:C01MADEUP/${index + 1}`))
  })

  it('covers its whole time when the answer is under the cap', async () => {
    const { run } = setup(fakeClaude([resultOf([entry(1), entry(2)])]))
    await expect(run()).resolves.toBeUndefined()
  })

  it('asks the call to report the oldest messages when more came than it may carry', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    await setup(fake).run()
    expect(fake.prompts[0]).toMatch(/at most 30 .*oldest/u)
  })
})

describe('the Project of an item', () => {
  it('is found by its name in any case', async () => {
    const { core, run } = setup(fakeClaude([resultOf([entry(1, { project: 'OTHER' })])]))
    await run()
    expect(core.items('p-other').map((item) => item.subject.id)).toEqual(['slack:C01MADEUP/1'])
  })
})

describe('a message read again', () => {
  it('glued into its item on the same day carries the newer message', async () => {
    // A Jira change: the id of a Slack message holds its time, so that one never changes.
    const read = (over: Record<string, unknown>, deps: Partial<SourceCheckDeps> = {}) => {
      const made = setup(fakeClaude([resultOf([entry(1, { source: 'jira', ...over })])]), deps)
      return { ...made, run: () => sourceCheckRun({ ...RECIPE, kind: 'jira' }, made.deps)({ kind: 'jira', since: SINCE, now: NOW }) }
    }
    const { core, run } = read({})
    await run()
    await read({ at: '2026-11-25T12:30:00Z', author: 'Dana Edited' }, { core }).run()
    expect(core.items(null)).toEqual([expect.objectContaining({ events: 2, lastAt: Date.parse('2026-11-25T12:30:00Z'), message: expect.objectContaining({ at: '2026-11-25T12:30:00Z', author: 'Dana Edited' }) })])
  })
})

describe('a call that reached the model and was lost', () => {
  it('notes the call when Claude Code ends without a result after the message', async () => {
    const fake = fakeClaude([])
    const { ledger, run } = setup(fake)
    await expect(run()).rejects.toThrow(/no answer/u)
    expect(fake.prompts).toHaveLength(1)
    expect(ledger.snapshot().calls).toEqual([expect.objectContaining({ kind: 'source-check', source: 'slack', costUsd: 0 })])
  })

  it('notes the call when Claude Code fails after the message', async () => {
    const fake = fakeClaude('answer-good.jsonl', { fail: true })
    const { ledger, run } = setup(fake)
    await expect(run()).rejects.toThrow(/no answer/u)
    expect(fake.closed).toBe(1)
    expect(ledger.snapshot().calls).toEqual([expect.objectContaining({ kind: 'source-check', source: 'slack', costUsd: 0 })])
  })

  it('keeps the items of a paid answer when the usage ledger cannot be written', async () => {
    const { core, journal, run } = setup(fakeClaude('answer-good.jsonl'), {
      ledger: {
        noteCall: () => {
          throw new Error('EACCES: the disk refused')
        },
      },
    })
    await run()
    expect(core.items('p-worfy')).toHaveLength(1)
    expect(journal.join('\n')).toMatch(/usage ledger/u)
  })

  it('writes only the count of the result’s errors to the journal, never their text', async () => {
    const errors = ['Output does not match the schema: "text": "Secret plan from Mallory Example"', 'Reached maximum number of turns (8)']
    const { journal, run } = setup(fakeClaude([resultOf([], { subtype: 'error_max_turns', is_error: true, structured_output: undefined, errors })]))
    await expect(run()).rejects.toThrow(/error_max_turns/u)
    expect(journal.join('\n')).toMatch(/2 errors/u)
    expect(journal.join('\n')).not.toContain('Mallory')
  })
})

// worfy-polish ticket 366: the real Claude Code answers the first mcpServerStatus() after about 0.08 s with an empty
// list; the connector is there after about 1.5 s. The clock is a fake one, with the timing of the app (askConnector's own).
describe('Claude Code that starts its servers late', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** Runs the check over `fake` with the app's timing, past the time a call waits for its connector. */
  const outcome = async (fake: Fake) => {
    const made = setup(fake, { ask: (spec, message) => askConnector(fake.start, spec, message) })
    const ran = made.run().then(
      () => null,
      (error: unknown) => error,
    )
    await vi.advanceTimersByTimeAsync(11_000)
    return { ...made, error: await ran }
  }
  const pending = SLACK_STATUS.map((each) => ({ ...each, status: 'pending', tools: undefined }))
  const NO_TOOLS = { ...CONTEXT, mcpTools: [] }
  const acme = (status: string) => ({ name: 'claude.ai Acme One', status })
  const lateStatus = (ms: number): unknown[] => (ms < 1000 ? [] : ms < 1500 ? pending : SLACK_STATUS)

  it('sends the message once when the list is empty first, then has the connector pending, then connected', async () => {
    const fake = fakeClaude('answer-good.jsonl', { status: lateStatus, usage: (ms: number) => (ms < 1500 ? NO_TOOLS : CONTEXT) })
    const { core, error } = await outcome(fake)
    expect(error).toBeNull()
    expect(fake.prompts).toHaveLength(1)
    expect(fake.closed).toBe(1)
    expect(core.items('p-worfy')).toHaveLength(1)
  })

  it('refuses before the model when the connector never comes, after waiting for it', async () => {
    const fake = fakeClaude('answer-good.jsonl', { status: () => [] })
    const { ledger, error } = await outcome(fake)
    expect(error).toMatchObject({ reason: 'the call was refused before the model: Claude Code did not start claude.ai Slack' })
    expect(fake.statusReads).toBeGreaterThan(10)
    expect(fake.prompts).toEqual([])
    expect(fake.closed).toBe(1)
    expect(ledger.snapshot().calls).toEqual([])
  })

  it('refuses before the model when the connector never leaves pending', async () => {
    const fake = fakeClaude('answer-good.jsonl', { status: () => pending })
    const { error } = await outcome(fake)
    expect(error).toMatchObject({ reason: 'the call was refused before the model: claude.ai Slack is pending' })
    expect(fake.prompts).toEqual([])
  })

  it.each([
    { title: 'all at once', usage: (ms: number) => (ms < 3000 ? NO_TOOLS : CONTEXT) },
    { title: 'one, then the rest', usage: (ms: number) => (ms < 2000 ? NO_TOOLS : ms < 3000 ? { ...CONTEXT, mcpTools: CONTEXT.mcpTools.slice(0, 1) } : CONTEXT) },
  ])('holds the message until the tools of the connector are in the context, which come after its status: $title', async ({ usage }) => {
    // The tools in the last context main read: the one it let the message go on.
    let toolsRead = 0
    const fake = fakeClaude('answer-good.jsonl', {
      status: lateStatus,
      usage: (ms: number) => {
        const answer = usage(ms)
        toolsRead = answer.mcpTools.length
        return answer
      },
    })
    const { error } = await outcome(fake)
    expect(error).toBeNull()
    expect(fake.prompts).toHaveLength(1)
    expect(toolsRead).toBe(3)
  })

  it('refuses before the model when no tool of the connector ever comes', async () => {
    const fake = fakeClaude('answer-good.jsonl', { status: lateStatus, usage: NO_TOOLS })
    const { error } = await outcome(fake)
    expect(error).toMatchObject({ reason: 'the call was refused before the model: the context lacks 3 of the 3 read tools of claude.ai Slack' })
    expect(fake.prompts).toEqual([])
  })

  it('refuses before the model when a part of the read tools never comes, so `since` does not pass messages nobody read', async () => {
    const fake = fakeClaude('answer-good.jsonl', { usage: { ...CONTEXT, mcpTools: CONTEXT.mcpTools.filter((tool) => tool.name.endsWith('slack_read_user_profile')) } })
    const { error } = await outcome(fake)
    expect(error).toMatchObject({ reason: 'the call was refused before the model: the context lacks 2 of the 3 read tools of claude.ai Slack' })
    expect(fake.prompts).toEqual([])
  })

  it.each([
    { title: 'another server is connected', status: [...SLACK_STATUS, acme('connected')], usage: CONTEXT, why: 'started another server (connected)' },
    { title: 'another server is connected and the connector is not there yet', status: [acme('connected')], usage: CONTEXT, why: 'started another server (connected)' },
    { title: 'the context holds a foreign tool and not yet the connector’s', status: SLACK_STATUS, usage: { ...CONTEXT, mcpTools: [{ name: 'mcp__claude_ai_Acme__x', tokens: 10 }] }, why: 'the context holds a tool' },
  ])('refuses at the first look, without waiting, when $title', async ({ status, usage, why }) => {
    const fake = fakeClaude('answer-good.jsonl', { status, usage })
    const { error } = await outcome(fake)
    expect(error).toMatchObject({ reason: expect.stringContaining(why) })
    expect(fake.statusReads).toBe(1)
    expect(fake.prompts).toEqual([])
  })

  it.each([
    { method: 'mcpServerStatus', stage: 'starting Claude Code' },
    { method: 'getContextUsage', stage: 'reading the context of the call' },
  ])('closes a Claude Code whose $method hangs, and a late answer sends no message', async ({ method, stage }) => {
    const fake = fakeClaude('answer-good.jsonl')
    const hanging: ConnectorQueryStarter = async (...input) =>
      Object.assign(await fake.start(...input), { [method]: () => new Promise((done) => setTimeout(() => done(method === 'getContextUsage' ? CONTEXT : SLACK_STATUS), 60_000)) })
    const { ledger, run } = setup(fake, { ask: (spec, message) => askConnector(hanging, spec, message) })
    const ends = expect(run()).rejects.toMatchObject({ reason: `${stage} failed (ETIMEDOUT)` })
    await vi.advanceTimersByTimeAsync(16_000)
    await ends
    expect(fake.closed).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fake.prompts).toEqual([])
    expect(ledger.snapshot().calls).toEqual([])
  })

  it('closes a Claude Code that starts after its time, and sends it no message', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    const late: ConnectorQueryStarter = (...input) => new Promise((done) => setTimeout(() => done(fake.start(...input)), 60_000))
    const ends = expect(setup(fake, { ask: (spec, message) => askConnector(late, spec, message) }).run()).rejects.toMatchObject({ reason: 'starting Claude Code failed (ETIMEDOUT)' })
    await vi.advanceTimersByTimeAsync(16_000)
    await ends
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fake.closed).toBe(1)
    expect(fake.prompts).toEqual([])
  })

  it.each(['connected', 'needs-auth', 'something-new'])('refuses before the model when another server (%s) comes while it waits, without naming it', async (status) => {
    // The connector's tools are late, so the other server is there before the message could go.
    const fake = fakeClaude('answer-good.jsonl', {
      status: (ms: number) => (ms < 2000 ? lateStatus(ms) : [...SLACK_STATUS, acme(status)]),
      usage: (ms: number) => (ms < 3000 ? NO_TOOLS : CONTEXT),
    })
    const { journal, error } = await outcome(fake)
    expect(error).toMatchObject({ reason: expect.stringMatching(/^the call was refused before the model: Claude Code started another server \(.*\) next to claude\.ai Slack$/u) })
    expect(fake.prompts).toEqual([])
    expect(journal.join('\n')).not.toContain('Acme')
  })

  it('refuses before the model when a tool that is not the connector’s comes into the context while it waits', async () => {
    const foreign = { name: 'mcp__claude_ai_Acme__x', serverName: 'claude_ai_Acme', tokens: 10 }
    const fake = fakeClaude('answer-good.jsonl', { usage: (ms: number) => (ms < 2000 ? NO_TOOLS : { ...CONTEXT, mcpTools: [...CONTEXT.mcpTools, foreign] }) })
    const { error } = await outcome(fake)
    expect(error).toMatchObject({ reason: 'the call was refused before the model: the context holds a tool, which is not a read tool of claude.ai Slack' })
    expect(fake.prompts).toEqual([])
  })

  it('waits for another server that is pending: goes on once that one is off, refuses when it connects', async () => {
    const then = (status: string) => fakeClaude('answer-good.jsonl', { status: (ms: number) => [...SLACK_STATUS, acme(ms < 2000 ? 'pending' : status)] })
    const off = then('disabled')
    expect((await outcome(off)).error).toBeNull()
    expect(off.prompts).toHaveLength(1)
    const on = then('connected')
    expect((await outcome(on)).error).toMatchObject({ reason: expect.stringContaining('started another server (connected)') })
    expect(on.prompts).toEqual([])
  })
})

// worfy-polish ticket 366: Settings show the stage and the kind of the error; its text goes to the console alone.
describe('an error on the way', () => {
  const TEXT = 'https://mcp.acme.example refused claude.ai Acme Metrics for dana@example.com'
  const errorWith = (fields: object = {}): Error => Object.assign(new Error(TEXT), fields)
  const thrower = (error: Error) => (): never => {
    throw error
  }

  /** One run under the scheduler: the reason as Settings read it, and what the console got. */
  const told = async (over: Partial<SourceCheckDeps>, fake: Fake = fakeClaude('answer-good.jsonl')) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { deps, journal } = setup(fake, over)
    const marks = memoryCheckMarks({ slack: { startedAt: NOW - 60_000 } })
    const checks = new CheckScheduler({
      now: () => NOW,
      settings: () => ({ assistantSchedule: { checks: { slack: { enabled: true, sleepOutsideWorkHours: false } } } }),
      marks,
      random: () => 0.5,
      setTimer: () => undefined,
      clearTimer: () => undefined,
    })
    checks.register('slack', sourceCheckRun(RECIPE, deps))
    checks.start()
    expect(checks.runNow('slack')).toBe(true)
    await vi.waitFor(() => expect(checks.running('slack')).toBe(false))
    checks.stop()
    const printed = warn.mock.calls.map((call) => String(call[0])).join('\n')
    warn.mockRestore()
    expect(`${JSON.stringify(marks.read())}${journal.join('\n')}`).not.toMatch(/acme|dana/iu)
    return { reason: checks.failureReason('slack'), printed }
  }

  /** The call over a Claude Code that does not start (`start`), or whose `method` rejects. */
  const broken = (method: 'start' | 'mcpServerStatus' | 'getContextUsage', error: Error): Partial<SourceCheckDeps> => ({
    ask: (spec, message) => {
      const { start } = fakeClaude('answer-good.jsonl')
      const failing: ConnectorQueryStarter = async (...input) => (method === 'start' ? Promise.reject(error) : Object.assign(await start(...input), { [method]: () => Promise.reject(error) }))
      return askConnector(failing, spec, message, { settleMs: 0, pollMs: 0 })
    },
  })

  it.each([
    { stage: 'listing the claude.ai connectors', kind: 'ENOENT', over: { listConnectors: () => Promise.reject(errorWith({ code: 'ENOENT' })) } },
    { stage: 'starting Claude Code', kind: 'executable_not_found', over: broken('start', errorWith({ errorClass: 'executable_not_found' })) },
    // The process ends right after the start: its first answer never comes.
    { stage: 'starting Claude Code', kind: 'exit code 1', over: broken('mcpServerStatus', errorWith({ errorClass: 'process_exited_nonzero', exitCode: 1 })) },
    { stage: 'reading the context of the call', kind: 'internal_error', over: broken('getContextUsage', errorWith({ errorCode: 'internal_error', errorClass: 'control_request_failed' })) },
    { stage: 'recording the items', kind: 'ENOSPC', over: { core: { ingest: thrower(errorWith({ code: 'ENOSPC' })), rewrite: () => undefined } } },
  ])('names the stage and the kind of the error, never its text: $stage, $kind', async ({ stage, kind, over }) => {
    const { reason, printed } = await told(over)
    expect(reason).toBe(`${stage} failed (${kind})`)
    expect(printed).toContain(TEXT)
  })

  it('refuses a connector without an address before Claude Code starts', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    const listed = connectorsOf(SERVERS).map((each) => ({ ...each, url: null }))
    expect((await told({ listConnectors: () => Promise.resolve(listed) }, fake)).reason).toBe('the call was refused before the model: Claude Code gave no address for claude.ai Slack')
    expect(fake.specs).toEqual([])
  })

  it('names the network and where to connect the source when Claude Code lists no connector for it', async () => {
    expect((await told({ listConnectors: () => Promise.resolve([]) })).reason).toBe('Claude Code listed no claude.ai connector for it: check the network, or connect it in claude.ai → Settings → Connectors')
  })

  it('keeps a paid answer when Claude Code fails to close', async () => {
    const fake = fakeClaude('answer-good.jsonl')
    const start: ConnectorQueryStarter = async (...input) => Object.assign(await fake.start(...input), { close: thrower(errorWith()) })
    const { core, run } = setup(fake, { ask: (spec, message) => askConnector(start, spec, message, { settleMs: 0, pollMs: 0 }) })
    await run()
    expect(core.items('p-worfy')).toHaveLength(1)
  })
})
