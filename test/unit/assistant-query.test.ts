// The Claude Code of the Assistant as the app starts it (claudeAssistantQuery of
// src/main/vendors/claude/assistant-session.ts; worfy-polish ticket 371): what of its spec reaches the Agent SDK. The
// options themselves are test/unit/assistant-session-options.test.ts. The SDK, the login shell and the server are
// stand-ins: no Claude Code starts.
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'

const sdk = vi.hoisted(() => ({ calls: [] as { prompt: unknown; options: Record<string, unknown> }[] }))
const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-query-'))
vi.stubEnv('WORFY_DATA_DIR', temp)

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined } }))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query: (params: (typeof sdk.calls)[number]) => (sdk.calls.push(params), { close: () => undefined }) }))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'made-up' }, from: 'login-shell', error: null }) }))
vi.mock('../../src/main/mcp/app-server', () => ({ worfyAppForSession: ({ sessionId }: { sessionId: string }) => Promise.resolve({ server: { type: 'sdk', name: 'worfy-app', instance: {} }, instructions: `for ${sessionId}` }) }))
vi.mock('../../src/main/harness/locate', async (original) => ({ ...(await original<object>()), currentHarness: () => ({ kind: 'none' }) }))

const { claudeAssistantQuery } = await import('../../src/main/vendors/claude/assistant-session')
const { removeTestTree } = await import('../remove')

beforeEach(() => void (sdk.calls.length = 0))
afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

const ID = 'b6f0c3c4-5f00-4d4e-9b70-000000000001'

it.each([
  ['a wake', undefined, { sessionId: ID, persistSession: false }],
  ['the first message of the Chat', 'new', { sessionId: ID, persistSession: true }],
  ['a later message of the Chat', 'resume', { resume: ID, persistSession: true }],
] as const)('%s: its prompt, and the Session it starts or goes on with', async (_name, chat, session) => {
  await claudeAssistantQuery({ sessionId: ID, wakeId: 'wake-1', ...(chat === undefined ? {} : { chat }) }, 'the prompt')
  expect(sdk.calls).toHaveLength(1)
  const { prompt, options } = sdk.calls[0]!
  expect(prompt).toBe('the prompt')
  expect({ sessionId: options.sessionId, resume: options.resume, persistSession: options.persistSession }).toEqual({ sessionId: undefined, resume: undefined, ...session })
  expect(options.systemPrompt).toMatchObject({ append: `for ${ID}` })
  expect(options.env).toMatchObject({ PATH: '/usr/bin', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' })
  expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
  // Made at the call: Claude Code does not start in a folder that is not there.
  expect(options.cwd).toBe(join(temp, 'assistant', 'session'))
  expect(existsSync(String(options.cwd))).toBe(true)
})
