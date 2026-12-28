// The start of the daily Report (src/main/insights/index.ts) and the names it hides (names.ts), worfy-insights ticket 02:
// nothing without the address of a server, nothing over the network, and a name that could not be read stops the texts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectInsights, insightsEnabled, startInsights } from '../../src/main/insights'
import { readNames, readNamesNow, remoteNames, type NameSources } from '../../src/main/insights/names'
import { MAC } from '../insights-people'
import { removeTestTree } from '../remove'

const heard = vi.hoisted(() => ({ root: '', log: 0, journal: 0 }))
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.4.0+2f35685', getAppPath: () => '/app', getPath: () => heard.root, on: () => undefined } }))
vi.mock('../../src/main/storage/paths', async (original) => ({ ...(await original<object>()), dataRoot: () => heard.root, diagnosticsDir: () => join(heard.root, 'diagnostics') }))
vi.mock('../../src/main/harness/bundled', async (original) => ({ ...(await original<object>()), bundledHarnessVersion: () => '0.4.0+2f35685' }))
vi.mock('../../src/main/diagnostics/app-log', async (original) => ({
  ...(await original<object>()),
  onAppLogRecord: () => {
    heard.log += 1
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
  Object.assign(heard, { root, log: 0, journal: 0 })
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
    stop()
    expect(stops.map(({ mock }) => mock.calls.length)).toEqual([1, 1])
    const written = readFileSync(join(root, 'insights', 'day.json'), 'utf8')
    const { days } = JSON.parse(written) as { days: { groups: { label: string; count: number }[] }[] }
    expect(days.flatMap(({ groups }) => groups).map(({ label, count }) => [label, count]).sort()).toEqual([
      ['autopilot', 1],
      ['update', 1],
    ])
    expect(written).not.toMatch(/Refund|Oduya/)
  })

  it('has nothing to send with: no file of it names a way to the network', () => {
    for (const folder of ['src/main/insights', 'src/shared/insights']) {
      for (const name of readdirSync(folder)) {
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
    expect(readNamesNow(from)).toEqual(names)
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
    expect(() => readNamesNow(sources([shop], { ownWords: lost }))).toThrow('lost')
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
