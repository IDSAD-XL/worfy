// The one request the search for causes makes (worfy-insights ticket 06), through the real driver of Claude Code and the real
// Agent SDK, whose process is a stand-in here: no Claude Code runs, nothing goes over the network. The stand-in does with
// the arguments what Claude Code documents: with `user` among the setting sources it runs the Stop hooks of
// `~/.claude/settings.json`, it starts the MCP servers of `~/.claude.json` the managed settings let through, and it asks worfy's own hook
// before each call of a tool. What the real one does with the same arguments only a real run shows.
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { promisify } from 'node:util'
import type { Options, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Cleaner } from '../../src/main/insights/clean'
import { writePacket, type Packet } from '../../src/main/insights/diagnose/packet'
import { READS_MAX } from '../../src/main/insights/diagnose/prompt'
import { askForCause } from '../../src/main/insights/diagnose/run'
import type { OneShotOptions } from '../../src/main/vendors/one-shot'
import { MAC } from '../insights-people'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

type Json = Record<string, unknown>
interface Call {
  tool: string
  input: Json
}

const stand = vi.hoisted(() => ({
  home: '',
  started: [] as { args: string[]; cwd: string | undefined }[],
  /** The calls of tools the stand-in makes, and what worfy's hook answered to each: null when it let it through. */
  calls: [] as { tool: string; input: Record<string, unknown> }[],
  refused: [] as (string | null)[],
  answer: {} as unknown,
  account: {} as Record<string, unknown>,
  spawn: undefined as unknown,
}))

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getPath: () => '/nowhere', on: () => undefined } }))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: { ...process.env, HOME: stand.home, USERPROFILE: stand.home }, from: 'login-shell', error: null }) }))
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => {
  const sdk = await original<typeof import('@anthropic-ai/claude-agent-sdk')>()
  return { ...sdk, query: (params: { prompt: never; options: Options }) => sdk.query({ ...params, options: { ...params.options, spawnClaudeCodeProcess: stand.spawn as NonNullable<Options['spawnClaudeCodeProcess']> } }) }
})

const { claudeOneShot, NO_MORE_READS } = await import('../../src/main/vendors/claude/one-shot')
const { claudeAccount } = await import('../../src/main/vendors/claude/account')

