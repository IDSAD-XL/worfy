// The move of the old Harness out of ~/.claude when a dotfiles manager keeps it (worfy-polish ticket 381):
// a Harness file that is a relative link (as GNU stow writes it), and a ~/.claude that is a link itself.
// The sandbox and the helpers are in harness-migrate-harness.ts.
import { existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it, type TestContext } from 'vitest'
import { applyMigration, MIGRATION_STEPS } from '../../src/main/harness/migrate/apply'
import type { MigrationStep } from '../../src/shared/ipc/harness-migration'
import { removeTestTree } from '../remove'
import { canLink } from './counted-fs'
import { applyOptions, backupDir, everything, findNode, hookCommands, pathWithoutClaude, plan, read, readJson, run, sandbox, selection, treeOf, useSandbox } from './harness-migrate-harness'

useSandbox()

/** On Windows only a junction needs no right, and a junction is never relative. */
const RELATIVE_LINKS = process.platform !== 'win32' || canLink()
const needsLinks = (context: TestContext): void => context.skip(!RELATIVE_LINKS, 'this user may not make a symlink (Developer Mode is off)')

/** The text of the link at `path`; null when nothing is there. */
const linkOf = (path: string): string | null => {
  const seen = lstatSync(path, { throwIfNoEntry: false })
  if (seen === undefined) return null
  return seen.isSymbolicLink() ? readlinkSync(path) : 'not a link'
}

/** Moves `rel` of ~/.claude into ~/dotfiles and leaves a relative link to it, as `stow` does. */
function stow(...rel: string[]): { path: string; target: string } {
  const path = join(sandbox.claudeHome, ...rel)
  const kept = join(sandbox.home, 'dotfiles', ...rel)
  mkdirSync(dirname(kept), { recursive: true })
  renameSync(path, kept)
  symlinkSync(join(...rel.map(() => '..'), 'dotfiles', ...rel), path)
  return { path, target: readlinkSync(path) }
}

const restore = (): ReturnType<typeof run> =>
  run(findNode(), [join(backupDir(), 'restore.mjs'), '--keep-plugin'], { env: { ...sandbox.env, PATH: pathWithoutClaude() }, cwd: sandbox.root })

describe('a Harness file or folder that is a relative link', () => {
  it('leaves ~/.claude, and restore.mjs puts the same link back; what it leads to is not touched', async (context) => {
    needsLinks(context)
    const file = stow('agents', 'implementer.md')
    const folder = stow('skills', 'ship-ticket')
    // A link inside a folder that is copied: it keeps its text, and is not made absolute.
    symlinkSync('SKILL.md', join(sandbox.claudeHome, 'skills', 'epic-wave', 'README.md'))
    const behind = treeOf(join(sandbox.home, 'dotfiles'), everything)
    const before = treeOf(sandbox.claudeHome)
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect([linkOf(file.path), linkOf(folder.path)]).toEqual([null, null])
    expect(readJson(join(backupDir(), 'manifest.json')).claude).toEqual(expect.arrayContaining([join('agents', 'implementer.md'), join('skills', 'ship-ticket')]))

    const restored = restore()
    expect(restored.stderr).toBe('')
    expect(restored.status).toBe(0)
    expect([linkOf(file.path), linkOf(folder.path)]).toEqual([file.target, folder.target])
    expect(existsSync(join(folder.path, 'SKILL.md'))).toBe(true)
    expect(treeOf(sandbox.claudeHome)).toEqual(before)
    expect(treeOf(join(sandbox.home, 'dotfiles'), everything)).toEqual(behind)
  })

  it('that leads nowhere already comes back too', async (context) => {
    needsLinks(context)
    const { path, target } = stow('agents', 'implementer.md')
    removeTestTree(join(sandbox.home, 'dotfiles'))
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(linkOf(path)).toBe(null)
    expect(restore().status).toBe(0)
    expect(linkOf(path)).toBe(target)
  })

  it.skipIf(!RELATIVE_LINKS).each(MIGRATION_STEPS)('a move that fails after the step "%s" puts it back', async (step) => {
    const { path, target } = stow('agents', 'implementer.md')
    const before = treeOf(sandbox.claudeHome)
    const fail = (current: MigrationStep): void => {
      if (current === step) throw new Error('disk full')
    }
    const result = await applyMigration(selection(plan()), applyOptions({ afterStep: fail }))
    expect(result).toEqual({ outcome: 'failed', step, reason: 'disk full', rolledBack: true, rollbackError: null, backupDir: null })
    expect(linkOf(path)).toBe(target)
    expect(treeOf(sandbox.claudeHome)).toEqual(before)
  })

  it('put there anew after the move, leading nowhere: restore.mjs keeps it in after/', async (context) => {
    needsLinks(context)
    const { path, target } = stow('agents', 'implementer.md')
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    symlinkSync(join('..', 'no-such-file.md'), path)
    const mine = readlinkSync(path)
    expect(restore().status).toBe(0)
    expect(linkOf(path)).toBe(target)
    expect(linkOf(join(backupDir(), 'after', 'claude', 'agents', 'implementer.md'))).toBe(mine)
  })

  it('missing in the backup: restore.mjs stops before it changes anything', async (context) => {
    needsLinks(context)
    stow('agents', 'implementer.md')
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    rmSync(join(backupDir(), 'claude', 'agents', 'implementer.md'))
    const before = treeOf(sandbox.root, everything)
    const restored = restore()
    expect(restored.status).toBe(1)
    expect(restored.stderr).toMatch(/^restore failed: the backup has no .*implementer\.md\n$/)
    expect(treeOf(sandbox.root, everything)).toEqual(before)
  })
})

