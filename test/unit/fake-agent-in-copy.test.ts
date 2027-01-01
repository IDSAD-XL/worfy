// The stand-in agent of a Check copy (worfy-guided-acceptance ticket 06): under WORFY_CHECK_COPY it writes and reads nothing
// outside the folder of the copy, whatever its script says. The rules of a recipe refuse such a script before
// (test/contract/recipe-data.test.ts); this is the second lock, in the process that would do it. Without the mark the scripts of
// the tests keep what they can do.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, FakeReleases } from '../../src/main/agent/fake-query'
import type { PermissionAnswer } from '../../src/main/agent/permissions'
import { removeTestTree } from '../remove'

let scratch: string
/** The folder of the copy: its data, its Project and its scripts lie in it. */
let copy: string
let outside: string

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-copy-agent-')))
  copy = join(scratch, 'copy')
  outside = join(scratch, 'notes.md')
  for (const each of ['data', 'agent', 'project', 'claude']) mkdirSync(join(copy, each), { recursive: true })
  writeFileSync(outside, 'mine\n')
  vi.stubEnv('WORFY_DATA_DIR', join(copy, 'data'))
  vi.stubEnv('WORFY_CHECK_COPY', '1')
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** Plays a script to its end, in the mode an Orchestrator starts in: nothing is asked. */
async function play(lines: object[], over: { cwd?: string; permissionMode?: 'default' | 'bypassPermissions'; answer?: PermissionAnswer } = {}): Promise<void> {
  writeFileSync(join(copy, 'agent', 'own.jsonl'), [...lines, { fake: 'exit' }].map((line) => JSON.stringify(line)).join('\n'))
  const start = fakeQueryFactory({ scriptsDir: join(copy, 'agent'), script: 'own', settingsHome: join(copy, 'claude'), releases: new FakeReleases() })
  const query = await start({
    prompt: (async function* () {})(),
    cwd: over.cwd ?? join(copy, 'project'),
    resume: undefined,
    stderr: () => undefined,
    settings: { model: null, effort: null, permissionMode: over.permissionMode ?? 'bypassPermissions' },
    canUseTool: () => Promise.resolve(over.answer ?? { behavior: 'deny', message: 'nobody is asked' }),
  })
  const messages = query[Symbol.asyncIterator]()
  while (!(await messages.next()).done);
}
const write = (file: string): object => ({ fake: 'permission', writes: true, toolName: 'Write', input: { file_path: file, content: 'gone' } })

describe('the stand-in agent of a Check copy', () => {
  it('writes no file outside the folder of the copy', async () => {
    await expect(play([write(outside)])).rejects.toThrow('outside its folder')
    await expect(play([write(join(copy, '..', 'notes.md'))])).rejects.toThrow('outside its folder')
    expect(readFileSync(outside, 'utf8')).toBe('mine\n')
  })

  it('reads no recorded answer outside it', async () => {
    writeFileSync(join(scratch, 'servers.json'), '[]')
    for (const line of [{ fake: 'mcp', fixture: '../../servers.json' }, { fake: 'mcp_added', fixture: join(scratch, 'servers.json') }]) await expect(play([line])).rejects.toThrow('outside its folder')
  })

  it('keeps a permission rule out of the settings of a folder that is not in it', async () => {
    const cwd = join(scratch, 'elsewhere')
    mkdirSync(cwd)
    const answer = { behavior: 'allow', updatedInput: {}, updatedPermissions: [{ destination: 'localSettings' }] } as unknown as PermissionAnswer
    await expect(play([{ fake: 'permission', toolName: 'Bash', input: {} }], { cwd, permissionMode: 'default', answer })).rejects.toThrow('outside its folder')
    expect(existsSync(join(cwd, '.claude'))).toBe(false)
  })

  it('writes in it, and anywhere without the mark, as the scripts of the tests do', async () => {
    await play([write(join(copy, 'project', 'a.md'))])
    expect(readFileSync(join(copy, 'project', 'a.md'), 'utf8')).toBe('gone')
    vi.stubEnv('WORFY_CHECK_COPY', '')
    await play([write(outside)])
    expect(readFileSync(outside, 'utf8')).toBe('gone')
  })
})
