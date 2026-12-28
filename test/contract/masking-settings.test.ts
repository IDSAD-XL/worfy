// The Masking settings of a Project (worfy-prompt-privacy ticket 05): level, categories and mode in the Project's
// settings.json, the own word list in the Masking store and never in settings.json. A Project that never chose reads
// «Secrets» (ticket 09), new or connected before; a saved choice stays. src/main/ipc/projects.ts is
// registered through registerIpc (the same wrapper the app uses) over a mocked `electron`, against a real git
// repository in a temporary folder and a temporary WORFY_DATA_DIR; the word store is an in-memory one of the shape
// the Masking store of ticket 04 answers.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectWordStore } from '../../src/main/projects/settings'
import { accessOf, IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { projectsMaskingWordsGet, projectsMaskingWordsSet } from '../../src/shared/ipc/projects'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'

/** What a window hears. */
const heard = vi.hoisted((): { tell: (channel: string, payload: unknown) => void } => ({ tell: () => undefined }))
vi.mock('electron', () => ({
  app: { on: () => undefined },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => heard.tell(channel, payload) } }], fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
  shell: { showItemInFolder: vi.fn() },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
let dataDir: string
let handlers: Map<string, Listener>

/** The word lists as the Masking store would keep them, in memory: what "the store file" holds across a restart. */
let stored: Map<string, string[]>
const memoryStore = (): ProjectWordStore => ({
  words: (projectId) => [...(stored.get(projectId) ?? [])],
  setWords: (projectId, words) => {
    if (words.length === 0) stored.delete(projectId)
    else stored.set(projectId, [...words])
  },
})

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

function makeRepo(name: string): string {
  const dir = join(scratch, name)
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'README.md'), name)
  git(dir, 'add', 'README.md')
  git(dir, 'commit', '-q', '-m', 'init')
  return realpathSync.native(dir)
}

/** Loads src/main/ipc/projects.ts afresh, as an app start does; `words` — the word store the start wires, if any. */
async function start(words: ProjectWordStore | null = memoryStore()): Promise<void> {
  vi.resetModules()
  process.env.WORFY_DATA_DIR = dataDir
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const projects = await import('../../src/main/ipc/projects')
  if (words !== null) projects.useProjectWordStore(words)
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './projects.ts': () => Promise.resolve(projects.default) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
}

async function call(channel: string, input?: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender: {} } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function value<T = Record<string, unknown>>(channel: string, input?: unknown): Promise<T> {
  const result = await call(channel, input)
  if (!result.ok) throw new Error(`${channel} failed: ${result.error}`)
  return result.value as T
}

async function addProject(name: string): Promise<string> {
  const added = await value<{ status: string; project: { id: string } }>('projects.add', { path: makeRepo(name) })
  if (added.status !== 'added') throw new Error(`not added: ${JSON.stringify(added)}`)
  return added.project.id
}

const settingsFile = (id: string): string => join(dataDir, id, 'settings.json')
const TEMPLATES = { shipTicket: '/ship-ticket {epic} {NN}', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-masking-settings-')))
  dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), '#!/bin/sh\n')
  vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
  vi.stubEnv('WORFY_HARNESS_HOME', '')
  stored = new Map()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await start()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  delete process.env.WORFY_DATA_DIR
  heard.tell = () => undefined
  removeTestTree(scratch)
})

