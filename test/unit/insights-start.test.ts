// The start of the daily Report (src/main/insights/index.ts) and the names it hides (names.ts), worfy-insights ticket 02:
// nothing without the address of a server, nothing over the network, and a name that could not be read stops the texts.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppLogRecord } from '../../src/main/diagnostics/app-log'
import { Cleaner } from '../../src/main/insights/clean'
import { appInsights, collectInsights, connectorNames, onInsightsChange, startInsights } from '../../src/main/insights'
import { findAddress, INSIGHTS_URL, insightsAddress } from '../../src/main/insights/address'
import { writeReport } from '../../src/main/insights/outbox'
import { countUse } from '../../src/main/insights/usage/count'
import { KnownNames, readNames, readNamesNow, remoteNames, type NameSources } from '../../src/main/insights/names'
import { ProjectStore, runGit } from '../../src/main/projects/store'
import { AppSettingsStore } from '../../src/main/settings/store'
import { listConnectors } from '../../src/main/vendors/claude/connector-check'
import { NOTICE_GROUPS } from '../../src/shared/insights/notice'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import { habitsAdd } from '../../src/shared/ipc/habits'
import { MAC } from '../insights-people'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const heard = vi.hoisted(() => ({ root: '', log: 0, journal: 0, jira: [] as string[], say: undefined as ((record: AppLogRecord) => void) | undefined, projects: undefined as ProjectStore | undefined, settings: undefined as AppSettingsStore | undefined, shell: {} as Record<string, string>, windows: [] as object[] }))
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.4.0+2f35685', getAppPath: () => '/app', getPath: () => heard.root, on: () => undefined }, BrowserWindow: { getAllWindows: () => heard.windows } }))
vi.mock('../../src/main/storage/paths', async (original) => ({ ...(await original<object>()), dataRoot: () => heard.root, diagnosticsDir: () => join(heard.root, 'diagnostics') }))
vi.mock('../../src/main/settings/store', async (original) => ({ ...(await original<object>()), appSettingsStore: () => heard.settings }))
// The login shell of this computer is not asked.
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: heard.shell }) }))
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
  Object.assign(heard, { root, log: 0, journal: 0, jira: [], projects: new ProjectStore(root, runGit, () => Promise.resolve(null)), settings: new AppSettingsStore(join(root, 'app-settings.json')), shell: {}, windows: [] })
  // Electron's own; these tests run in its node, which has none.
  Object.assign(process, { getSystemVersion: () => '26.1' })
})
afterEach(() => {
  Reflect.deleteProperty(process, 'getSystemVersion')
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  removeTestTree(root)
})

/** The person has seen the notice. */
function told(): void {
  mkdirSync(join(root, 'insights'))
  writeFileSync(join(root, 'insights', 'notice.json'), JSON.stringify({ v: 1, groups: NOTICE_GROUPS }))
}
const day = (): string => join(root, 'insights', 'day.json')