describe('a link inside a Profile that moves', () => {
  const profile = (...rel: string[]): string => join(sandbox.claudeHome, 'profiles', 'worfy', ...rel)
  const moved = (...rel: string[]): string => join(sandbox.harnessHome, 'projects', 'worfy', ...rel)
  /** Writes a link into the old Profile, its text as given. */
  const link = (rel: string, text: string, type: 'file' | 'dir' = 'file'): void => {
    mkdirSync(dirname(profile(rel)), { recursive: true })
    symlinkSync(text, profile(rel), type)
  }
  const outside = (...rel: string[]): string => {
    const path = join(sandbox.home, 'dotfiles', ...rel)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `the file ${rel.join('/')}\n`)
    return path
  }

  it('leads to the same file after the move: inside the Profile to its new place, outside to where it led', async (context) => {
    needsLinks(context)
    outside('deploy.md')
    outside('notes', 'a.md')
    writeFileSync(profile('kept.md'), 'kept\n')
    link('inside.md', 'rules.md')
    link(join('lessons', 'up.md'), join('..', 'kept.md'))
    link(join('lessons', 'whole.md'), profile('kept.md'))
    link('here', '.', 'dir')
    link('deploy.md', join('..', '..', '..', 'dotfiles', 'deploy.md'))
    link('notes', join('..', '..', '..', 'dotfiles', 'notes'), 'dir')
    link('absolute.md', join(sandbox.home, 'dotfiles', 'deploy.md'))
    link('registry.json', join('..', '..', 'gate', 'config.json'))
    link('other.json', join('..', 'bazaar', 'profile.json'))
    const before = treeOf(sandbox.claudeHome)
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(existsSync(profile())).toBe(false)

    expect([linkOf(moved('inside.md')), linkOf(moved('lessons', 'up.md')), linkOf(moved('here'))]).toEqual(['rules.md', join('..', 'kept.md'), '.'])
    expect(read(moved('inside.md'))).toBe(read(moved('rules.md')))
    expect([read(moved('lessons', 'up.md')), read(moved('lessons', 'whole.md')), read(moved('here', 'kept.md'))]).toEqual(['kept\n', 'kept\n', 'kept\n'])
    expect([read(moved('deploy.md')), read(moved('notes', 'a.md')), read(moved('absolute.md'))]).toEqual(['the file deploy.md\n', 'the file notes/a.md\n', 'the file deploy.md\n'])
    expect(linkOf(moved('lessons', 'whole.md'))).toBe(moved('kept.md'))
    expect(linkOf(moved('absolute.md'))).toBe(join(sandbox.home, 'dotfiles', 'deploy.md'))
    // The Gate registry and the other Profile moved too.
    expect(realpathSync(moved('registry.json'))).toBe(realpathSync(join(sandbox.harnessHome, 'gate', 'config.json')))
    expect(realpathSync(moved('other.json'))).toBe(realpathSync(join(sandbox.harnessHome, 'projects', 'bazaar', 'profile.json')))

    expect(restore().status).toBe(0)
    expect(treeOf(sandbox.claudeHome)).toEqual(before)
  })

  it('leads to a Profile that stays where it is', async (context) => {
    needsLinks(context)
    link('other.json', join('..', 'bazaar', 'profile.json'))
    expect((await applyMigration(selection(plan(), (id) => (id === 'profile:bazaar' ? 'keep' : undefined)), applyOptions())).outcome).toBe('done')
    expect(realpathSync(moved('other.json'))).toBe(realpathSync(join(sandbox.claudeHome, 'profiles', 'bazaar', 'profile.json')))
  })

  it('rules.md itself: the new Profile gets the text, also of a file the move takes away', async (context) => {
    needsLinks(context)
    rmSync(profile('rules.md'))
    link('rules.md', join('..', 'README.md'))
    link('again.md', 'rules.md')
    const text = read(profile('rules.md'))
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(linkOf(moved('rules.md'))).toBe('not a link')
    expect(read(moved('rules.md')).split('\n')).toHaveLength(text.split('\n').length)
    expect(read(moved('again.md'))).toBe(read(moved('rules.md')))
  })

  it('that led nowhere before the move still leads nowhere, and does not stop it', async (context) => {
    needsLinks(context)
    link('gone.md', join('..', '..', '..', 'no-such-file.md'))
    link('gone-with-the-skill.md', join('..', '..', 'skills', 'ship-ticket', 'no-such-file.md'))
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(linkOf(moved('gone.md'))).toBe(join('..', '..', '..', '..', 'no-such-file.md'))
  })

  // epic-status goes in a step of its own, the last one.
  it.skipIf(!RELATIVE_LINKS).each(['ticket', 'epic-status'])('to a file the move takes away (%s): the move is refused before it asks, and nothing is written', async (name) => {
    link(join('bin', 'status'), join('..', '..', '..', 'bin', name))
    const before = treeOf(sandbox.root, everything)
    let asked = false
    const confirm = (): Promise<boolean> => {
      asked = true
      return Promise.resolve(true)
    }
    const result = await applyMigration(selection(plan()), applyOptions({ confirm }))
    expect(result).toEqual({
      outcome: 'refused',
      reason: `${join('profiles', 'worfy', 'bin', 'status')} is a link to ${join('bin', name)}, which the move takes away: it would lead nowhere. Keep that file, or remove or change the link`,
    })
    expect(asked).toBe(false)
    expect(treeOf(sandbox.root, everything)).toEqual(before)
    // The way out the text names.
    expect((await applyMigration(selection(plan(), (id) => (id === `file:${join('bin', name)}` ? 'keep' : undefined)), applyOptions())).outcome).toBe('done')
    expect(realpathSync(moved('bin', 'status'))).toBe(realpathSync(join(sandbox.claudeHome, 'bin', name)))
  })

  // The person's own link in ~/.claude is no part of the Harness: it is only a step on the way to a Harness file.
  it.skipIf(!RELATIVE_LINKS).each(['a file', 'itself a link into dotfiles'])('to a link of the person to a file the move takes away (%s): refused as well', async (kind) => {
    if (kind !== 'a file') stow('bin', 'ticket')
    symlinkSync(join('bin', 'ticket'), join(sandbox.claudeHome, 'my-ticket'))
    link('status', join('..', '..', 'my-ticket'))
    const before = treeOf(sandbox.root, everything)
    expect(await applyMigration(selection(plan()), applyOptions())).toEqual({
      outcome: 'refused',
      reason: `${join('profiles', 'worfy', 'status')} is a link to ${join('bin', 'ticket')}, which the move takes away: it would lead nowhere. Keep that file, or remove or change the link`,
    })
    expect(treeOf(sandbox.root, everything)).toEqual(before)
    expect((await applyMigration(selection(plan(), (id) => (id === `file:${join('bin', 'ticket')}` ? 'keep' : undefined)), applyOptions())).outcome).toBe('done')
    expect(realpathSync(moved('status'))).toBe(realpathSync(join(sandbox.claudeHome, 'bin', 'ticket')))
  })

  it('to a link outside that leads back into a Profile: leads to the new place', async (context) => {
    needsLinks(context)
    writeFileSync(profile('kept.md'), 'kept\n')
    mkdirSync(join(sandbox.home, 'dotfiles'))
    symlinkSync(profile(), join(sandbox.home, 'dotfiles', 'current'), 'dir')
    symlinkSync(profile('kept.md'), join(sandbox.home, 'dotfiles', 'kept.md'))
    link('by-folder.md', join('..', '..', '..', 'dotfiles', 'current', 'kept.md'))
    link('by-file.md', join('..', '..', '..', 'dotfiles', 'kept.md'))
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect([linkOf(moved('by-folder.md')), linkOf(moved('by-file.md'))]).toEqual(['kept.md', 'kept.md'])
    expect([read(moved('by-folder.md')), read(moved('by-file.md'))]).toEqual(['kept\n', 'kept\n'])
  })

  it('that names a moved Profile in another letter case leads to the new place', async (context) => {
    needsLinks(context)
    context.skip(!existsSync(join(sandbox.claudeHome, 'PROFILES')), 'the file system tells case apart: another case is another folder')
    link('mine.md', join(sandbox.claudeHome, 'Profiles', 'worfy', 'rules.md'))
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(realpathSync(moved('mine.md'))).toBe(realpathSync(moved('rules.md')))
  })

  it('that names a file the move takes away in another letter case: the move is refused', async (context) => {
    needsLinks(context)
    context.skip(!existsSync(join(sandbox.claudeHome, 'PROFILES')), 'the file system tells case apart: another case is another folder')
    link('status', join(sandbox.claudeHome, 'Bin', 'ticket'))
    const result = await applyMigration(selection(plan()), applyOptions())
    expect(result.outcome === 'refused' ? result.reason : result.outcome).toContain(`is a link to ${join('bin', 'ticket')}, which the move takes away`)
  })

  it('the Gate registry kept in a folder of dotfiles as a relative link leads there from its new place', async (context) => {
    needsLinks(context)
    stow('gate', 'config.json')
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(realpathSync(join(sandbox.harnessHome, 'gate', 'config.json'))).toBe(realpathSync(join(sandbox.home, 'dotfiles', 'gate', 'config.json')))
  })
})