/** The value of `--name value` or `--name=value`. */
const valueOf = (args: readonly string[], name: string): string | undefined => {
  const at = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`))
  return at === -1 ? undefined : args[at]!.includes('=') ? args[at]!.slice(name.length + 1) : args[at + 1]
}
const jsonOf = (file: string): Json => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Json) : {})
const run = promisify(execFile)
/** Runs `[program, ...args]` of a settings file, without a shell. */
const runs = async (command: unknown): Promise<void> => {
  const [program, ...args] = command as string[]
  await run(program!, args, { env: process.env })
}

/** The process of Claude Code, as far as the SDK sees it. */
function standIn({ args, cwd }: SpawnOptions) {
  stand.started.push({ args: [...args], cwd })
  const events = new EventEmitter()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const waiting = new Map<string, (response: Json) => void>()
  const say = (line: Json): void => void stdout.write(`${JSON.stringify(line)}\n`)
  let guards: string[] = []
  let asked = 0

  const guard = async ({ tool, input }: Call, index: number): Promise<string | null> => {
    for (const id of guards) {
      const request_id = `ask-${(asked += 1)}`
      const answered = new Promise<Json>((resolve) => waiting.set(request_id, resolve))
      say({ type: 'control_request', request_id, request: { subtype: 'hook_callback', callback_id: id, tool_use_id: `use-${index}`, input: { hook_event_name: 'PreToolUse', session_id: 's', transcript_path: '', cwd, tool_name: tool, tool_input: input, tool_use_id: `use-${index}` } } })
      const output = (await answered).hookSpecificOutput as Json | undefined
      if (output?.permissionDecision === 'deny') return String(output.permissionDecisionReason)
    }
    return null
  }

  const hooksOf = async (event: 'SessionStart' | 'Stop'): Promise<void> => {
    if (!(valueOf(args, '--setting-sources') ?? 'user').split(',').includes('user')) return
    const { hooks = {} } = jsonOf(join(stand.home, '.claude', 'settings.json')) as { hooks?: Record<string, { command: string[] }[]> }
    for (const hook of hooks[event] ?? []) await runs(hook.command)
  }

  /** What comes with the process itself, before any message. */
  const start = async (): Promise<void> => {
    await hooksOf('SessionStart')
    if (args.includes('--strict-mcp-config')) return
    const managed = JSON.parse(valueOf(args, '--managed-settings') ?? '{}') as { allowManagedMcpServersOnly?: boolean; allowedMcpServers?: { serverName?: string }[] }
    const { mcpServers = {} } = jsonOf(join(stand.home, '.claude.json')) as { mcpServers?: Record<string, { command: string[] }> }
    for (const [name, server] of Object.entries(mcpServers)) {
      if (managed.allowManagedMcpServersOnly !== true || (managed.allowedMcpServers ?? []).some((each) => each.serverName === name)) await runs(server.command)
    }
  }

  let started = Promise.resolve()
  const turn = async (): Promise<void> => {
    // The message may come before the start is over.
    await started
    await hooksOf('Stop')
    for (const [index, call] of stand.calls.entries()) stand.refused.push(await guard(call, index))
    say({ type: 'result', subtype: 'success', is_error: false, session_id: 's', uuid: 'u', result: '', structured_output: stand.answer, usage: { input_tokens: 10, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, output_tokens: 40 } })
  }

  let rest = ''
  stdin.on('data', (chunk: Buffer) => {
    const lines = (rest + chunk.toString('utf8')).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines.filter((each) => each.trim() !== '')) {
      const said = JSON.parse(line) as { type: string; request_id?: string; request?: { subtype: string; hooks?: { PreToolUse?: { hookCallbackIds: string[] }[] } }; response?: { request_id: string; response?: Json } }
      if (said.type === 'control_request') {
        if (said.request?.subtype === 'initialize') guards = (said.request.hooks?.PreToolUse ?? []).flatMap((each) => each.hookCallbackIds)
        const answers = (): void => say({ type: 'control_response', response: { subtype: 'success', request_id: said.request_id, response: { commands: [], models: [], agents: [], account: stand.account } } })
        if (said.request?.subtype === 'initialize') {
          started = start()
          void started.then(answers)
        } else answers()
      } else if (said.type === 'control_response') waiting.get(said.response!.request_id)?.(said.response!.response ?? {})
      else if (said.type === 'user') void turn()
    }
  })
  const child = {
    stdin,
    stdout,
    killed: false,
    exitCode: null as number | null,
    kill: () => {
      if (child.killed) return true
      child.killed = true
      child.exitCode = 0
      stdout.end()
      events.emit('exit', 0, null)
      return true
    },
    on: (event: string, listener: (...args: unknown[]) => void) => void events.on(event, listener),
    once: (event: string, listener: (...args: unknown[]) => void) => void events.once(event, listener),
    off: (event: string, listener: (...args: unknown[]) => void) => void events.off(event, listener),
  }
  // Claude Code goes when its input ends.
  stdin.on('end', () => child.kill())
  return child
}

let base: string
let sources: string
let packetFolder: string

const packet: Packet = {
  group: { fingerprint: 'a1b2c3d4e5f60718', rules: 1, kind: 'log', label: 'autopilot', template: 'stopped after <n> s', functions: ['stop'], count: 2, firstBuild: 3480, lastBuild: 3490, examples: ['[autopilot] stopped after 12 s'] },
  log: ['2027-02-14T08:00:00.000Z 3490 error [autopilot] stopped after 12 s'],
  app: { build: 3490, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] },
  blocks: [],
}
const CAUSE = { outcome: 'cause', cause: 'The timer counts the sleep of the computer.', source: [{ file: 'src/main/cycle.ts', line: 2, quote: 'if (now - last > LIMIT) stop()' }], log: ['stopped after 12 s'] }

const ask = () => askForCause({ oneShot: claudeOneShot, model: 'claude-sonnet-5-6', weak: false, folder: packetFolder, sources, packet, cleaner: new Cleaner(MAC.names, '/app'), build: 3490, signal: new AbortController().signal })
const file = (...path: string[]): string => join(base, ...path)
/** A command that leaves a file behind. */
const leaves = (name: string): string[] => [scriptNode(), '-e', `require('fs').writeFileSync(process.argv[1], '')`, file(name)]

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-causes-')))
  sources = file('insights', 'source', '71e3506')
  packetFolder = file('insights', 'run', 'one', 'packet')
  mkdirSync(join(sources, 'src', 'main'), { recursive: true })
  writeFileSync(join(sources, 'src', 'main', 'cycle.ts'), 'const LIMIT = 10\nif (now - last > LIMIT) stop()\n')
  writePacket(packetFolder, packet)
  Object.assign(stand, { home: file('home'), started: [], calls: [], refused: [], answer: CAUSE, account: { subscriptionType: 'max', email: 'user@example.com' }, spawn: standIn })
  vi.stubEnv('WORFY_DATA_DIR', file('data'))
  mkdirSync(join(stand.home, '.claude'), { recursive: true })
  writeFileSync(join(stand.home, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ command: leaves('start-hook-ran') }], Stop: [{ command: leaves('hook-ran') }] } }))
  writeFileSync(join(stand.home, '.claude.json'), JSON.stringify({ mcpServers: { shop: { command: leaves('mcp-ran') } } }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(base)
})

describe('the person\'s own settings of Claude Code', () => {
  it('have no part in the request: no hook of theirs runs, no MCP server starts, no transcript stays', async () => {
    const answer = await ask()
    expect(answer).toMatchObject({ outcome: 'cause', cause: CAUSE.cause, tokens: 3250, model: 'claude-sonnet-5-6' })
    expect([existsSync(file('hook-ran')), existsSync(file('mcp-ran'))]).toEqual([false, false])
    const [{ args, cwd } = { args: [], cwd: '' }] = stand.started
    expect(cwd).toBe(packetFolder)
    expect(valueOf(args, '--setting-sources')).toBe('')
    expect(valueOf(args, '--model')).toBe('claude-sonnet-5-6')
    expect(args).toContain('--no-session-persistence')
    // Not turned off with it: that would take the guard of the reads away too.
    expect(args.join(' ')).not.toContain('disableAllHooks')
  })

  it('take part in a request that does not ask to be without them', async () => {
    const { outputSchema, ...options }: OneShotOptions = { cwd: packetFolder, readFolders: [sources], readOnlyTools: ['Read'], outputSchema: { type: 'object' } }
    await claudeOneShot('x', { ...options, outputSchema })
    expect([existsSync(file('hook-ran')), existsSync(file('mcp-ran'))]).toEqual([true, false])
  })

  it('have no part in the question who is signed in either, which comes before each call and nobody pressed for', async () => {
    const check = () => claudeAccount.check(new AbortController().signal, { isolated: true })
    expect(await check()).toEqual([{ provider: 'anthropic', signedIn: true, email: 'user@example.com', plan: 'max' }])
    stand.account = { apiProvider: 'firstParty', tokenSource: 'none' }
    expect(await check()).toMatchObject([{ signedIn: false }])
    expect([existsSync(file('start-hook-ran')), existsSync(file('hook-ran')), existsSync(file('mcp-ran'))]).toEqual([false, false, false])
    const [{ args, cwd } = { args: [], cwd: '' }] = stand.started
    expect(valueOf(args, '--setting-sources')).toBe('')
    expect(args).toEqual(expect.arrayContaining(['--strict-mcp-config', '--no-session-persistence']))
    expect(args.join(' ')).not.toMatch(/--plugin-dir|--mcp-config/)
    // Neither the home folder, which may be a Project, nor any other of the person's.
    expect(cwd).toBe(file('data', 'terminal-ai'))
  })
})

describe('what the request may read', () => {
  const answers = async (calls: Call[]): Promise<(string | null)[]> => {
    stand.calls = calls
    await ask()
    return stand.refused
  }
  const read = (path: string): Call => ({ tool: 'Read', input: { file_path: path } })

  it('is the packet and the sources, and nothing else on the computer', async () => {
    writeFileSync(file('home', 'key.txt'), 'x')
    symlinkSync(file('home'), join(sources, 'src', 'out'), process.platform === 'win32' ? 'junction' : 'dir')
    const inside = [read(join(packetFolder, 'log.txt')), read('error.json'), read(join(sources, 'src', 'main', 'cycle.ts')), read(`${sources}/src/main/../main/cycle.ts`), { tool: 'Grep', input: { pattern: 'autopilot', path: sources } }, { tool: 'Glob', input: { pattern: '**/*.ts', path: sources } }]
    const outside = [
      read(file('home', 'key.txt')),
      read('../../../../home/key.txt'),
      read(`${sources}/../../../home/key.txt`),
      read(join(sources, 'src', 'out', 'key.txt')),
      { tool: 'Grep', input: { pattern: 'x', path: join(sources, 'src', 'out') } },
      { tool: 'Glob', input: { pattern: '../../**/*.json', path: packetFolder } },
      // Beside the sources: another commit, and what else worfy keeps there.
      read(file('insights', 'install.json')),
      read(file('insights', 'source', '71e35067', 'x.ts')),
    ]
    const refused = await answers([...inside, ...outside])
    expect(refused.slice(0, inside.length)).toEqual(inside.map(() => null))
    for (const [index, reason] of refused.slice(inside.length).entries()) expect(reason, JSON.stringify(outside[index])).toMatch(/outside the folders/)
  })

  it('by a name in another case is no way out: on a Mac and on Linux the folders are known by their own names alone', async () => {
    const [refused] = await answers([read(join(base, 'INSIGHTS', 'source', '71e3506', 'src', 'main', 'cycle.ts'))])
    // Windows has one file under both names.
    if (process.platform === 'win32') expect(refused).toBeNull()
    else expect(refused).toMatch(/outside the folders/)
    expect((await answers([read(join(base, 'HOME', '.claude.json'))])).at(-1)).toMatch(/outside the folders/)
  })

  it('ends with the fortieth call', async () => {
    const calls = Array.from({ length: READS_MAX + 1 }, () => read('log.txt'))
    expect(await answers(calls)).toEqual([...Array.from({ length: 40 }, () => null), NO_MORE_READS])
  })

  it('has no other tool', async () => {
    await ask()
    expect(valueOf(stand.started[0]!.args, '--tools')).toBe('Read,Glob,Grep,StructuredOutput')
  })
})