describe('without the address of a server', () => {
  it.each([undefined, '', '   ', 'insights', 'file:///insights', 'http://insights.example.com', 'https://user:key@insights.example.com'])('nothing is subscribed to, no file and no timer is made: %j', async (address) => {
    vi.useFakeTimers()
    vi.stubEnv('WORFY_INSIGHTS_URL', address)
    const changed = vi.fn()
    const deaf = onInsightsChange(changed)
    const stop = startInsights()
    await vi.advanceTimersByTimeAsync(0)
    deaf()
    expect(changed).not.toHaveBeenCalled()
    expect({ log: heard.log, journal: heard.journal, timers: vi.getTimerCount() }).toEqual({ log: 0, journal: 0, timers: 0 })
    stop()
    expect(readdirSync(root)).toEqual([])
  })

  it('the code has none yet: it comes in a pull request of its own', () => {
    expect(INSIGHTS_URL).toBe('')
  })

  it('with one, the same start subscribes once to each and writes the count at the quit', () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    told()
    const stop = startInsights()
    expect(heard).toMatchObject({ log: 1, journal: 1 })
    stop()
    expect(JSON.parse(readFileSync(join(root, 'insights', 'day.json'), 'utf8'))).toMatchObject({ v: 1, days: [{ groups: [] }] })
  })

  it('and one of the login shell alone is the same, a moment later; a quit before that starts nothing', async () => {
    heard.shell = { WORFY_INSIGHTS_URL: 'https://insights.example.com' }
    told()
    startInsights()()
    await new Promise((resolve) => setImmediate(resolve))
    expect(heard).toMatchObject({ log: 0, journal: 0 })
    const stop = startInsights()
    await vi.waitFor(() => expect(heard).toMatchObject({ log: 1, journal: 1 }), { timeout: ms(10_000) })
    stop()
  })

  it('and nothing is counted before the person was told, nor while the switch is off', () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    const untold = startInsights()
    untold()
    expect([heard.log, existsSync(join(root, 'insights'))]).toEqual([0, false])
    told()
    const states: boolean[] = []
    const deaf = onInsightsChange(({ on }) => states.push(on))
    const stop = startInsights()
    expect(heard.log).toBe(1)
    heard.settings!.set({ insights: false })
    // Another setting says nothing of this one.
    heard.settings!.set({ memoryIndicator: false })
    stop()
    expect(existsSync(day())).toBe(false)
    startInsights()()
    expect([heard.log, existsSync(day())]).toEqual([1, false])
    const again = startInsights()
    appInsights()!.turn(true)
    expect(heard.log).toBe(2)
    again()
    expect(existsSync(day())).toBe(true)
    deaf()
    expect([states.slice(0, 3), new Set(states.slice(3, -1)), states.at(-1)]).toEqual([[true, false, false], new Set([false]), true])
  })

  it.each<[string, () => void]>([
    ['cut off', () => writeFileSync(join(root, 'app-settings.json'), '{"insights":')],
    ['refused by the system', () => {
      rmSync(join(root, 'app-settings.json'))
      mkdirSync(join(root, 'app-settings.json'))
    }],
    ['put back as it was before', () => writeFileSync(join(root, 'app-settings.json'), '{"insights":true}')],
  ])('and the switch the person turned off stays off when the file of the settings is %s, until the person presses it', async (_name, spoil) => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    told()
    const stop = startInsights()
    appInsights()!.turn(false)
    expect(heard.settings!.get().insights).toBe(false)
    stop()
    spoil()
    heard.settings = new AppSettingsStore(join(root, 'app-settings.json'))
    expect(heard.settings.get().insights).not.toBe(false)
    const again = startInsights()
    expect([appInsights()!.state().on, appInsights()!.state().toTell, heard.log]).toEqual([false, false, 1])
    if (_name === 'refused by the system') {
      expect(() => appInsights()!.turn(true)).toThrow('the change was not saved')
      expect([appInsights()!.state().on, heard.log]).toEqual([false, 1])
      again()
      return
    }
    // Not by any other writer of the settings.
    heard.settings.set({ insights: true })
    expect([appInsights()!.state().on, heard.log]).toEqual([false, 1])
    appInsights()!.turn(true)
    expect([appInsights()!.state().on, heard.log]).toEqual([true, 2])
    again()
    startInsights()()
    expect(heard.log).toBe(3)
  })

  it('and which errors are fixed goes by the number of this build; each window hears of an answer of the server', async () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    // The build writes it into the bundle.
    vi.stubGlobal('__WORFY_BUILD_NUMBER__', 3541)
    const answer = { groups: [{ fingerprint: 'a1b2c3d4e5f60718', state: 'fixed', fixedIn: 3541, tellUsers: 'It works' }], diagnosis: 'off' }
    vi.stubGlobal('fetch', (address: string) => Promise.resolve(Response.json(address.endsWith('/register') ? { id: crypto.randomUUID(), token: 'b'.repeat(64) } : answer)))
    await import('../../src/main/ipc/insights')
    const sent: unknown[][] = []
    heard.windows = [{ isDestroyed: () => false, webContents: { id: 1, send: (...message: unknown[]) => sent.push(message) } }]
    told()
    writeFileSync(join(root, 'insights', 'fixed.json'), JSON.stringify({ v: 1, days: [], errors: [{ fingerprint: 'a1b2c3d4e5f60718', count: 2, lastBuild: 3490, lastDay: '2027-02-14', shown: null }] }))
    const none = { code: 0, tests: 0, docs: 0 }
    writeReport(join(root, 'insights', 'outbox'), { v: 1, id: crypto.randomUUID(), day: new Date().toISOString().slice(0, 10), app: { build: 3541, version: '0.4.0+2f35685', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: [] }, errors: [], unlabelled: 0, usage: {}, code: { added: none, deleted: none, branches: 0, tickets: 0 } }, Date.now())
    const stop = startInsights()
    expect(appInsights()!.fixed()).toBeNull()
    await appInsights()!.send()
    expect(appInsights()!.fixed()?.lines).toEqual(['Fixed: It works. You hit this 2 times.'])
    expect(sent.filter(([channel]) => channel === `${IPC_CHANNEL_PREFIX}insights.fixedChanged`)).toHaveLength(1)
    stop()
  })

  it('and a refusal made anywhere else than at the switch is kept the same', () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    told()
    const stop = startInsights()
    heard.settings!.set({ insights: false })
    stop()
    heard.settings = new AppSettingsStore(join(root, 'none.json'))
    startInsights()()
    expect(heard.log).toBe(1)
  })

  it('and the name of a Project that was added and removed meanwhile is hidden', async () => {
    vi.stubEnv('WORFY_INSIGHTS_URL', 'https://insights.example.com')
    told()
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
    told()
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
    // No commit in its version: nobody can say which code it is.
    [true, '0.4.0', 'https://insights.example.com', false],
    [true, '0.4.0', 'http://localhost:8787', true],
    [false, '0.4.0', 'https://insights.example.com', false],
    [false, '0.4.0', 'https://localhost.example.com', false],
    [false, '0.4.0', 'http://127.0.0.1:8787', true],
    [true, '0.4.0+2f35685', 'http://insights.example.com', false],
    [true, '0.4.0+2f35685', 'http://localhost.example.com', false],
  ])('packaged %j, version %s, %s: %j', (packaged, version, address, on) => {
    expect(insightsAddress({ packaged, version }, address)?.href).toBe(on ? new URL(address).href : undefined)
  })

  it('the address in the code comes first, then the environment of worfy, then the login shell', async () => {
    const build = { packaged: true, version: '0.4.0+2f35685' }
    const shell = vi.fn(() => Promise.resolve({ WORFY_INSIGHTS_URL: 'https://shell.example.com' }))
    const env = { WORFY_INSIGHTS_URL: 'https://env.example.com' }
    expect(findAddress(build, env, shell, 'https://code.example.com')).toMatchObject({ hostname: 'code.example.com' })
    expect(findAddress(build, env, shell, '')).toMatchObject({ hostname: 'env.example.com' })
    expect(shell).not.toHaveBeenCalled()
    expect(await findAddress(build, {}, shell, '')).toMatchObject({ hostname: 'shell.example.com' })
    expect(await findAddress(build, {}, () => Promise.reject(new Error('no shell')), '')).toBeNull()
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
    stop(false)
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

  it('has nothing to send with: no file but send.ts names a way to the network, one that only downloads the public sources, and one that only asks for a week', () => {
    // The path that joins the two parts of a name differs on Windows.
    const download = join('diagnose', 'source.ts')
    const week = join('week', 'read.ts')
    for (const folder of ['src/main/insights', 'src/shared/insights']) {
      const names = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'))
      expect(names.length).toBeGreaterThan(1)
      for (const name of names) {
        if (name === 'send.ts') continue
        const code = readFileSync(join(folder, name), 'utf8').replace(/^\s*\/\/.*$/gm, '')
        if (name === download) {
          expect(code.match(/https?:[^\r\n]*/g)).toEqual(['https://codeload.github.com/${UPDATE_REPO}/tar.gz/${commit}`, { redirect: \'error\', signal: until })'])
          expect(code.match(/\bdoFetch\(/g)).toHaveLength(1)
          expect(code).not.toMatch(/\bfetch\(|method:|body:/)
          continue
        }
        if (name === week) {
          expect(code.match(/\bdoFetch\([^\r\n]*/g)).toEqual(["doFetch(endpoint(address, `/v1/week${week === null ? '' : `?week=${encodeURIComponent(week)}`}`), {"])
          expect(code).not.toMatch(/\bfetch\(|https?:|method:|body:/)
          continue
        }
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
    // The same of git itself: one such Project is enough, and it stays so until someone mends the file.
    const broken = repository('broken')
    writeFileSync(join(broken, '.git', 'config'), '[core\n')
    await expect(readNames(sources([shop, broken]))).rejects.toThrow(/^git did not name the branches of a Project$/)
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
