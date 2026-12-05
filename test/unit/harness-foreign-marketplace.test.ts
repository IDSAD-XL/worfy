// worfy-harness-standalone ticket 06: a Harness installed by hand — from GitHub (ADR-0122) or from a
// clone — carries the commit's SHA as its version, not a build version, and that is not a broken
// install: the Harness row of First run is ok and offers Replace, and worfy names where it came from.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { harnessCheck } from '../../src/main/first-run/checks'
import { foreignSourceOf } from '../../src/main/harness/install'
import type { HarnessState, HarnessStatus } from '../../src/shared/ipc/harness'
import { removeTestTree } from '../remove'

const BUILD = '0.4.0+abc1234'
const SHA = '0123456789ab'
const PLUGIN_DIR = '/home/someone/.claude/worfy-harness/plugin'
const status = (state: HarnessState, canInstall = true): HarnessStatus => ({ state, bundledVersion: BUILD, canInstall, pluginDir: PLUGIN_DIR, dependencies: [] })
const row = (state: HarnessState, canInstall = true) => harnessCheck({ harness: () => Promise.resolve(status(state, canInstall)) })

describe('the Harness row of a Harness installed by hand', () => {
  it('the SHA of the GitHub channel is ok, not a failed or broken install, and the row offers Replace', async () => {
    const answer = await row({ kind: 'installed', version: SHA, enabled: true, source: 'GitHub IDSAD-XL/worfy' })
    expect(answer.status).toBe('ok')
    expect(answer.detail).toBe(`${SHA} from GitHub IDSAD-XL/worfy`)
    expect(answer.actions).toEqual([{ id: 'harness-install', label: 'Replace' }])
    expect(answer.hint).toContain('Keep it as it is')
  })

  it('a dev run names the source and offers no Replace', async () => {
    const answer = await row({ kind: 'installed', version: SHA, enabled: true, source: 'GitHub IDSAD-XL/worfy' }, false)
    expect(answer.status).toBe('ok')
    expect(answer.actions).toEqual([])
  })

  it('disabled in Claude Code is the same warning as for worfy\'s own install, with the source named', async () => {
    const answer = await row({ kind: 'installed', version: SHA, enabled: false, source: 'GitHub IDSAD-XL/worfy' })
    expect(answer.status).toBe('warn')
    expect(answer.detail).toBe(`${SHA} from GitHub IDSAD-XL/worfy, disabled`)
  })

  it('only the marketplace added by hand: not installed, naming the source, with the command to install from it and Replace', async () => {
    const answer = await row({ kind: 'not-installed', source: 'GitHub IDSAD-XL/worfy' })
    expect(answer).toMatchObject({ status: 'fail', detail: 'not installed, the marketplace from GitHub IDSAD-XL/worfy', command: 'claude plugin install worfy@worfy-harness --scope user', actions: [{ id: 'harness-install', label: 'Replace' }] })
    expect(answer.hint).toContain(`Replace puts the Harness of this build (${BUILD}) in its place`)
  })

  it('worfy\'s own install keeps its row: the version alone', async () => {
    const answer = await row({ kind: 'installed', version: BUILD, enabled: true })
    expect(answer).toMatchObject({ status: 'ok', detail: BUILD, actions: [] })
  })
})

describe('foreignSourceOf: where `worfy-harness` comes from when it is not worfy\'s copy', () => {
  it('worfy\'s own copy is not foreign', () => {
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: PLUGIN_DIR }, PLUGIN_DIR, 'darwin')).toBeNull()
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: `${PLUGIN_DIR}/` }, PLUGIN_DIR, 'darwin')).toBeNull()
  })

  it('on Windows the same folder in another case is worfy\'s own; elsewhere it is another folder', () => {
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: 'D:\\Data\\Worfy-Harness\\plugin' }, 'd:\\data\\worfy-harness\\plugin', 'win32')).toBeNull()
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: '/Srv/worfy/plugin' }, '/srv/worfy/plugin', 'linux')).toBe('the folder /Srv/worfy/plugin')
  })

  it('a link to worfy\'s copy is worfy\'s copy: the real paths are compared', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-foreign-source-')))
    try {
      const plugin = join(root, 'plugin')
      mkdirSync(plugin)
      const link = join(root, 'link')
      symlinkSync(plugin, link, process.platform === 'win32' ? 'junction' : 'dir')
      expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: link }, plugin)).toBeNull()
      expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: root }, plugin)).toBe(`the folder ${root}`)
    } finally {
      removeTestTree(root)
    }
  })

  it('names each other source as Claude Code lists it', () => {
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'github', repo: 'IDSAD-XL/worfy' }, PLUGIN_DIR, 'darwin')).toBe('GitHub IDSAD-XL/worfy')
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'directory', path: '/src/worfy' }, PLUGIN_DIR, 'darwin')).toBe('the folder /src/worfy')
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'git', url: 'https://example.invalid/worfy.git' }, PLUGIN_DIR, 'darwin')).toBe('https://example.invalid/worfy.git')
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'url', url: 'https://example.invalid/marketplace.json' }, PLUGIN_DIR, 'darwin')).toBe('https://example.invalid/marketplace.json')
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'file', path: '/src/marketplace.json' }, PLUGIN_DIR, 'darwin')).toBe('the file /src/marketplace.json')
    expect(foreignSourceOf({ name: 'worfy-harness', source: 'settings' }, PLUGIN_DIR, 'darwin')).toBe('a settings source')
    expect(foreignSourceOf({ name: 'worfy-harness' }, PLUGIN_DIR, 'darwin')).toBe('a source Claude Code does not name')
  })
})
