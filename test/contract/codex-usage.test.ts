// The token counts of Codex (worfy-limits-ledger ticket 06) on the fake app-server (WORFY_CODEX=fake, which
// test/setup-contract.ts sets):
// - live: every `thread/tokenUsage/updated` of a turn that started in the Session is one model response, a
//   UsageRecord of Vendor `codex` with its cache counters (src/main/vendors/codex/items.ts); the usage Codex
//   replays for an older turn right after `thread/resume` (test/fixtures/codex-messages/resume.jsonl:10) is no
//   new response and gives none, and neither does a usage without counts (a compaction,
//   codex-messages/compact.jsonl:5); a Subagent's thread gives the record of that Subagent, with the model its
//   `subAgentActivity` item names (codex-messages/subagent.jsonl:48);
// - history: `usage(id)` of the Codex history part asks `account/usage/read` with the thread and sums its
//   groups per model and for the thread (src/main/vendors/codex/history.ts); a count Codex gives as null is
//   unknown (null), never zero, and the credit estimates go nowhere.
//
// The fake runs under scriptNode() through the spawn stand-in of codexAskStarter, as
// test/contract/codex-history.test.ts starts it. Every process a test started is killed after it.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hasExited } from '../../src/main/agent/session/process'
import { codexAskStarter, type StartCodex } from '../../src/main/vendors/codex/account'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexHistoryPart } from '../../src/main/vendors/codex/history'
import { CodexItems, type CodexUsageRecord } from '../../src/main/vendors/codex/items'
import type { ServerNotification } from '../../src/main/vendors/codex/protocol/ts/ServerNotification'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }

/** How long the fake may take to end the turn of its script. */
const TURN_MS = ms(10_000)

const roots: string[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const root of roots.splice(0)) removeTestTree(root)
})

function tempRoot(): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-usage-'))
  roots.push(root)
  return root
}

/** A StartCodex of the fake playing `script`, with the folders and the log of its run. */
function fake(script: string) {
  const cwd = tempRoot()
  const codexHome = tempRoot()
  const log = join(cwd, 'codex.log')
  const started: ChildProcess[] = []
  const spawnProcess = (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
    const child = spawn(scriptNode(), [...args], spawnOptions)
    children.push(child)
    started.push(child)
    return child
  }
  const start: StartCodex = codexAskStarter({
    runtime: RUNTIME,
    appPath: REPO,
    cwd,
    clientVersion: '9.9.9',
    env: { ...process.env, CODEX_HOME: codexHome, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log },
    spawnProcess,
    log: () => undefined,
  })
  const sent = (): Record<string, unknown>[] => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  return { start, sent, started, codexHome }
}

const exited = (child: ChildProcess): Promise<void> => (hasExited(child) ? Promise.resolve() : new Promise((resolve) => child.once('exit', () => resolve())))