describe('the Masking settings of a Project', () => {
  it('a new Project gets «Secrets» (ticket 09): settings.json has no masking field, and main reads level secrets in Mask mode', async () => {
    const id = await addProject('fresh')
    expect(JSON.parse(readFileSync(settingsFile(id), 'utf8'))).not.toHaveProperty('masking')
    const { readProjectMasking, projectMaskingSettings } = await import('../../src/main/projects/settings')
    expect(readProjectMasking(join(dataDir, id))).toStrictEqual({ level: 'secrets', mode: 'mask' })
    // What Session.send hands the engine: «Secrets», so a key in a message is masked with no setting touched.
    expect(projectMaskingSettings(join(dataDir, id), id, memoryStore())).toStrictEqual({ level: 'secrets', mode: 'mask', ownWords: [] })
  })

  it('every Project connected before ticket 09 gets «Secrets» too: a settings.json of an earlier build, untouched on disk', async () => {
    const { readProjectMasking } = await import('../../src/main/projects/settings')
    // A file of a build before the field (ticket 05), and one of a build with it where the person never chose.
    for (const [name, saved] of [
      ['older', { actionTemplates: TEMPLATES, prInbox: false }],
      ['unchosen', { actionTemplates: TEMPLATES, defaultVendor: 'codex' }],
    ] as const) {
      const id = await addProject(name)
      writeFileSync(settingsFile(id), `${JSON.stringify(saved)}\n`)
      await start()
      expect(readProjectMasking(join(dataDir, id))).toStrictEqual({ level: 'secrets', mode: 'mask' })
      expect(await value('projects.settings.get', { id })).not.toHaveProperty('masking')
      // Nothing is rewritten for it: the file stays as the earlier build left it.
      expect(JSON.parse(readFileSync(settingsFile(id), 'utf8'))).toStrictEqual(saved)
      // A save of another field keeps it unchosen, so it keeps reading «Secrets».
      await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, prInbox: true } })
      expect(JSON.parse(readFileSync(settingsFile(id), 'utf8'))).not.toHaveProperty('masking')
      expect(readProjectMasking(join(dataDir, id))).toStrictEqual({ level: 'secrets', mode: 'mask' })
    }
  })

  it('a level the person chose stays, Off included: the default never overrides a saved choice', async () => {
    const { readProjectMasking } = await import('../../src/main/projects/settings')
    const id = await addProject('chosen-off')
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, masking: { level: 'off', mode: 'mask' } } })
    await start()
    expect(readProjectMasking(join(dataDir, id))).toStrictEqual({ level: 'off', mode: 'mask' })
    expect((await value('projects.settings.get', { id })).masking).toStrictEqual({ level: 'off', mode: 'mask' })
    const other = await addProject('chosen-all')
    writeFileSync(settingsFile(other), `${JSON.stringify({ actionTemplates: TEMPLATES, masking: { level: 'allPersonal', mode: 'detect' } })}\n`)
    await start()
    expect(readProjectMasking(join(dataDir, other))).toStrictEqual({ level: 'allPersonal', mode: 'detect' })
  })

  it('level, categories and mode are written, and read again after a restart; a save without them keeps them', async () => {
    const id = await addProject('kept')
    const masking = { level: 'secretsContacts', categories: { network: false, identifiers: true }, mode: 'detect' }
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, masking } })
    await start()
    expect((await value('projects.settings.get', { id })).masking).toStrictEqual(masking)
    // Save of another field sends no masking: what is saved stays.
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, prInbox: false } })
    await start()
    expect((await value('projects.settings.get', { id })).masking).toStrictEqual(masking)
    const { readProjectMasking, projectMaskingSettings } = await import('../../src/main/projects/settings')
    expect(readProjectMasking(join(dataDir, id))).toStrictEqual(masking)
    // What Session.send hands the engine (ticket 03): the settings with the Project's own words.
    stored.set(id, ['Globex'])
    expect(projectMaskingSettings(join(dataDir, id), id, memoryStore())).toStrictEqual({ ...masking, ownWords: ['Globex'] })
  })

  it('a masking value this version does not know shows as not chosen — «Secrets» —, and the rest of the file stays', async () => {
    const id = await addProject('unknown')
    writeFileSync(settingsFile(id), `${JSON.stringify({ actionTemplates: TEMPLATES, prInbox: false, masking: { level: 'paranoid', mode: 'mask' } })}\n`)
    await start()
    const got = await value('projects.settings.get', { id })
    expect(got.masking).toBeUndefined()
    expect(got.prInbox).toBe(false)
    const { readProjectMasking } = await import('../../src/main/projects/settings')
    expect(readProjectMasking(join(dataDir, id))).toStrictEqual({ level: 'secrets', mode: 'mask' })
  })

  it.each([
    ['a level', { level: 'paranoid', mode: 'mask' }],
    ['a category', { level: 'allPersonal', categories: { madeUp: true }, mode: 'mask' }],
    ['a mode', { level: 'allPersonal', mode: 'audit' }],
  ])('%s this version does not know is a choice nobody can read: no text goes by the default instead, until Project settings are saved (worfy-polish ticket 437)', async (_name, masking) => {
    const id = await addProject('later-build')
    const { projectMaskingSettings, writeProjectAssistantRules, writeProjectIntegrations, writeProjectVendorAccounts, writeHumanReviewReminder } = await import('../../src/main/projects/settings')
    const dir = join(dataDir, id)
    const read = () => projectMaskingSettings(dir, id, memoryStore())
    writeFileSync(settingsFile(id), `${JSON.stringify({ actionTemplates: TEMPLATES, masking })}\n`)
    expect(read).toThrow('settings.json holds a level, a category or a mode this version of worfy does not know. Check Masking in Project settings and press Save')
    // What worfy writes there itself leaves the choice out: it stays lost.
    for (const write of [() => writeProjectAssistantRules(dir, []), () => writeProjectIntegrations(dir, []), () => writeProjectVendorAccounts(dir, {}), () => writeHumanReviewReminder(dir, new Date(0))]) {
      writeFileSync(settingsFile(id), `${JSON.stringify({ actionTemplates: TEMPLATES, masking })}\n`)
      write()
      expect(JSON.parse(readFileSync(settingsFile(id), 'utf8'))).not.toHaveProperty('masking')
      expect(read).toThrow(/^settings\.json held a level, a category or a mode worfy did not know and is kept as settings\.json\.unreadable-\S+\. Check Masking in Project settings and press Save$/u)
    }
    writeFileSync(settingsFile(id), `${JSON.stringify({ actionTemplates: TEMPLATES, masking })}\n`)
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES } })
    expect(read()).toStrictEqual({ level: 'secrets', mode: 'mask', ownWords: [] })
  })

  it('a Save of the default the window shows is the choice in place of one this version does not know, with nothing set aside before (worfy-polish ticket 437)', async () => {
    const id = await addProject('saved-over')
    writeFileSync(settingsFile(id), `${JSON.stringify({ actionTemplates: TEMPLATES, masking: { level: 'paranoid', mode: 'mask' } })}\n`)
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES } })
    expect(JSON.parse(readFileSync(settingsFile(id), 'utf8'))).toMatchObject({ masking: { level: 'secrets', mode: 'mask' } })
    const { projectMaskingSettings } = await import('../../src/main/projects/settings')
    expect(projectMaskingSettings(join(dataDir, id), id, memoryStore())).toStrictEqual({ level: 'secrets', mode: 'mask', ownWords: [] })
  })

  it('a choice lost with a damaged file is not read as the default until Project settings are saved, which writes the default out (worfy-polish ticket 427)', async () => {
    const id = await addProject('damaged')
    const { projectMaskingSettings } = await import('../../src/main/projects/settings')
    const read = () => projectMaskingSettings(join(dataDir, id), id, memoryStore())
    writeFileSync(settingsFile(id), '{"masking": {"level": "allPers')
    expect(read).toThrow(/settings\.json was damaged and is kept as settings\.json\.unreadable-/u)
    await start()
    expect(read).toThrow(/settings\.json was damaged/u)
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES } })
    expect(JSON.parse(readFileSync(settingsFile(id), 'utf8'))).toMatchObject({ masking: { level: 'secrets', mode: 'mask' } })
    expect(read()).toStrictEqual({ level: 'secrets', mode: 'mask', ownWords: [] })
    // A Project whose file was never damaged keeps saying that nothing was chosen.
    const other = await addProject('whole')
    await value('projects.settings.set', { id: other, settings: { actionTemplates: TEMPLATES } })
    expect(JSON.parse(readFileSync(settingsFile(other), 'utf8'))).not.toHaveProperty('masking')
  })

  it('refuses a level outside the engine levels', async () => {
    const id = await addProject('refused')
    const result = await call('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, masking: { level: 'paranoid', mode: 'mask' } } })
    expect(result.ok).toBe(false)
  })

  it('refuses a category outside the engine categories, and writes nothing', async () => {
    const id = await addProject('refused-category')
    const before = readFileSync(settingsFile(id), 'utf8')
    const result = await call('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secrets', categories: { madeUp: true }, mode: 'mask' } } })
    expect(result.ok).toBe(false)
    expect(readFileSync(settingsFile(id), 'utf8')).toBe(before)
  })

  it('a stored file with a category this version does not know reads as not chosen — «Secrets» —, and the rest of the file stays', async () => {
    const id = await addProject('unknown-category')
    writeFileSync(settingsFile(id), `${JSON.stringify({ actionTemplates: TEMPLATES, prInbox: false, masking: { level: 'allPersonal', categories: { madeUp: true }, mode: 'detect' } })}\n`)
    await start()
    const got = await value('projects.settings.get', { id })
    expect(got.masking).toBeUndefined()
    expect(got.prInbox).toBe(false)
    const { readProjectMasking } = await import('../../src/main/projects/settings')
    expect(readProjectMasking(join(dataDir, id))).toStrictEqual({ level: 'secrets', mode: 'mask' })
  })
})