describe('~/.claude itself is a link', () => {
  /** ~/.claude becomes a link to a folder of another name; on Windows a junction. */
  function linkClaudeHome(): string {
    const real = join(sandbox.home, 'dotfiles-claude')
    renameSync(sandbox.claudeHome, real)
    symlinkSync(real, sandbox.claudeHome, process.platform === 'win32' ? 'junction' : 'dir')
    return real
  }

  it('the move starts, writes what the form showed, works in the real folder, and restore.mjs undoes it', async () => {
    const real = linkClaudeHome()
    const before = treeOf(real)
    const view = plan()
    const result = await applyMigration(selection(view), applyOptions())
    expect(result).toMatchObject({ outcome: 'done', backupDir: join(realpathSync(real), 'worfy-harness', 'backup-2026-10-08-10-20-30') })
    expect(lstatSync(sandbox.claudeHome).isSymbolicLink()).toBe(true)
    expect(hookCommands(join(real, 'settings.json'))).toEqual(['$HOME/.claude/bin/notify-mcp --hello'])
    expect(existsSync(join(real, 'hooks', 'stop.sh'))).toBe(false)
    // The Profiles hold the text of the form's diff: a path spelled through the link is rewritten too.
    for (const profile of view.profiles) {
      for (const file of profile.files) {
        const name = file.path.endsWith('rules.md') ? 'rules.md' : 'profile.json'
        expect(read(join(real, 'worfy-harness', 'projects', profile.name, name)), `${profile.name}/${name}`).toBe(file.after)
      }
    }
    expect(restore().status).toBe(0)
    expect(lstatSync(sandbox.claudeHome).isSymbolicLink()).toBe(true)
    expect(treeOf(real)).toEqual(before)
  })

  it('a link of a Profile that names it, by the link or by the real folder, leads to the new place', async (context) => {
    needsLinks(context)
    const real = linkClaudeHome()
    const old = join(real, 'profiles', 'worfy')
    symlinkSync(join(sandbox.claudeHome, 'profiles', 'worfy', 'rules.md'), join(old, 'by-link.md'))
    symlinkSync(join(realpathSync(real), 'profiles', 'worfy', 'rules.md'), join(old, 'by-folder.md'))
    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    const now = join(realpathSync(real), 'worfy-harness', 'projects', 'worfy')
    expect([realpathSync(join(now, 'by-link.md')), realpathSync(join(now, 'by-folder.md'))]).toEqual([join(now, 'rules.md'), join(now, 'rules.md')])
  })

  it('a hook that names the real folder has its row, and goes with its file', async () => {
    const real = linkClaudeHome()
    const settings = join(real, 'settings.json')
    const command = `bash ${JSON.stringify(join(realpathSync.native(real), 'hooks', 'stop.sh').replaceAll('\\', '/'))}`
    writeFileSync(settings, read(settings).replace(JSON.stringify('$HOME/.claude/hooks/stop.sh'), () => JSON.stringify(command)))
    expect(hookCommands(settings)).toContain(command)
    const view = plan()
    expect(view.rows.find((row) => row.label === command)?.choices).toEqual(['remove', 'keep'])
    expect((await applyMigration(selection(view), applyOptions())).outcome).toBe('done')
    expect(hookCommands(settings)).not.toContain(command)
  })

  it('a command that cannot be read and names the real folder: the move is refused', async () => {
    const real = linkClaudeHome()
    const settings = join(real, 'settings.json')
    const command = `env bash '${join(realpathSync.native(real), 'hooks', 'stop.sh')}'`
    writeFileSync(settings, read(settings).replace(JSON.stringify('$HOME/.claude/hooks/stop.sh'), () => JSON.stringify(command)))
    const result = await applyMigration(selection(plan()), applyOptions())
    expect(result.outcome === 'refused' ? result.reason : result.outcome).toContain(`runs ${join('hooks', 'stop.sh')}, which would be removed`)
  })

  it('a qmd record of .claude.json that names the real folder belongs to the qmd row', async () => {
    const real = linkClaudeHome()
    const claudeJson = join(real, '.claude.json')
    const json = readJson(claudeJson) as { mcpServers: Record<string, unknown> }
    json.mcpServers.qmd = { command: join(realpathSync.native(real), 'bin', 'qmd-mcp') }
    writeFileSync(claudeJson, JSON.stringify(json))
    const view = plan()
    expect(view.rows.find((row) => row.id === 'qmd')?.detail).toContain('mcpServers.qmd in ')
    expect((await applyMigration(selection(view), applyOptions())).outcome).toBe('done')
    expect(Object.keys((readJson(claudeJson) as typeof json).mcpServers)).not.toContain('qmd')
  })

  it('a Harness folder inside it that leads outside is still refused, and nothing is written', async () => {
    const real = linkClaudeHome()
    const outside = join(sandbox.root, 'outside-hooks')
    renameSync(join(real, 'hooks'), outside)
    symlinkSync(outside, join(real, 'hooks'), process.platform === 'win32' ? 'junction' : 'dir')
    const before = treeOf(sandbox.root, everything)
    const result = await applyMigration(selection(plan()), applyOptions())
    expect(result.outcome === 'refused' ? result.reason : result.outcome).toMatch(/^refusing hooks[\\/].+: its folder leads outside/)
    expect(treeOf(sandbox.root, everything)).toEqual(before)
  })
})
