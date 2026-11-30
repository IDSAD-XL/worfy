// The cache hooks of a Claude Code Session (src/main/vendors/claude/options.ts, cacheHooks; Epic worfy-limits-ledger,
// ticket 11): SessionStart of a resume and PostModelSwitch tell the Session what Claude Code knows of its prompt cache.
// They stand next to the PreToolUse hook of toolUseHooks, never in its place, and answer `{}`: the Session goes on as
// without them. PreModelSwitch is not set: its `ask` refuses the switch in a Session without a person.
import { describe, expect, it, vi } from 'vitest'
import type { QueryFactory, QueryHandle } from '../../src/main/agent/session'
import { sessionOptions, type RuntimeInfo, type SessionOptionsInput } from '../../src/main/vendors/claude/options'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { SessionStart } from '../../src/main/vendors/session'
import type { AgentEvent, SessionCacheFacts } from '../../src/shared/agent/events'

const runtime: RuntimeInfo = { packaged: false, resourcesPath: '/nowhere', platform: 'darwin', arch: 'arm64' }
const input = (more: Partial<SessionOptionsInput>): SessionOptionsInput => ({ cwd: '/repo', env: { PATH: '/usr/bin' }, runtime, ...more })

type Hook = (input: unknown, id: string | undefined, extra: { signal: AbortSignal }) => Promise<unknown>
const signal = new AbortController().signal
const hookOf = (options: ReturnType<typeof sessionOptions>, event: 'SessionStart' | 'PostModelSwitch'): Hook => {
  const hook = options.hooks?.[event]?.[0]?.hooks[0] as Hook | undefined
  expect(hook).toBeDefined()
  return hook as Hook
}

const base = { session_id: 's', transcript_path: '', cwd: '/repo' }
const RESUME = {
  ...base,
  hook_event_name: 'SessionStart',
  source: 'resume',
  model: 'claude-opus-5-5',
  seconds_since_last_response: 1200,
  context_tokens: 210_000,
  prompt_cache_likely_expired: true,
  estimated_cache_write_usd: 1.3,
}
const SWITCHED = {
  ...base,
  hook_event_name: 'PostModelSwitch',
  from_model: 'claude-opus-5-5',
  to_model: 'claude-sonnet-5-5',
  requested_model: 'sonnet',
  source: 'sdk',
  context_tokens: 180_000,
  prompt_cache_warm: true,
  cache_ttl: '1h',
  estimated_cache_write_usd: 0.7,
  pricing: 'catalog',
}

describe('the cache hooks of a Session (worfy-limits-ledger ticket 11)', () => {
  it('stand next to the PreToolUse hook; a Session without an observer has neither', () => {
    const options = sessionOptions(input({ toolUse: () => undefined, cache: () => undefined }))
    expect(Object.keys(options.hooks ?? {}).sort()).toEqual(['PostModelSwitch', 'PreToolUse', 'SessionStart'])
    expect(options.hooks).not.toHaveProperty('PreModelSwitch')
    expect(Object.keys(sessionOptions(input({ cache: () => undefined })).hooks ?? {}).sort()).toEqual(['PostModelSwitch', 'SessionStart'])
    expect(sessionOptions(input({}))).not.toHaveProperty('hooks')
  })

  it('a resume tells the time since the last response, the context and that the cache is likely gone, and answers {}', async () => {
    const told: SessionCacheFacts[] = []
    const options = sessionOptions(input({ cache: (facts) => told.push(facts) }))
    expect(await hookOf(options, 'SessionStart')(RESUME, undefined, { signal })).toEqual({})
    expect(told).toEqual([{ source: 'resume', contextTokens: 210_000, warm: false, sinceLastResponseMs: 1_200_000, lifetime: null, model: 'claude-opus-5-5' }])
  })

  it('a model switch tells the context, whether the cache was warm, its lifetime and the new model, and answers {}; no dollars go on', async () => {
    const told: SessionCacheFacts[] = []
    const options = sessionOptions(input({ cache: (facts) => told.push(facts) }))
    expect(await hookOf(options, 'PostModelSwitch')(SWITCHED, undefined, { signal })).toEqual({})
    expect(told).toEqual([{ source: 'model-switch', contextTokens: 180_000, warm: true, sinceLastResponseMs: null, lifetime: '1h', model: 'claude-sonnet-5-5' }])
    expect(JSON.stringify(told)).not.toContain('0.7')
  })

  it('a new Session, a compaction and an input without numbers tell nothing; an observer that throws still gets {} answered', async () => {
    const told: SessionCacheFacts[] = []
    const start = hookOf(sessionOptions(input({ cache: (facts) => told.push(facts) })), 'SessionStart')
    expect(await start({ ...base, hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-5-5' }, undefined, { signal })).toEqual({})
    expect(await start({ ...RESUME, source: 'compact' }, undefined, { signal })).toEqual({})
    expect(await start({ ...RESUME, context_tokens: undefined }, undefined, { signal })).toEqual({})
    const switchHook = hookOf(sessionOptions(input({ cache: (facts) => told.push(facts) })), 'PostModelSwitch')
    expect(await switchHook({ ...SWITCHED, context_tokens: 'many' }, undefined, { signal })).toEqual({})
    expect(told).toEqual([])

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const throwing = sessionOptions(
      input({
        cache: () => {
          throw new Error('boom')
        },
      }),
    )
    expect(await hookOf(throwing, 'PostModelSwitch')(SWITCHED, undefined, { signal })).toEqual({})
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

/** A query that ends at once; every control call answers at once. */
function ended(): QueryHandle {
  const own = {
    // eslint-disable-next-line require-yield -- a query that sends nothing
    async *[Symbol.asyncIterator]() {
      return
    },
    close: () => undefined,
  }
  return new Proxy(own, {
    // Not a thenable: the factory resolves to it.
    get: (target, key) => (key in target ? target[key as keyof typeof target] : key === 'then' ? undefined : () => Promise.resolve(key === 'mcpServerStatus' ? [] : {})),
  }) as unknown as QueryHandle
}

const START: SessionStart = {
  cwd: '/repo',
  settings: { model: null, effort: null, permissionMode: 'default' },
  unattended: false,
  orchestrator: false,
  permissions: { ask: () => Promise.reject(new Error('nothing is asked')) } as unknown as SessionStart['permissions'],
  refused: () => undefined,
  stderr: () => undefined,
  spawned: () => undefined,
}

describe('the Claude driver hands what the cache hooks tell on as a `cache` event', () => {
  it('every Session`s query gets the observer, and what it is told comes out among the Session`s events', async () => {
    let request: Parameters<QueryFactory>[0] | undefined
    const factory: QueryFactory = (given) => {
      request = given
      return Promise.resolve(ended())
    }
    const handle = await claudeSessions(factory, { model: () => null, effort: () => null }).resume('s-1', START)
    expect(request?.cache).toBeTypeOf('function')
    request?.cache?.({ source: 'resume', contextTokens: 210_000, warm: false, sinceLastResponseMs: 1_200_000, lifetime: null, model: 'claude-opus-5-5' })
    const events: AgentEvent[] = []
    try {
      for await (const event of handle.events) events.push(event)
    } catch {
      // The query ended: "Claude Code exited".
    }
    expect(events.filter((event) => event.type === 'cache')).toEqual([
      { type: 'cache', source: 'resume', contextTokens: 210_000, warm: false, sinceLastResponseMs: 1_200_000, lifetime: null, model: 'claude-opus-5-5' },
    ])
  })
})