describe('the live counts of a Codex turn (thread/tokenUsage/updated)', () => {
  it('gives one record per model response of a started turn, with its cache counters; the replay after a resume and a usage without counts give none', async () => {
    const at = fake('usage-turn')
    const records: CodexUsageRecord[] = []
    const items = new CodexItems({ threadId: () => 'thr_fake_1', cwd: () => '/fake/project', version: () => '0.166.0', model: () => 'gpt-5.5-codex', preset: () => 'default', onUsage: (record) => records.push(record) })
    const contexts: unknown[] = []
    let turnEnded = (): void => undefined
    const ended = new Promise<void>((resolve) => (turnEnded = resolve))
    // The routing of the Codex Session (session.ts): the thread's own notifications to take(), another thread's to follow().
    const ask = await at.start((event) => {
      if (event.type !== 'notification') return
      const notification: ServerNotification = event.notification
      const thread = (notification.params as { threadId?: unknown }).threadId
      if (typeof thread === 'string' && thread !== 'thr_fake_1') items.follow(notification)
      else for (const out of items.take(notification)) if (out.type === 'context') contexts.push(out.usage)
      if (notification.method === 'turn/completed') turnEnded()
    })
    const before = Date.now()
    try {
      await ask.request('thread/resume', { threadId: 'thr_fake_1' })
      await ask.request('turn/start', { threadId: 'thr_fake_1', input: [{ type: 'text', text: 'Say hello', text_elements: [] }] })
      await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error('the fake ended no turn in time')), TURN_MS))])
    } finally {
      await ask.close()
    }
    const after = Date.now()

    const base = { session: 'thr_fake_1', vendor: 'codex', fast: false, write1h: 0, compacted: false, limitsRefused: false, ts: expect.any(Number) }
    expect(records).toEqual([
      // inputTokens holds the whole prompt (totalTokens = inputTokens + outputTokens in the recordings): the uncached part is what the cache did not give.
      { ...base, subagent: null, id: 'thr_fake_1:41360', model: 'gpt-5.5-codex', input: 9_500, output: 120, cacheRead: 30_000, write5m: 500 },
      // The Subagent's model is the one its subAgentActivity item named.
      { ...base, subagent: 'thr_sub_1', id: 'thr_sub_1:5030', model: 'gpt-5.4-mini', input: 904, output: 30, cacheRead: 4_096, write5m: 0 },
      { ...base, subagent: null, id: 'thr_fake_1:82440', model: 'gpt-5.5-codex', input: 1_000, output: 80, cacheRead: 40_000, write5m: 0 },
    ])
    for (const record of records) {
      expect(record.ts).toBeGreaterThanOrEqual(before)
      expect(record.ts).toBeLessThanOrEqual(after)
    }
    // The `context` event stays as it was: one per notification of the thread, the replay and the one without counts included.
    expect(contexts).toHaveLength(4)
    expect(contexts[2]).toMatchObject({ totalTokens: 41_080, windowTokens: 272_000 })
  })
})

describe('the token counts of a past Codex Session (account/usage/read)', () => {
  it('asks for the thread and sums its groups per model and for the thread; a null count is unknown, the credits go nowhere', async () => {
    const at = fake('usage-read')
    const history = codexHistoryPart({ start: at.start, codexHomes: async () => [at.codexHome] })
    expect(history.usage).toBeTypeOf('function')
    const result = await history.usage?.('thr_worfy_1')
    expect(at.sent().filter((message) => message.method === 'account/usage/read').map((message) => message.params)).toEqual([{ threadId: 'thr_worfy_1' }])
    expect(result).toEqual({
      total: { input: null, output: 862, cacheRead: null },
      models: [
        { model: 'gpt-5.5-codex', input: 3_000, output: 800, cacheRead: 38_000 },
        { model: 'gpt-5.4-mini', input: null, output: 50, cacheRead: null },
        // A negative count is broken, so unknown.
        { model: 'gpt-5.3-nano', input: null, output: 7, cacheRead: null },
        { model: null, input: 10, output: 5, cacheRead: 0 },
      ],
    })
    expect(JSON.stringify(result)).not.toMatch(/987654|800000|87654|[Cc]redit/)
    await exited(at.started[0] as ChildProcess)
  })

  it('a thread Codex gives no usage for has none (null), not zero', async () => {
    const at = fake('usage-read-no-thread')
    const history = codexHistoryPart({ start: at.start, codexHomes: async () => [at.codexHome] })
    await expect(history.usage?.('thr_worfy_1')).resolves.toBeNull()
    await exited(at.started[0] as ChildProcess)
  })

  it('a Codex with no home folder has no thread, and nothing is started', async () => {
    const at = fake('usage-read')
    const history = codexHistoryPart({ start: at.start, codexHomes: async () => [join(at.codexHome, 'missing')] })
    await expect(history.usage?.('thr_worfy_1')).rejects.toThrow(/no home folder/)
    expect(at.started).toEqual([])
  })

  it('writes nothing into the Codex home', async () => {
    const at = fake('usage-read')
    const history = codexHistoryPart({ start: at.start, codexHomes: async () => [at.codexHome] })
    await history.usage?.('thr_worfy_1')
    expect(readdirSync(at.codexHome)).toEqual([])
  })
})
