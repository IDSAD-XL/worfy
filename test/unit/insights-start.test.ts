// The start of the daily Report (src/main/insights/index.ts) and the names it hides (names.ts), worfy-insights ticket 02:
// nothing without the address of a server, nothing over the network, and a name that could not be read stops the texts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppLogRecord } from '../../src/main/diagnostics/app-log'
import { Cleaner } from '../../src/main/insights/clean'
import { collectInsights, connectorNames, insightsEnabled, startInsights } from '../../src/main/insights'
import { countUse } from '../../src/main/insights/usage/count'
import { KnownNames, readNames, readNamesNow, remoteNames, type NameSources } from '../../src/main/insights/names'
import { ProjectStore, runGit } from '../../src/main/projects/store'
import { listConnectors } from '../../src/main/vendors/claude/connector-check'
import { habitsAdd } from '../../src/shared/ipc/habits'
import { MAC } from '../insights-people'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const heard = vi.hoisted(() => ({ root: '', log: 0, journal: 0, jira: [] as string[], say: undefined as ((record: AppLogRecord) => void) | undefined, projects: undefined as ProjectStore | undefined }))
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.4.0+2f35685', getAppPath: () => '/app', getPath: () => heard.root, on: () => undefined } }))
vi.mock('../../src/main/storage/paths', async (original) => ({ ...(await original<object>()), dataRoot: () => heard.root, diagnosticsDir: () => join(heard.root, 'diagnostics') }))
// Its folders come from the login shell of this computer.
vi.mock('../../src/main/storage/vendor-homes', async (original) => ({ ...(await original<object>()), claudeHomes: () => Promise.resolve([heard.root]), codexHomes: () => Promise.resolve([join(heard.root, 'no-codex')]) }))
vi.mock('../../src/main/projects/store', async (original) => ({ ...(await original<object>()), projectStore: () => heard.projects }))
vi.mock('../../src/main/assistant/sources/jira-sites-app', async (original) => ({ ...(await original<object>()), appJiraSites: () => ({ connectors: () => heard.jira }) }))
vi.mock('../../src/main/harness/bundled', async (original) => ({ ...(await original<object>()), bundledHarnessVersion: () => '0.4.0+2f35685' }))
vi.mock('../../src/main/diagnostics/app-log', async (original) => ({
  ...(await original<object>()),
  onAppLogRecord: (listener: (record: AppLogRecord) => void) => {
    heard.log += 1
    heard.say = listener
    return () => undefined
  },
}))
vi.mock('../../src/main/autopilot/journal', async (original) => ({
  ...(await original<object>()),
  onJournalLine: () => {
    heard.journal += 1
    return () => undefined
  },
}))

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-start-')))
  Object.assign(heard, { root, log: 0, journal: 0, jira: [], projects: new ProjectStore(root, runGit, () => Promise.resolve(null)) })
  // Electron's own; these tests run in its node, which has none.
  Object.assign(process, { getSystemVersion: () => '26.1' })
})
afterEach(() => {
  Reflect.deleteProperty(process, 'getSystemVersion')
  vi.unstubAllEnvs()
  vi.useRealTimers()
  removeTestTree(root)
})

