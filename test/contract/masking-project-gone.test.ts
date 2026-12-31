// The Masking of a live Session whose Project leaves worfy's list, and of a resumed one in a folder of no Project
// (worfy-polish ticket 301): appSessionMasking (src/main/agent/app-registry.ts) with the memory each Session's masker
// keeps (MaskingMemory, src/main/agent/session/masking.ts). The app's Project list and Masking store in a temporary data
// folder, real repositories, electron a stand-in; Claude Code is the fake agent, Codex the fake app-server
// (test/setup-contract.ts). Where a Linked machine reads the Session: src/main/agent/client-events.ts.
// The key is put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeCall } from '../../src/main/agent/fake-query'
import type { Session, SessionRegistry } from '../../src/main/agent/session'
import type { StoredProject } from '../../src/main/projects/store'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ quit: [] as (() => void)[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '1.2.3', on: (event: string, listener: () => void) => void (event === 'will-quit' && electron.quit.push(listener)) },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'a1B2c3D4'.repeat(5).slice(0, 36)}`
const EMAIL = 'anna.made-up@example.com'
const TEXT = `Tell Kestrel at ${EMAIL} the key ${KEY}`
/** TEXT by «Secrets» alone, and with the own word and e-mail addresses too. */
const BY_DEFAULT = `Tell Kestrel at ${EMAIL} the key ‹API_KEY_1›`
const BY_ALL = 'Tell ‹WORD_1› at ‹EMAIL_1› the key ‹API_KEY_1›'
const WITH_EMAIL: ProjectMasking = { level: 'secrets', categories: { contacts: true }, mode: 'mask' }
const SECRETS: ProjectMasking = { level: 'secrets', mode: 'mask' }
const OFF: ProjectMasking = { level: 'off', mode: 'mask' }

let root = ''
let repo = ''
let app: typeof import('../../src/main/agent/app-registry')
let started: Session[] = []

/** Git with the test's own name, whatever the machine's settings. */
const git = (at: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-C', at, ...args], { stdio: 'pipe' })
}

function repository(...name: string[]): string {
  const at = join(root, ...name)
  mkdirSync(at, { recursive: true })
  git(at, 'init', '-q')
  git(at, 'commit', '-q', '--allow-empty', '-m', 'init')
  return at
}

function worktree(of: string, name: string): string {
  git(of, 'worktree', 'add', '-q', '-b', name, join(root, name))
  return join(root, name)
}

const projects = async () => (await import('../../src/main/projects/store')).projectStore()

async function choose(project: StoredProject, masking: ProjectMasking, words: string[] = []): Promise<void> {
  const { writeProjectSettings, writeProjectWords, readProjectSettings } = await import('../../src/main/projects/settings')
  const { appMaskingStore } = await import('../../src/main/masking/store')
  const dataDir = (await projects()).dataDir(project.id)
  writeProjectSettings(dataDir, { ...readProjectSettings(dataDir), masking })
  writeProjectWords(appMaskingStore(), project.id, words)
}

/** Lists the repository at `at` with this Masking and these own words. */
async function listed(at: string, masking: ProjectMasking = WITH_EMAIL, words: string[] = ['Kestrel']): Promise<StoredProject> {
  const added = await (await projects()).add(at)
  if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
  await choose(added.project, masking, words)
  return added.project
}

const start = (registry: SessionRegistry, cwd: string, resume?: string, vendor: 'claude' | 'codex' = 'claude'): Session => {
  const session = registry.start(cwd, resume, () => undefined, undefined, undefined, undefined, vendor)
  started.push(session)
  return session
}

const UNTIL = { timeout: ms(10_000) }
const idle = (session: Session) => vi.waitFor(() => expect(session.state).toBe('idle'), UNTIL)

/** Saves a table with KEY in it for the conversation `id`, as a Session masked before the restart left it. */
async function savedTable(id: string, vendor: 'claude' | 'codex' = 'claude'): Promise<void> {
  const { appMaskingStore } = await import('../../src/main/masking/store')
  const table = appMaskingStore().table({ vendor, id })
  table.placeholderFor('API_KEY', KEY)
  appMaskingStore().saveTable({ vendor, id }, table)
}

beforeEach(async () => {
  // The app's stores and the memory of worktrees are made once per module instance: new ones for each test and repeat.
  vi.resetModules()
  electron.quit.length = 0
  started = []
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-masking-gone-')))
  vi.stubEnv('WORFY_DATA_DIR', join(root, 'data'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(root, 'claude-home'))
  vi.stubEnv('CODEX_HOME', join(root, 'codex-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  repo = repository('repo')
  app = await import('../../src/main/agent/app-registry')
})

afterEach(async () => {
  for (const quit of electron.quit.splice(0)) quit()
  for (const session of started) {
    session.close()
    await session.exited()
  }
  // The journal of their states makes its folder again when it is written after the removal.
  await app.sessionStatesWritten()
  vi.doUnmock('../../src/shared/projects/action-templates')
  vi.unstubAllEnvs()
  removeTestTree(root)
})

describe('a live Session whose Project leaves the list', () => {
  it('goes on masking by its settings and own words, as saved last: an edit after its last message counts', async () => {
    const project = await listed(repo, { level: 'secrets', mode: 'mask' }, [])
    const { fakeQueryFactory } = await import('../../src/main/agent/fake-query')
    const { SessionRegistry } = await import('../../src/main/agent/session')
    const calls: FakeCall[] = []
    const factory = fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'turn', record: (call) => calls.push(call) })
    const session = start(new SessionRegistry(factory, undefined, undefined, {}, null, app.appSessionMasking()), repo)
    const messages = () => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
    const say = async (count: number): Promise<string> => {
      session.send(TEXT)
      await vi.waitFor(() => expect(messages()).toHaveLength(count), UNTIL)
      await idle(session)
      return messages()[count - 1]!
    }
    await idle(session)
    expect(await say(1)).toContain(BY_DEFAULT)
    // Still listed: the next message goes by the edit.
    await choose(project, { level: 'secrets', mode: 'mask' }, ['Kestrel'])
    expect(await say(2)).toBe(`Tell ‹WORD_1› at ${EMAIL} the key ‹API_KEY_1›`)

    await choose(project, WITH_EMAIL, ['Kestrel'])
    ;(await projects()).remove(project.id)
    expect(await say(3)).toBe(BY_ALL)
    expect(await say(4)).toBe(BY_ALL)
    expect(session.inputMasking()?.masker.projectSettings()).toEqual(WITH_EMAIL)
  })

  it.each(['claude', 'codex'] as const)('also when that is before its first message, in the root and in a worktree outside it, gone or not: %s', async (vendor) => {
    const project = await listed(repo)
    const [stays, goes] = [worktree(repo, 'stays'), worktree(repo, 'goes')]
    const sessions: Session[] = []
    for (const cwd of [repo, stays, goes]) {
      sessions.push(start(app.sharedRegistry(), cwd, undefined, vendor))
      await idle(sessions.at(-1)!)
    }
    ;(await projects()).remove(project.id)
    for (const session of sessions) expect(session.agentText(TEXT)).toBe(BY_ALL)
    // Claude's fake holds no folder; a Codex process runs in its own, which Windows then keeps.
    if (vendor === 'claude' || process.platform !== 'win32') git(repo, 'worktree', 'remove', '--force', goes)
    expect(sessions[2]!.agentText(TEXT)).toBe(BY_ALL)
  })

  it('stays unmasked when the person had turned Masking off, the last thing before the removal included', async () => {
    const project = await listed(repo)
    const session = start(app.sharedRegistry(), repo)
    expect(session.agentText(TEXT)).toBe(BY_ALL)
    await choose(project, OFF)
    ;(await projects()).remove(project.id)
    expect(session.agentText(TEXT)).toBe(TEXT)
  })

  it('gives its settings to no other Session: neither one started in the folder later nor one that was never in a Project', async () => {
    const project = await listed(repo)
    const plain = join(root, 'plain')
    mkdirSync(plain)
    const registry = app.sharedRegistry()
    const [first, outside] = [start(registry, repo), start(registry, plain)]
    ;(await projects()).remove(project.id)
    const second = start(registry, repo)
    expect(first.agentText(TEXT)).toBe(BY_ALL)
    expect(second.agentText(TEXT)).toBe(TEXT)
    expect(outside.agentText(TEXT)).toBe(TEXT)
    expect(registry.masking?.settings(repo)).toBeNull()
    // Nor once it is closed.
    first.close()
    expect(start(registry, repo).agentText(TEXT)).toBe(TEXT)
  })

  it('keeps them through a change of the model and a Restart of its process', async () => {
    const project = await listed(repo)
    const session = start(app.sharedRegistry(), repo)
    await idle(session)
    ;(await projects()).remove(project.id)
    await session.configure({ ...session.settings, model: 'opus' })
    expect(session.agentText(TEXT)).toBe(BY_ALL)
    expect(await session.restart()).toEqual({ restarted: true, reason: null })
    await idle(session)
    expect(session.agentText(TEXT)).toBe(BY_ALL)
  })

  it('follows the Project again once it is listed again, by the settings it has then', async () => {
    const project = await listed(repo)
    const session = start(app.sharedRegistry(), repo)
    ;(await projects()).remove(project.id)
    expect(session.agentText(TEXT)).toBe(BY_ALL)
    const again = await listed(repo, OFF)
    expect(session.agentText(TEXT)).toBe(TEXT)
    await choose(again, WITH_EMAIL, ['Kestrel'])
    expect(session.agentText(TEXT)).toBe(BY_ALL)
  })

  it.each([
    ['off', OFF],
    ['Detect only', { level: 'allPersonal', mode: 'detect' }],
  ] satisfies [string, ProjectMasking][])('is masked no less when a Project around it stays listed, with Masking %s', async (_what, around) => {
    await listed(repo, around, ['Osprey'])
    const inner = await listed(repository('repo', 'inner'))
    const session = start(app.sharedRegistry(), inner.path)
    ;(await projects()).remove(inner.id)
    expect(session.agentText(`${TEXT}, and Osprey`)).toBe(`${BY_ALL}, and ‹WORD_2›`)
  })

  it.each([
    ['off', OFF],
    ['Detect only', { level: 'secrets', mode: 'detect' }],
  ] satisfies [string, ProjectMasking][])('is masked by the Project around it when its own had Masking %s', async (_what, own) => {
    await listed(repo, { level: 'secrets', mode: 'mask' }, [])
    const inner = await listed(repository('repo', 'inner'), own)
    const session = start(app.sharedRegistry(), inner.path)
    expect(session.agentText(TEXT)).toBe(TEXT)
    ;(await projects()).remove(inner.id)
    // The own words of both count.
    expect(session.agentText(TEXT)).toBe(`Tell ‹WORD_1› at ${EMAIL} the key ‹API_KEY_1›`)
  })

  it.each(['its own', 'the one around it'])('lacks the own words of %s when they are lost, and says what the person can do (worfy-polish ticket 437)', async (whose) => {
    const around = await listed(repo, SECRETS, ['Osprey'])
    const inner = await listed(repository('repo', 'inner'), SECRETS)
    const lost = whose === 'its own' ? inner : around
    writeFileSync(join(root, 'data', 'masking', 'store.json'), JSON.stringify({ version: 2, secrets: { [`words:${lost.id}`]: '["Kestrel"]' } }))
    vi.resetModules()
    app = await import('../../src/main/agent/app-registry')
    const { newMaskingMemory } = await import('../../src/main/agent/session/masking')
    const memory = newMaskingMemory(false)
    const why = () => app.appSessionMasking().settings(inner.path, memory)?.ownWordsLost
    if (whose === 'its own') expect(why()).toMatch(/Check Own words in Project settings and press Save$/u)
    else expect(why()).toBeUndefined()
    ;(await projects()).remove(inner.id)
    expect(why()).toMatch(whose === 'its own' ? /store\.json\.unreadable-\S+\. The Project is not in the list any more: send the message as is, or add the Project again and save Own words in its settings$/u : /Check Own words in Project settings and press Save$/u)
  })

  it('says what the person can do when its settings cannot be read any more (worfy-polish ticket 437)', async () => {
    const project = await listed(repo, SECRETS, [])
    const { newMaskingMemory } = await import('../../src/main/agent/session/masking')
    const memory = newMaskingMemory(false)
    const read = () => app.appSessionMasking().settings(repo, memory)
    expect(read()).toMatchObject(SECRETS)
    const store = await projects()
    store.remove(project.id)
    writeFileSync(join(store.dataDir(project.id), 'settings.json'), '{"masking": {"level": "allPers')
    expect(read).toThrow(/settings\.json\.unreadable-\S+\. The Project is not in the list any more: send the message as is, or add the Project again and save Masking in its settings$/u)
  })

  // A worktree of the inner Project's repository, outside both roots (round 1 of the review of PR #3290).
  it.each(['the worktree last', 'the worktree first'])('is masked by the Project around it also once its worktree is removed, and once that Project leaves the list too: %s', async (order) => {
    const outer = await listed(repo, SECRETS, [])
    const inner = await listed(repository('repo', 'inner'), OFF, [])
    const beside = worktree(inner.path, 'beside')
    const session = start(app.sharedRegistry(), beside)
    expect(session.agentText(TEXT)).toBe(TEXT)
    if (order === 'the worktree first') {
      git(inner.path, 'worktree', 'remove', '--force', beside)
      expect(session.agentText(TEXT)).toBe(TEXT)
      ;(await projects()).remove(inner.id)
    } else {
      ;(await projects()).remove(inner.id)
      expect(session.agentText(TEXT)).toBe(BY_DEFAULT)
      git(inner.path, 'worktree', 'remove', '--force', beside)
    }
    expect(session.agentText(TEXT)).toBe(BY_DEFAULT)
    ;(await projects()).remove(outer.id)
    expect(session.agentText(TEXT)).toBe(BY_DEFAULT)
    // Another repository there gets nothing of either.
    git(repository('other'), 'worktree', 'add', '-q', '-b', 'beside', beside)
    expect(session.agentText(TEXT)).toBe(TEXT)
  })

  // Round 2 of the review: the app's memory of the worktree names the Project around it by then.
  it.each(['before', 'after'])('follows its Project listed again, not the one around it that masks nothing, with the worktree removed %s that', async (when) => {
    await listed(repo, OFF, [])
    const inner = await listed(repository('repo', 'inner'))
    const beside = worktree(inner.path, 'beside')
    const session = start(app.sharedRegistry(), beside)
    ;(await projects()).remove(inner.id)
    expect(session.agentText(TEXT)).toBe(BY_ALL)
    if (when === 'before') git(inner.path, 'worktree', 'remove', '--force', beside)
    const again = await listed(inner.path)
    if (when === 'after') git(inner.path, 'worktree', 'remove', '--force', beside)
    expect(session.agentText(TEXT)).toBe(BY_ALL)
    await choose(again, OFF)
    expect(session.agentText(TEXT)).toBe(TEXT)
  })

  it('forgets the Project around its own once its own is listed again', async () => {
    const outer = await listed(repo, SECRETS, [])
    const inner = await listed(repository('repo', 'inner'), OFF, [])
    const session = start(app.sharedRegistry(), inner.path)
    ;(await projects()).remove(inner.id)
    expect(session.agentText(TEXT)).toBe(BY_DEFAULT)
    await listed(inner.path, OFF, [])
    expect(session.agentText(TEXT)).toBe(TEXT)
    ;(await projects()).remove(outer.id)
    ;(await projects()).remove(inner.id)
    expect(session.agentText(TEXT)).toBe(TEXT)
  })

  it('does not get its former settings back when the other repository made in the folder is gone too', async () => {
    const project = await listed(repo)
    const [beside, other] = [worktree(repo, 'beside'), repository('other')]
    const session = start(app.sharedRegistry(), beside)
    ;(await projects()).remove(project.id)
    git(repo, 'worktree', 'remove', '--force', beside)
    expect(session.agentText(TEXT)).toBe(BY_ALL)
    git(other, 'worktree', 'add', '-q', '-b', 'beside', beside)
    expect(session.agentText(TEXT)).toBe(TEXT)
    git(other, 'worktree', 'remove', '--force', beside)
    expect(session.agentText(TEXT)).toBe(TEXT)
  })

  it('holds the settings of its Project also when the worktree was removed before the Session started', async () => {
    const project = await listed(repo)
    const beside = worktree(repo, 'beside')
    start(app.sharedRegistry(), beside)
    git(repo, 'worktree', 'remove', '--force', beside)
    const later = start(app.sharedRegistry(), beside)
    ;(await projects()).remove(project.id)
    expect(later.agentText(TEXT)).toBe(BY_ALL)
  })

  it('changes nothing for others: another Session of the worktree, and the lookup by which "Remove project…" closes, keep the Project around it', async () => {
    const outer = await listed(repo, SECRETS, [])
    const inner = await listed(repository('repo', 'inner'))
    const beside = worktree(inner.path, 'beside')
    const first = start(app.sharedRegistry(), beside)
    ;(await projects()).remove(inner.id)
    const second = start(app.sharedRegistry(), beside)
    expect(second.agentText(TEXT)).toBe(BY_DEFAULT)
    expect(first.agentText(TEXT)).toBe(BY_ALL)
    git(inner.path, 'worktree', 'remove', '--force', beside)
    const { projectOfFolder } = await import('../../src/main/projects/project-of-folder')
    expect.soft(projectOfFolder((await projects()).list(), beside)?.id).toBe(outer.id)
    expect.soft(second.agentText(TEXT)).toBe(BY_DEFAULT)
    expect(first.agentText(TEXT)).toBe(BY_ALL)
  })

  it('is not changed by others either: a Session of the Project around it looks the worktree up before it is removed', async () => {
    await listed(repo, SECRETS, [])
    const inner = await listed(repository('repo', 'inner'))
    const beside = worktree(inner.path, 'beside')
    const first = start(app.sharedRegistry(), beside)
    ;(await projects()).remove(inner.id)
    start(app.sharedRegistry(), beside)
    git(inner.path, 'worktree', 'remove', '--force', beside)
    // Its first message since it started.
    expect(first.agentText(TEXT)).toBe(BY_ALL)
  })

  it.each([
    [OFF, SECRETS, 'secrets'],
    [SECRETS, OFF, 'secrets'],
    [{ level: 'allPersonal', mode: 'mask' }, SECRETS, 'allPersonal'],
  ] satisfies [ProjectMasking, ProjectMasking, string][])('shows the stronger level of the two in its shield: %o around %o', async (around, own, level) => {
    await listed(repo, around, [])
    const inner = await listed(repository('repo', 'inner'), own, [])
    const session = start(app.sharedRegistry(), inner.path)
    ;(await projects()).remove(inner.id)
    expect(session.inputMasking()?.masker.projectSettings()).toMatchObject({ level, mode: 'mask' })
  })

  it('goes by the Project of the repository now in the folder of its removed worktree, and by none when that is no Project', async () => {
    const project = await listed(repo)
    const [beside, other] = [worktree(repo, 'beside'), repository('other')]
    const [stays, leaves] = [start(app.sharedRegistry(), beside), start(app.sharedRegistry(), beside)]
    for (const session of [stays, leaves]) expect(session.agentText(TEXT)).toBe(BY_ALL)
    git(repo, 'worktree', 'remove', '--force', beside)
    expect(stays.agentText(TEXT)).toBe(BY_ALL)
    git(other, 'worktree', 'add', '-q', '-b', 'beside', beside)
    expect(stays.agentText(TEXT)).toBe(TEXT)
    ;(await projects()).remove(project.id)
    expect(leaves.agentText(TEXT)).toBe(TEXT)
    await listed(other, { level: 'secrets', mode: 'mask' }, [])
    expect(leaves.agentText(TEXT)).toBe(BY_DEFAULT)
  })

  it('reaches a Linked machine masked by them as well', async () => {
    const project = await listed(repo)
    const registry = app.sharedRegistry()
    const session = start(registry, repo)
    ;(await projects()).remove(project.id)
    const { maskedForLinked, textForLinked } = await import('../../src/main/agent/client-events')
    expect(maskedForLinked(registry, session, { text: TEXT }, { keep: new Set() })).toEqual({ text: BY_ALL })
    // Closed: its own settings are gone; the values of its table stay hidden, and a new key is found by the default.
    const { id } = session
    session.close()
    const other = `gh${'p'}_${'z9Y8x7W6'.repeat(5).slice(0, 36)}`
    expect(textForLinked(registry, { id, cwd: repo }, (mask) => mask(`${TEXT}, ${other}`))).toBe(`${BY_ALL}, ‹API_KEY_2›`)
  })
})

describe('a Session resumed in a folder of no Project', () => {
  const ID = '0d6f4c9e-1111-4222-8333-944455556666'

  it.each(['claude', 'codex'] as const)('with a table goes by the default of a new Project; one without a table is not masked: %s', async (vendor) => {
    await savedTable(ID, vendor)
    expect(start(app.sharedRegistry(), repo, ID, vendor).agentText(TEXT)).toBe(BY_DEFAULT)
    expect(start(app.sharedRegistry(), repo, '0d6f4c9e-1111-4222-8333-944455557777', vendor).agentText(TEXT)).toBe(TEXT)
  })

  it('goes by its Project where there is one, Masking off included', async () => {
    await savedTable(ID)
    await listed(repo, OFF)
    expect(start(app.sharedRegistry(), repo, ID).agentText(TEXT)).toBe(TEXT)
  })

  it('is not masked when the default is off', async () => {
    vi.resetModules()
    vi.doMock('../../src/shared/projects/action-templates', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/shared/projects/action-templates')>()),
      DEFAULT_MASKING: OFF,
    }))
    app = await import('../../src/main/agent/app-registry')
    await savedTable(ID)
    expect(start(app.sharedRegistry(), repo, ID).agentText(TEXT)).toBe(TEXT)
  })
})