describe('the own word list of a Project', () => {
  it('is written to the word store, read back after a restart, and never lands in settings.json', async () => {
    const id = await addProject('words')
    expect(await value('projects.masking.words.set', { id, words: ['  Globex ', 'Initech', '', 'Globex', 'db.internal.lan'] })).toStrictEqual({ words: ['Globex', 'Initech', 'db.internal.lan'] })
    expect(stored.get(id)).toStrictEqual(['Globex', 'Initech', 'db.internal.lan'])
    await start()
    expect(await value('projects.masking.words.get', { id })).toStrictEqual({ words: ['Globex', 'Initech', 'db.internal.lan'] })
    const file = readFileSync(settingsFile(id), 'utf8')
    for (const word of ['Globex', 'Initech', 'db.internal.lan']) expect(file).not.toContain(word)
  })

  it('with the real Masking store of ticket 04: the list lands in masking/store.json of the data folder, read back after a restart, not in settings.json', async () => {
    const { MaskingStore, maskingFile } = await import('../../src/main/masking/store')
    const id = await addProject('real-store')
    await start(new MaskingStore(maskingFile(dataDir)))
    await value('projects.masking.words.set', { id, words: ['Globex', 'Initech'] })
    await start(new MaskingStore(maskingFile(dataDir)))
    expect(await value('projects.masking.words.get', { id })).toStrictEqual({ words: ['Globex', 'Initech'] })
    expect(readFileSync(maskingFile(dataDir), 'utf8')).toContain('Initech')
    expect(readFileSync(settingsFile(id), 'utf8')).not.toContain('Initech')
  })

  it('a word list sent inside the settings is not written to settings.json', async () => {
    const id = await addProject('smuggled')
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secrets', mode: 'mask', ownWords: ['Globex'] }, ownWords: ['Initech'] } })
    const file = readFileSync(settingsFile(id), 'utf8')
    expect(file).not.toContain('Globex')
    expect(file).not.toContain('Initech')
    expect(JSON.parse(file).masking).toStrictEqual({ level: 'secrets', mode: 'mask' })
  })

  it('answers why a list was lost with an empty one, and a Save of it is the list again (worfy-polish ticket 437)', async () => {
    const id = await addProject('lost-words')
    const { MaskingStore, maskingFile } = await import('../../src/main/masking/store')
    mkdirSync(join(dataDir, 'masking'), { recursive: true })
    writeFileSync(maskingFile(dataDir), '{"version":1,"secrets":{"words:')
    ;(await import('../../src/main/ipc/projects')).useProjectWordStore(new MaskingStore(maskingFile(dataDir)))
    expect(await value('projects.masking.words.get', { id })).toStrictEqual({ words: [], lost: expect.stringMatching(/^masking\/store\.json, which keeps the own words, was damaged and is kept as store\.json\.unreadable-/) })
    expect(await value('projects.masking.words.set', { id, words: [] })).toStrictEqual({ words: [] })
    expect(await value('projects.masking.words.get', { id })).toStrictEqual({ words: [] })
  })

  it('«Save» writes the settings and then the words: a window that asks at the last change it hears finds the list saved', async () => {
    const id = await addProject('told')
    const { MaskingStore, maskingFile } = await import('../../src/main/masking/store')
    const { projectMaskingSettings } = await import('../../src/main/projects/settings')
    mkdirSync(join(dataDir, 'masking'), { recursive: true })
    writeFileSync(maskingFile(dataDir), '{"version":1,"secrets":{"words:')
    const words = new MaskingStore(maskingFile(dataDir))
    ;(await import('../../src/main/ipc/projects')).useProjectWordStore(words)
    // Triage of a Jira epic asks so at each change (src/renderer/jira/TriagePart.tsx).
    const lost: boolean[] = []
    heard.tell = (channel, payload) => {
      if (channel !== `${IPC_CHANNEL_PREFIX}projects.settings.changed`) return
      expect(payload).toMatchObject({ id, settings: { masking: { level: 'secrets' } } })
      expect(JSON.stringify(payload)).not.toContain('Globex')
      lost.push(projectMaskingSettings(join(dataDir, id), id, words).ownWordsLost !== undefined)
    }
    // The order of Project settings (src/renderer/shell/ProjectSettings.tsx).
    await value('projects.settings.set', { id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secrets', mode: 'mask' } } })
    await value('projects.masking.words.set', { id, words: ['Globex'] })
    expect(lost).toEqual([true, false])
  })

  it('takes at most 1000 words of at most 200 characters: a longer list or a longer word is refused, and nothing is written', async () => {
    const id = await addProject('limits')
    const words = Array.from({ length: 1000 }, (_, index) => `w${index}`.padEnd(200, 'x'))
    expect((await value<{ words: string[] }>('projects.masking.words.set', { id, words })).words).toHaveLength(1000)
    stored.clear()
    expect((await call('projects.masking.words.set', { id, words: [...words, 'one-more'] })).ok).toBe(false)
    expect((await call('projects.masking.words.set', { id, words: ['x'.repeat(201)] })).ok).toBe(false)
    expect(stored.size).toBe(0)
  })

  // Of a restart too: the answer goes through the schemas of the channels (worfy-polish ticket 532).
  it('gives and edits a list with what «Always mask» put on it: a long token, a key of many lines, the word after the thousandth', async () => {
    const id = await addProject('long-words')
    const token = 'aB3dE5fG7h'.repeat(60)
    const words = ['Globex', token, `BEGIN\n${'line of a key\n'.repeat(40)}END`, ...Array.from({ length: 1000 }, (_, index) => `w${index}`)]
    stored.set(id, [...words])
    expect(await value('projects.masking.words.get', { id })).toStrictEqual({ words })
    const less = words.filter((word) => word !== 'Globex' && word !== 'w5')
    const saved = await value<{ words: string[] }>('projects.masking.words.set', { id, words: less })
    expect(saved.words).toHaveLength(less.length)
    expect(saved.words).toContain(token)
    // One more, and another long one, are refused as in any list, with no word in the reason.
    for (const added of ['one-more', `${token}x`]) {
      const refused = await call('projects.masking.words.set', { id, words: [...saved.words, added] })
      expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('at most') })
      expect(JSON.stringify(refused)).not.toContain(added)
    }
    expect(stored.get(id)).toEqual(saved.words)
  })

  it('the channels that give and take the list in plain text are marked local', () => {
    expect(projectsMaskingWordsGet.access).toBe('local')
    expect(projectsMaskingWordsSet.access).toBe('local')
    expect(accessOf('projects.masking.words.get')).toBe('local')
    expect(accessOf('projects.masking.words.set')).toBe('local')
  })

  it('without a word store wired, the channels refuse and nothing is written', async () => {
    const id = await addProject('unwired')
    await start(null)
    expect(await call('projects.masking.words.get', { id })).toStrictEqual({ ok: false, error: expect.stringContaining('word list') })
    expect(await call('projects.masking.words.set', { id, words: ['Globex'] })).toStrictEqual({ ok: false, error: expect.stringContaining('word list') })
    expect(stored.size).toBe(0)
  })
})