describe('without the address of a server', () => {
  it.each([undefined, '', '   ', 'insights', 'file:///insights'])('nothing is subscribed to, no file and no timer is made: %j', (address) => {
    vi.useFakeTimers()
    vi.stubEnv('WORFY_INSIGHTS_URL', address)
    const stop = startInsights()
    expect({ log: heard.log, journal: heard.journal, timers: vi.getTimerCount() }).toEqual({ log: 0, journal: 0, timers: 0 })
    stop()
    expect(readdirSync(root)).toEqual([])
  })

  it('with one, the same start subscribes once to each and writes the count at the quit', () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    const stop = startInsights()
    expect(heard).toMatchObject({ log: 1, journal: 1 })
    stop()
    expect(JSON.parse(readFileSync(join(root, 'insights', 'day.json'), 'utf8'))).toMatchObject({ v: 1, days: [{ groups: [] }] })
  })

  it('and the name of a Project that was added and removed meanwhile is hidden', async () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    const stop = startInsights()
    const folder = join(root, 'Voigt Holding')
    execFileSync('git', ['init', '-q', folder], { stdio: 'pipe' })
    const projects = heard.projects!
    await projects.add(folder, { localOnly: true })
    const { id } = projects.list()[0]!
    projects.remove(id)
    expect(projects.list()).toEqual([])
    heard.say!({ at: Date.now(), build: '1', level: 'warn', label: 'layout', text: `[layout] the Layout of ${id} had unsaved changes` })
    stop()
    const written = readFileSync(join(root, 'insights', 'day.json'), 'utf8')
    expect(written).toContain('the Layout of <project> had unsaved changes')
    expect(written).not.toMatch(/voigt|holding/i)
  })

  it('and the connectors are hidden by the names Claude Code listed, and by those the Assistant keeps', async () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    const listed = 'claude.ai Voigt is failed Payroll'
    const kept = 'claude.ai Jira is failed Tamsin'
    heard.jira = [kept]
    const server = { name: listed, scope: 'claudeai', status: 'connected', config: { type: 'claudeai-proxy', url: 'https://mcp.example.com' } }
    const query = { close: () => undefined, mcpServerStatus: () => Promise.resolve([server]), [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) }
    await listConnectors(() => Promise.resolve(query as never), root, { timing: { settleMs: 1000, pollMs: 0 } })
    expect(connectorNames()).toEqual([listed, kept])
    const stop = startInsights()
    for (const name of [listed, kept]) heard.say!({ at: Date.now(), build: '1', level: 'warn', label: 'assistant', text: `[assistant] its connector ${name} is failed` })
    stop()
    const written = readFileSync(join(root, 'insights', 'day.json'), 'utf8')
    expect(written).toContain('claude.ai <other> is failed')
    expect(written).toContain('claude.ai <jira> is failed')
    expect(written).not.toMatch(/voigt|payroll|tamsin/i)
  })

  it.each([
    [true, '0.4.0+2f35685', 'https://insights.example.com', true],
    [true, '0.4.0+2f35685', 'http://localhost:8787', true],
    [true, '0.4.0+2f35685.dirty', 'https://insights.example.com', false],
    [true, '0.4.0+2f35685.dirty', 'http://localhost:8787', true],
    [false, '0.4.0', 'https://insights.example.com', false],
    [false, '0.4.0', 'https://localhost.example.com', false],
    [false, '0.4.0', 'http://127.0.0.1:8787', true],
  ])('packaged %j, version %s, %s: %j', (packaged, version, address, on) => {
    expect(insightsEnabled({ packaged, version }, { WORFY_INSIGHTS_URL: address })).toBe(on)
  })
})

