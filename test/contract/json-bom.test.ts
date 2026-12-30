// A settings.json or a profile.json saved with a byte order mark, as Notepad and Windows PowerShell 5 save UTF-8, reads as
// the same file without one (worfy-polish ticket 596): each reader of worfy's own is asked here for one value of such a
// file. JSON.parse refuses the mark, and most readers took the refusal for a file with nothing in it. The scripts of the
// Harness have a test of their own (harness/bin/tests/profile.test.sh and its neighbours).
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { memoryDirOfRepo } from '../../src/main/claude-home/memory'
import { readUserModel } from '../../src/main/claude-home/user-model'
import { writeStatusLine } from '../../src/main/harness/migrate/apply'
import { readLegacyProfiles } from '../../src/main/harness/migrate/profiles'
import { profileDocsLanguages } from '../../src/main/harness/qmd'
import { statusLineCommandOf } from '../../src/main/harness/status-line'
import { prInboxSetting } from '../../src/main/projects/pr-inbox-state'
import { removalPreview } from '../../src/main/projects/remove'
import { readProjectSettings, savedByHand, settingsPath } from '../../src/main/projects/settings'
import { readJsonFile } from '../../src/main/storage/json-file'
import { copyAccountSettings } from '../../src/main/vendors/account-folders'
import { userExtensions } from '../../src/main/vendors/claude/options'
import { DEFAULT_MASKING, defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const BOM = String.fromCharCode(0xfeff)
let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-bom-')))
})
afterEach(() => removeTestTree(root))

/** Writes `value` to `<root>/<path>` as Notepad does; answers the file. */
function saved(path: string, value: unknown): string {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${BOM}${JSON.stringify(value, null, 4)}\r\n`)
  return file
}

describe('settings.json of Claude Code', () => {
  it('gives the model, the plugins and the folder of the memory', async () => {
    const memory = join(root, 'notes')
    saved('claude/settings.json', { model: 'opus', enabledPlugins: { 'tools@example-market': true }, autoMemoryDirectory: memory })
    const home = join(root, 'claude')
    expect(readUserModel(home)).toBe('opus')
    expect(userExtensions(home, join(root, 'repo')).plugins).toEqual(['tools@example-market'])
    mkdirSync(join(root, 'repo'))
    expect(await memoryDirOfRepo(join(root, 'repo'), { env: { CLAUDE_CONFIG_DIR: home }, home: root })).toMatchObject({ path: memory, source: 'setting' })
  })

  it('goes to a new account without the mark', async () => {
    saved('first/settings.json', { model: 'opus' })
    mkdirSync(join(root, 'second'))
    expect(await copyAccountSettings('claude', join(root, 'first'), join(root, 'second'))).toEqual(['settings.json'])
    expect(JSON.parse(readFileSync(join(root, 'second', 'settings.json'), 'utf8'))).toEqual({ model: 'opus' })
  })

  it('takes the status line of the Limits, in the file`s own indentation and line ends', () => {
    const file = saved('claude/settings.json', { model: 'opus', statusLine: { type: 'command', command: 'mine' } })
    expect(statusLineCommandOf(readFileSync(file, 'utf8'))).toBe('mine')
    writeStatusLine(file, 'mine', 'bridge')
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: 'bridge' } }, null, 4)}\n`.replaceAll('\n', '\r\n'))
  })
})

describe('settings.json of a Project, in worfy`s data folder', () => {
  it('is read, not set aside as damaged', () => {
    const file = settingsPath(root)
    saved('settings.json', { ...defaultProjectSettings('plugin'), prInbox: false, masking: { ...DEFAULT_MASKING, level: 'allPersonal' } })
    expect(prInboxSetting(root)).toBe(false)
    expect(readProjectSettings(root, 'plugin').masking?.level).toBe('allPersonal')
    expect(readFileSync(file, 'utf8').startsWith(BOM)).toBe(true)
  })

  it('a Masking of a later version in it still counts as a choice', () => {
    saved('settings.json', { ...defaultProjectSettings('plugin'), masking: { level: 'of a later version' } })
    const settings = readProjectSettings(root, 'plugin')
    expect(settings.masking).toBeUndefined()
    expect(savedByHand(root, settings, 'plugin').masking).toEqual(DEFAULT_MASKING)
  })

  it('one set aside with no Masking in it lost no choice', () => {
    saved('settings.json.unreadable-2026-12-01T10-00-00-000Z', { prInbox: false })
    expect(savedByHand(root, readProjectSettings(root, 'plugin'), 'plugin').masking).toBeUndefined()
  })
})

it('any state file of worfy reads with the mark', () => {
  expect(readJsonFile(saved('state.json', { count: 2 }), z.object({ count: z.number() }))).toEqual({ count: 2 })
})

describe('profile.json', () => {
  it('gives the language of the documents, in the Harness home and in the old folder', () => {
    saved('harness/projects/shop/profile.json', { language: { docs: 'ru' } })
    saved('claude/profiles/bazaar/profile.json', { language: { docs: 'en' } })
    expect(profileDocsLanguages({ harnessHome: join(root, 'harness'), claudeHome: join(root, 'claude') })).toEqual(['ru', 'en'])
    expect(readLegacyProfiles(join(root, 'claude'), null, root, {}).map((profile) => profile.name)).toEqual(['bazaar'])
  })

  it('gives «Remove project…» the mode and the qmd collections', async () => {
    const profileDir = dirname(saved('harness/projects/shop/profile.json', { mode: 'silent', qmd: { collections: ['shop-docs'] } }))
    const path = join(root, 'shop')
    mkdirSync(path)
    const project = { id: 'shop-1', name: 'shop', path }
    const preview = await removalPreview(
      {
        projects: { get: () => project, list: () => [project] } as never,
        harnessHome: () => join(root, 'harness'),
        profileDir: () => Promise.resolve(profileDir),
        registeredRepos: () => Promise.resolve([path]),
        gateEntries: () => Promise.resolve([]),
      },
      project.id,
    )
    expect(preview).toMatchObject({ status: 'ready', mode: 'silent', qmd: ['shop-docs'] })
  })
})