describe('the count that is on', () => {
  it('hears both sources, and neither after its end', () => {
    const stops = [vi.fn(), vi.fn()]
    let ofJournal: ((line: never) => void) | undefined
    const stop = collectInsights(
      { folder: join(root, 'insights'), diagnostics: root, processGone: join(root, 'gone'), appFolder: '/app', app: () => ({ build: 1, version: '0.4.0+2f35685', platform: 'linux', osMajor: 1, arch: 'x64', vendors: [] }), names: () => Promise.resolve(MAC.names), namesNow: () => MAC.names },
      {
        onLogRecord: (listener) => {
          listener({ at: Date.now(), build: '1', level: 'error', label: 'update', text: '[update] it failed' })
          return stops[0]!
        },
        onJournalLine: (listener) => {
          ofJournal = listener
          return stops[1]!
        },
      },
    )
    const at = new Date().toISOString()
    ofJournal!({ kind: 'run-stopped', at, reason: 'turn-hung', message: 'Refund Oduya' } as never)
    ofJournal!({ kind: 'run-stopped', at, reason: 'user-stop', message: 'Refund Oduya' } as never)
    ofJournal!({ kind: 'run-started', at, reason: 'turn-hung' } as never)
    const habit = (): void => countUse(habitsAdd, {}, { habit: {} }, 'app://worfy/index.html')
    habit()
    stop()
    habit()
    expect(stops.map(({ mock }) => mock.calls.length)).toEqual([1, 1])
    const written = readFileSync(join(root, 'insights', 'day.json'), 'utf8')
    const { days } = JSON.parse(written) as { days: { groups: { label: string; count: number }[]; usage: object }[] }
    expect(days.map(({ usage }) => usage)).toEqual([{ habits: 1 }])
    expect(days.flatMap(({ groups }) => groups).map(({ label, count }) => [label, count]).sort()).toEqual([
      ['autopilot', 1],
      ['update', 1],
    ])
    expect(written).not.toMatch(/Refund|Oduya/)
  })

  it('has nothing to send with: no file of it names a way to the network', () => {
    for (const folder of ['src/main/insights', 'src/shared/insights']) {
      const names = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'))
      expect(names.length).toBeGreaterThan(1)
      for (const name of names) {
        const code = readFileSync(join(folder, name), 'utf8').replace(/^\s*\/\/.*$/gm, '')
        expect(code, `${folder}/${name}`).not.toMatch(/\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|from '(?:node:)?(?:https?|http2|net|tls|dgram|dns)(?:\/promises)?'|\bnet\b[^\n]*from 'electron'|from '(?:undici|ws)'/)
      }
    }
  })
})

describe('the names', () => {
  const git = (folder: string, ...args: string[]): void => void execFileSync('git', ['-C', folder, '-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' })
  function repository(...path: string[]): string {
    const folder = join(root, ...path)
    mkdirSync(folder, { recursive: true })
    execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', folder], { stdio: 'pipe' })
    git(folder, 'commit', '-q', '--allow-empty', '-m', 'first')
    return folder
  }
  const sources = (paths: string[], more: Partial<NameSources> = {}): NameSources => ({
    projects: () => paths.map((path, index) => ({ id: `Shown ${index}-1a2b3c4d`, name: `Shown ${index}`, path })),
    ownWords: (id) => [`word of ${id}`],
    epics: () => ['loyalty-cards'],
    machines: () => [{ name: 'Attic Tower', address: '192.0.2.7' }],
    home: join(root, 'user'),
    user: 'user',
    host: 'studio.example.com',
    folders: [root],
    ...more,
  })

  it('are read of a repository, of the repositories in a folder, and not of a folder that is none or is gone', async () => {
    const shop = repository('shop')
    git(shop, 'branch', 'winter-sale/02')
    git(shop, 'branch', 'fix/gift-cards')
    git(shop, 'update-ref', 'refs/remotes/origin/refund-flow', 'HEAD')
    git(shop, 'remote', 'add', 'origin', 'git@git.example.com:orchard-team/pear-shop.git')
    git(shop, 'config', 'user.name', 'Annika Oduya')
    const inside = repository('several', 'till')
    git(inside, 'branch', 'stock-count')
    mkdirSync(join(root, 'plain'))
    const from = sources([shop, join(root, 'several'), join(root, 'plain'), join(root, 'gone')])
    const names = await readNames(from)
    expect(names.names.branch).toEqual(expect.arrayContaining(['loyalty-cards', 'winter-sale/02', 'winter-sale', 'fix/gift-cards', 'gift-cards', 'refund-flow', 'stock-count']))
    expect(names.names.branch).not.toContain('fix')
    expect(names.names.project).toEqual(expect.arrayContaining(['Shown 0', 'Shown 0-1a2b3c4d', 'shop', 'pear-shop', 'several', 'till', 'plain', 'gone']))
    expect(names.names.user).toEqual(expect.arrayContaining(['user', 'Annika Oduya', 'Annika', 'Oduya', 'orchard-team']))
    expect(names.names.machine).toEqual(expect.arrayContaining(['studio.example.com', 'studio', 'git.example.com']))
    expect(names.ownWords).toContain('word of Shown 3-1a2b3c4d')
    expect(names.folders).toEqual(expect.arrayContaining([root, shop, inside]))
    // As long as this computer needs: six calls of git.
    expect(readNamesNow(from, 60_000)).toEqual(names)
  })

  it('that could not be read are an error, which names no Project', async () => {
    const shop = repository('shop')
    for (const answer of [
      { code: null, stdout: '', stderr: '' },
      { code: 128, stdout: '', stderr: "fatal: detected dubious ownership in repository at '/x/shop'" },
    ]) {
      await expect(readNames(sources([shop]), () => Promise.resolve(answer))).rejects.toThrow(/^git did not name the branches of a Project$/)
    }
    const lost = (): string[] => {
      throw new Error('the own words are lost')
    }
    await expect(readNames(sources([shop], { ownWords: lost }))).rejects.toThrow('lost')
    await expect(readNames(sources([shop], { connectors: lost }))).rejects.toThrow('lost')
    expect(() => readNamesNow(sources([shop], { ownWords: lost }), 60_000)).toThrow('lost')
  })

  it('are those of the Epics too whose workflow was not read, by their folders, and of the Linked machines', async () => {
    mkdirSync(join(root, 'plain', '.scratch', 'tamsin-bakery'), { recursive: true })
    const { names } = await readNames(sources([join(root, 'plain')], { user: 'Will Storm' }))
    expect(names.user).toEqual(expect.arrayContaining(['Will Storm', 'Storm']))
    expect(names.user).not.toContain('Will')
    expect(names.branch).toContain('tamsin-bakery')
    expect(names.machine).toEqual(expect.arrayContaining(['Attic Tower', '192.0.2.7']))
  })

  it('at the quit have a time: no folder is looked at after it', () => {
    expect(() => readNamesNow(sources([join(root, 'gone')]), 0)).toThrow(/^git did not name the branches in time$/)
  })

  it.skipIf(process.platform === 'win32')('at the quit do not wait for a git that does not listen', () => {
    const shop = repository('shop')
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin', 'git'), "#!/bin/sh\ntrap '' TERM\nexec sleep 20\n", { mode: 0o755 })
    vi.stubEnv('PATH', `${join(root, 'bin')}:${process.env.PATH}`)
    const start = performance.now()
    expect(() => readNamesNow(sources([shop]), 300)).toThrow('git did not name the branches')
    expect(performance.now() - start).toBeLessThan(ms(5_000))
  })

  it('once read are known until worfy quits: of a Project taken off, a deleted branch, a machine no longer linked', () => {
    const known = new KnownNames()
    known.addProject({ id: 'Tamsin Bakery-9f8e7d6c', name: 'Tamsin Bakery', path: '/work/bakery' })
    known.add(MAC.names)
    const none = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }
    const now = known.add(none)
    expect(now).toEqual({
      folders: ['/work/bakery', ...MAC.names.folders],
      names: { ...MAC.names.names, project: ['Tamsin Bakery-9f8e7d6c', 'Tamsin Bakery', 'bakery', ...MAC.names.names.project] },
      ownWords: MAC.names.ownWords,
      connectors: [],
    })
    expect(known.add({ ...none, connectors: ['claude.ai Voigt'] }).connectors).toEqual(['claude.ai Voigt'])
    expect(known.add(none).connectors).toEqual(['claude.ai Voigt'])
    expect(new Cleaner(now, '/app').clean(`${MAC.branch} of Tamsin Bakery is gone from ${MAC.otherComputer}`).text).toBe('<branch> of <project> is gone from <machine>')
  })

  it.each([
    ['git@git.example.com:team/shop.git', 'shop', ['team'], 'git.example.com'],
    ['https://x@git.example.com:8443/team/sub/shop', 'shop', ['team', 'sub'], 'git.example.com'],
    ['ssh://git@git.example.com/team/shop.git/', 'shop', ['team'], 'git.example.com'],
    ['C:\\repos\\shop.git', 'shop', [], null],
    ['../shop', 'shop', [], null],
  ])('of the remote %s', (url, own, owners, host) => {
    expect(remoteNames(url)).toEqual({ repository: own, owners, host })
  })
})
