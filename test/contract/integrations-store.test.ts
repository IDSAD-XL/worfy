// The Integrations of a Machine and of its Projects (worfy-integrations ticket 03; ADR-0111): the list in
// <WORFY_DATA_DIR>/integrations/integrations.json with no secret in it, the secrets in integrations/secrets.json
// (0600 in a 0700 folder, as the link's secrets), the field `integrations` of a Project's settings.json, and the
// channels `integrations.*` as a Linked machine reaches them. Real folders, no Electron.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerModule } from '../../src/main/ipc/index'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { IntegrationStore, LabelTakenError, SECRETS_RETRY_MS } from '../../src/main/integrations/store'
import { createLinkIpc, LinkPeer, notOpenRefusal, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { readProjectIntegrations, readProjectSettings, settingsPath, writeProjectIntegrations, writeProjectSettings, writeProjectVendorAccounts } from '../../src/main/projects/settings'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { firstVendorAccount, type VendorAccount } from '../../src/shared/vendors/account'
import { removeTestTree } from '../remove'

// The module's default export subscribes to the app's quit (ticket 06): Electron's app, which a test has not.
vi.mock('electron', () => ({ app: { on: () => undefined } }))

/** The writes of secrets.json that reached its place, and how many of the next ones the system refuses. */
const disk = vi.hoisted(() => ({ writes: 0, refuse: 0 }))
vi.mock('node:fs', async (importOriginal) => {
  // The real file system; a secrets.json another program holds (an antivirus on Windows) is played by `disk.refuse`.
  const actual = await importOriginal<typeof import('node:fs')>()
  const renameSync = ((from, to) => {
    if (!String(to).endsWith('secrets.json')) return actual.renameSync(from, to)
    if (disk.refuse > 0) {
      disk.refuse -= 1
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
    }
    actual.renameSync(from, to)
    disk.writes += 1
  }) as typeof actual.renameSync
  return { ...actual, default: { ...actual, renameSync }, renameSync }
})

const SECRET = 'lin_api_THE-SECRET-VALUE-0123456789'
const REFRESH = 'refresh-THE-OTHER-SECRET-9876'
const ENV_SECRET = 'env-THIRD-SECRET-5555'

/** Every file under `dir` with its sha256, to tell that nothing in it changed. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    out[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return out
}

let root: string

beforeEach(() => {
  Object.assign(disk, { writes: 0, refuse: 0 })
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-')))
})

afterEach(() => {
  removeTestTree(root)
})

describe('the Machine store: integrations.json and secrets.json', () => {
  it('keeps the list without a secret and the secrets 0600 in a 0700 folder, under <id>:… keys', () => {
    const dir = join(root, 'integrations')
    const store = new IntegrationStore(dir)
    const linear = store.add({ service: 'linear', label: 'Linear — client A', auth: 'bearer' })
    const tool = store.add({
      service: 'custom',
      label: 'Local tool',
      auth: 'none',
      transport: { kind: 'stdio', command: 'my-mcp', args: ['--stdio'], env: { MODE: 'plain' }, secretEnv: ['API_KEY'] },
    })
    store.setSecret(linear.id, 'access', SECRET)
    store.setSecret(linear.id, 'refresh', REFRESH)
    store.setSecret(tool.id, 'env:API_KEY', ENV_SECRET)

    const list = readFileSync(join(dir, 'integrations.json'), 'utf8')
    for (const secret of [SECRET, REFRESH, ENV_SECRET]) expect(list).not.toContain(secret)
    expect(JSON.parse(list).integrations.map((entry: { label: string }) => entry.label)).toEqual(['Linear — client A', 'Local tool'])
    expect(linear.transport).toEqual({ kind: 'http', url: 'https://mcp.linear.app/mcp' })

    const secrets = JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')) as { secrets: Record<string, string> }
    expect(secrets.secrets).toEqual({ [`${linear.id}:access`]: SECRET, [`${linear.id}:refresh`]: REFRESH, [`${tool.id}:env:API_KEY`]: ENV_SECRET })
    // On Windows a file has no POSIX mode: the folder is the user's own AppData (link-pairing.test.ts does the same).
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, 'secrets.json')).mode & 0o777).toBe(0o600)
      expect(statSync(dir).mode & 0o777).toBe(0o700)
    }
    // A store read anew from the files answers the same.
    const again = new IntegrationStore(dir)
    expect(again.list()).toEqual(store.list())
    expect(again.hasSecret(linear.id, 'access')).toBe(true)
    expect(again.hasSecret(tool.id, 'access')).toBe(false)
  })

  it('keeps a label unique on the Machine, without case and spaces around', () => {
    const store = new IntegrationStore(join(root, 'integrations'))
    const first = store.add({ service: 'atlassian', label: 'Jira — client A', auth: 'oauth' })
    expect(() => store.add({ service: 'linear', label: '  jira — CLIENT a ', auth: 'bearer' })).toThrow(LabelTakenError)
    const second = store.add({ service: 'atlassian', label: 'Jira — client B', auth: 'oauth' })
    expect(() => store.rename(second.id, 'JIRA — client a')).toThrow(LabelTakenError)
    expect(store.rename(first.id, 'jira — client a').label).toBe('jira — client a')
    expect(store.list().map((entry) => entry.label)).toEqual(['jira — client a', 'Jira — client B'])
    expect(first.id).not.toBe(second.id)
  })

  it('refuses a service the catalogue lacks, a way to sign in the service does not take, and a secret variable it does not name', () => {
    const store = new IntegrationStore(join(root, 'integrations'))
    expect(() => store.add({ service: 'slack', label: 'Slack', auth: 'oauth' })).toThrow(/slack/)
    expect(() => store.add({ service: 'github', label: 'GitHub', auth: 'oauth' })).toThrow(/oauth/)
    expect(() => store.add({ service: 'custom', label: 'Custom', auth: 'none' })).toThrow(/address or a command/)
    const tool = store.add({ service: 'custom', label: 'Tool', auth: 'none', transport: { kind: 'stdio', command: 'x', args: [], env: {}, secretEnv: ['A'] } })
    expect(() => store.setSecret(tool.id, 'env:B', 'v')).toThrow(/B/)
    expect(() => store.setSecret('no-such-id', 'access', 'v')).toThrow(/no-such-id/)
    expect(store.list()).toHaveLength(1)
  })

  it('removes every secret of an Integration with it', () => {
    const dir = join(root, 'integrations')
    const store = new IntegrationStore(dir)
    const tool = store.add({ service: 'custom', label: 'Tool', auth: 'bearer', transport: { kind: 'stdio', command: 'x', args: [], env: {}, secretEnv: ['A'] } })
    const kept = store.add({ service: 'linear', label: 'Linear', auth: 'bearer' })
    for (const part of ['access', 'refresh', 'client', 'env:A'] as const) store.setSecret(tool.id, part, `${SECRET}-${part}`)
    store.setSecret(kept.id, 'access', 'kept-secret')
    store.remove(tool.id)
    expect(store.list().map((entry) => entry.id)).toEqual([kept.id])
    const secrets = JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')) as { secrets: Record<string, string> }
    expect(secrets.secrets).toEqual({ [`${kept.id}:access`]: 'kept-secret' })
  })

  it('survives a write cut short: a half-written temporary file changes nothing, and the next write goes through', () => {
    const dir = join(root, 'integrations')
    const store = new IntegrationStore(dir)
    const first = store.add({ service: 'linear', label: 'Linear', auth: 'bearer' })
    const before = readFileSync(join(dir, 'integrations.json'), 'utf8')
    // A crash between the write of the temporary file and its rename leaves this beside the list.
    writeFileSync(join(dir, `.integrations.json.${process.pid}.999.tmp`), '{"version":1,"integrations":[{"id":"half')
    const fresh = new IntegrationStore(dir)
    expect(fresh.list()).toEqual([first])
    expect(readFileSync(join(dir, 'integrations.json'), 'utf8')).toBe(before)
    fresh.add({ service: 'notion', label: 'Notion', auth: 'oauth' })
    expect(new IntegrationStore(dir).list().map((entry) => entry.label)).toEqual(['Linear', 'Notion'])
  })

  it('a secret that cannot be written leaves the list and the old secrets as they were, and the error names no secret', () => {
    const dir = join(root, 'integrations')
    const store = new IntegrationStore(dir)
    const linear = store.add({ service: 'linear', label: 'Linear', auth: 'bearer' })
    store.setSecret(linear.id, 'access', 'first-secret')
    const list = readFileSync(join(dir, 'integrations.json'), 'utf8')
    // A folder in the place of secrets.json: no system renames a file over it.
    unlinkSync(join(dir, 'secrets.json'))
    mkdirSync(join(dir, 'secrets.json'))
    let message = ''
    try {
      store.setSecret(linear.id, 'access', SECRET)
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toMatch(/secrets\.json/)
    expect(message).not.toContain(SECRET)
    expect(readFileSync(join(dir, 'integrations.json'), 'utf8')).toBe(list)
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})

// worfy-polish ticket 355.
describe('the whole set of secrets of one Integration', () => {
  let dir: string
  let store: IntegrationStore
  let id: string
  let other: string
  let clock: number

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    dir = join(root, 'integrations')
    clock = 0
    store = new IntegrationStore(dir, undefined, { now: () => clock, after: () => () => undefined })
    id = store.add({ service: 'linear', label: 'Linear', auth: 'oauth' }).id
    other = store.add({ service: 'notion', label: 'Notion', auth: 'oauth' }).id
    store.setSecret(other, 'access', 'other-access')
    for (const part of ['client', 'access', 'refresh'] as const) store.setSecret(id, part, `old-${part}`)
    disk.writes = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** The secrets in the file, without the `<id>:` of the Integration under test. */
  const inFile = (): Record<string, string> => {
    const kept = (JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')) as { secrets: Record<string, string> }).secrets
    return Object.fromEntries(Object.entries(kept).map(([key, value]) => [key.replace(`${id}:`, ''), value]))
  }
  const others = (): Record<string, string> => ({ [`${other}:access`]: 'other-access' })
  const old = { client: 'old-client', access: 'old-access', refresh: 'old-refresh' }

  it('is replaced in one write, a part not named goes, and another Integration’s secrets stay', () => {
    store.replaceSecrets(id, { client: 'old-client', access: 'new-access' })
    expect(disk.writes).toBe(1)
    expect(inFile()).toEqual({ ...others(), client: 'old-client', access: 'new-access' })
  })

  it('a refused write throws and changes nothing, a set held in memory neither', () => {
    disk.refuse = 1
    expect(() => store.replaceSecrets(id, { client: 'old-client', access: 'new-access' })).toThrow(/EPERM/u)
    expect(store.secret(id, 'access')).toBe('old-access')
    expect(inFile()).toEqual({ ...others(), ...old })
    disk.refuse = 2
    store.replaceOrHoldSecrets(id, { client: 'old-client', access: 'held-access' })
    expect(() => store.replaceSecrets(id, { client: 'old-client', access: 'new-access' })).toThrow(/EPERM/u)
    expect(store.secret(id, 'access')).toBe('held-access')
  })

  it('a refused write of a held set leaves the whole set before in the file, answers the new one, and a read a second after the last try writes it', () => {
    disk.refuse = 2
    store.replaceOrHoldSecrets(id, { client: 'old-client', access: 'new-access' })
    expect(inFile()).toEqual({ ...others(), ...old })
    // Within the second a read tries nothing.
    clock = SECRETS_RETRY_MS - 1
    expect(store.secret(id, 'access')).toBe('new-access')
    expect(disk.refuse).toBe(1)
    clock = SECRETS_RETRY_MS
    expect(store.secret(id, 'access')).toBe('new-access')
    expect(disk.refuse).toBe(0)
    expect(inFile()).toEqual({ ...others(), ...old })
    // The second counts from the last try.
    clock = 2 * SECRETS_RETRY_MS - 1
    expect(store.secret(id, 'refresh')).toBeUndefined()
    expect(disk.writes).toBe(0)
    clock = 2 * SECRETS_RETRY_MS
    expect(store.secret(id, 'refresh')).toBeUndefined()
    expect(disk.writes).toBe(1)
    expect(inFile()).toEqual({ ...others(), client: 'old-client', access: 'new-access' })
    // Written once: a further read writes nothing.
    expect(store.secret(id, 'access')).toBe('new-access')
    expect(disk.writes).toBe(1)
  })

  it('a secret set, or a set replaced, after a refused write is not put back by the retry', () => {
    disk.refuse = 1
    store.replaceOrHoldSecrets(id, { client: 'old-client', access: 'new-access', refresh: 'new-refresh' })
    store.setSecret(id, 'client', 'later-client')
    clock += SECRETS_RETRY_MS
    expect(store.secret(id, 'client')).toBe('later-client')
    expect(inFile()).toEqual({ ...others(), client: 'later-client', access: 'new-access', refresh: 'new-refresh' })

    disk.refuse = 1
    store.replaceOrHoldSecrets(id, { access: 'third-access' })
    store.replaceSecrets(id, { access: 'fourth-access' })
    clock += SECRETS_RETRY_MS
    expect(store.secret(id, 'access')).toBe('fourth-access')
    expect(inFile()).toEqual({ ...others(), access: 'fourth-access' })
  })

  it.each(['deleteSecrets', 'remove'] as const)('%s, in one write, takes the set in memory with it: no later read brings it back', (way) => {
    disk.refuse = 1
    store.replaceOrHoldSecrets(id, { client: 'old-client', access: 'new-access', refresh: 'new-refresh' })
    store[way](id)
    expect(disk.writes).toBe(1)
    clock += SECRETS_RETRY_MS
    for (const part of ['client', 'access', 'refresh'] as const) expect(store.secret(id, part)).toBeUndefined()
    expect(inFile()).toEqual(others())
  })

  it('a refused removal throws, keeps the Integration and its whole set in the file, and forgets the memory', () => {
    disk.refuse = 2
    store.replaceOrHoldSecrets(id, { client: 'old-client', access: 'new-access', refresh: 'new-refresh' })
    expect(() => store.remove(id)).toThrow(/EPERM/u)
    expect(store.get(id)?.label).toBe('Linear')
    expect(store.secret(id, 'access')).toBe('old-access')
    expect(inFile()).toEqual({ ...others(), ...old })
  })
})

// worfy-polish ticket 355: a quit soon after the refresh, with no read in between, must not leave the ended tokens.
describe('the timer of a set of secrets held in memory', () => {
  let store: IntegrationStore
  let id: string

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    store = new IntegrationStore(join(root, 'integrations'))
    id = store.add({ service: 'linear', label: 'Linear', auth: 'oauth' }).id
    store.setSecret(id, 'access', 'old-access')
    disk.writes = 0
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const inFile = (): string | undefined => (JSON.parse(readFileSync(join(root, 'integrations', 'secrets.json'), 'utf8')) as { secrets: Record<string, string> }).secrets[`${id}:access`]
  const hold = (): void => {
    disk.refuse = 1
    store.replaceOrHoldSecrets(id, { access: 'new-access' })
    expect(vi.getTimerCount()).toBe(1)
  }

  it('writes it a second later with no read, and does not keep worfy from quitting', () => {
    const timers = vi.spyOn(globalThis, 'setTimeout')
    hold()
    expect((timers.mock.results[0]?.value as NodeJS.Timeout).hasRef()).toBe(false)
    vi.advanceTimersByTime(SECRETS_RETRY_MS - 1)
    expect(inFile()).toBe('old-access')
    vi.advanceTimersByTime(1)
    expect(inFile()).toBe('new-access')
    expect([disk.writes, vi.getTimerCount()]).toEqual([1, 0])
  })

  it('refused again it sets no other timer: a read a second after that writes it', () => {
    hold()
    disk.refuse = 1
    vi.advanceTimersByTime(SECRETS_RETRY_MS)
    expect([disk.refuse, vi.getTimerCount()]).toEqual([0, 0])
    vi.advanceTimersByTime(SECRETS_RETRY_MS - 1)
    expect(store.secret(id, 'access')).toBe('new-access')
    expect(inFile()).toBe('old-access')
    vi.advanceTimersByTime(1)
    expect(store.secret(id, 'access')).toBe('new-access')
    expect(inFile()).toBe('new-access')
  })

  it('a second refused refresh has one timer, for its own set', () => {
    hold()
    disk.refuse = 1
    store.replaceOrHoldSecrets(id, { access: 'newer-access' })
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(SECRETS_RETRY_MS)
    expect(inFile()).toBe('newer-access')
    expect(disk.writes).toBe(1)
  })

  it.each([
    ['Sign out', () => store.deleteSecrets(id), undefined],
    ['Remove', () => store.remove(id), undefined],
    ['a new sign-in', () => store.replaceSecrets(id, { access: 'signed-in-access' }), 'signed-in-access'],
    ['a secret set', () => store.setSecret(id, 'access', 'set-access'), 'set-access'],
  ])('is cleared by %s', (_name, act, kept) => {
    hold()
    act()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2 * SECRETS_RETRY_MS)
    expect([inFile(), store.secret(id, 'access')]).toEqual([kept, kept])
  })

  it('is cleared by Sign out even when the disk refuses that too', () => {
    hold()
    disk.refuse = 1
    expect(() => store.deleteSecrets(id)).toThrow(/EPERM/u)
    vi.advanceTimersByTime(2 * SECRETS_RETRY_MS)
    expect(inFile()).toBe('old-access')
  })
})

describe('«On in» and «Accounts» in integrations.json (worfy-mcp-accounts ticket 01)', () => {
  it('a list written before the fields reads as «On in: projects» and All; setOnIn and setAccounts keep them, each Vendor`s line on its own', () => {
    const dir = join(root, 'integrations')
    const store = new IntegrationStore(dir)
    const id = store.add({ service: 'linear', label: 'Linear', auth: 'bearer' }).id
    const saved = JSON.parse(readFileSync(join(dir, 'integrations.json'), 'utf8')) as { integrations: Record<string, unknown>[] }
    expect(Object.keys(saved.integrations[0] ?? {})).not.toContain('onIn')
    expect(Object.keys(saved.integrations[0] ?? {})).not.toContain('accounts')
    expect(store.get(id)?.onIn).toBeUndefined()
    store.setOnIn(id, 'all')
    store.setAccounts(id, 'claude', ['work-0000a1b2', 'work-0000a1b2'])
    store.setAccounts(id, 'codex', [])
    const again = new IntegrationStore(dir).get(id)
    expect(again?.onIn).toBe('all')
    expect(again?.accounts).toEqual({ claude: ['work-0000a1b2'], codex: [] })
    store.setAccounts(id, 'claude', 'all')
    expect(new IntegrationStore(dir).get(id)?.accounts).toEqual({ claude: 'all', codex: [] })
  })
})

describe('the server names in integrations.json (worfy-polish ticket 329)', () => {
  let dir: string
  const file = (): { integrations: Record<string, unknown>[]; retiredNames?: string[]; earlierNamesUnknown?: boolean } => JSON.parse(readFileSync(join(dir, 'integrations.json'), 'utf8')) as ReturnType<typeof file>
  const names = (store: IntegrationStore): (string | undefined)[] => store.list().map((entry) => entry.serverName)
  const add = (store: IntegrationStore, label: string) => store.add({ service: 'atlassian', label, auth: 'oauth' })
  /** Writes the list as a worfy from before names kept it. */
  const forget = (): void => {
    const old = { version: 1, integrations: file().integrations }
    writeFileSync(join(dir, 'integrations.json'), JSON.stringify(old, (key, value: unknown) => (key === 'serverName' ? undefined : value)))
  }

  beforeEach(() => {
    dir = join(root, 'integrations')
  })

  it('a name is given once: the slug while it is free, a part of the id after it', () => {
    const store = new IntegrationStore(dir)
    const a = add(store, 'Jira — клиент А')
    const b = add(store, 'Jira — клиент Б')
    expect([a.serverName, b.serverName]).toEqual(['jira', `jira-${b.id.slice(0, 6)}`])
    store.setOnIn(b.id, 'all')
    store.setSignIn(a.id, { account: null, site: null, at: '2026-12-23T00:00:00.000Z' })
    expect(names(new IntegrationStore(dir))).toEqual([a.serverName, b.serverName])
    expect(add(store, 'worfy canvas').serverName).toMatch(/^worfy-canvas-[0-9a-f]{6}$/u)
  })

  it('a list from before names gets them on the first read and keeps them from read to read; a slug of two goes to neither', () => {
    const store = new IntegrationStore(dir)
    const a = add(store, 'Jira — клиент А')
    const linear = add(store, 'Linear')
    const b = add(store, 'Jira — клиент Б')
    forget()
    const given = [`jira-${a.id.slice(0, 6)}`, 'linear', `jira-${b.id.slice(0, 6)}`]
    expect(names(new IntegrationStore(dir))).toEqual(given)
    expect(file().integrations.map((entry) => entry.serverName)).toEqual(given)
    expect(file().retiredNames).toEqual(['jira', 'jira-2', 'jira-3', 'linear-2'])
    const written = readFileSync(join(dir, 'integrations.json'), 'utf8')
    expect(names(new IntegrationStore(dir))).toEqual(given)
    expect(readFileSync(join(dir, 'integrations.json'), 'utf8')).toBe(written)
    // Whoever leaves, the others keep theirs.
    new IntegrationStore(dir).remove(a.id)
    expect(new IntegrationStore(dir).list().map((entry) => [entry.id, entry.serverName])).toEqual([
      [linear.id, 'linear'],
      [b.id, given[2]],
    ])
    // Nor does a new label of a name either of the two may have had.
    const two = add(new IntegrationStore(dir), 'Jira 2')
    expect(two.serverName).toBe(`jira-2-${two.id.slice(0, 6)}`)
  })

  it('a removed Integration`s name goes to no other, not even one of the same label, in a store read anew too', () => {
    const store = new IntegrationStore(dir)
    const first = add(store, 'Jira')
    store.remove(first.id)
    const second = add(new IntegrationStore(dir), 'Jira')
    expect(second.serverName).toBe(`jira-${second.id.slice(0, 6)}`)
    store.remove(second.id)
    const third = add(store, 'Jira')
    expect(third.serverName).toBe(`jira-${third.id.slice(0, 6)}`)
    expect(file().retiredNames).toEqual(['jira', second.serverName])
  })

  it('Rename gives a free name of the new label, and the one before goes to nobody; a label of the same slug keeps it', () => {
    const store = new IntegrationStore(dir)
    const a = add(store, 'Jira')
    expect(store.rename(a.id, 'Jira — клиент А').serverName).toBe('jira')
    expect(store.rename(a.id, 'Tracker').serverName).toBe('tracker')
    const b = add(store, 'Jira')
    expect(b.serverName).toBe(`jira-${b.id.slice(0, 6)}`)
    expect(store.rename(b.id, 'Tracker 2').serverName).toBe('tracker-2')
    // Not back to the Integration itself either.
    expect(store.rename(a.id, 'Jira').serverName).toBe(`jira-${a.id.slice(0, 6)}`)
  })

  it('after a damaged list was set aside, a new Integration never gets a bare slug: the lost list may have given it', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = new IntegrationStore(dir)
    add(store, 'Jira')
    writeFileSync(join(dir, 'integrations.json'), '{"version":1,')
    expect(store.list()).toEqual([])
    expect(store.setAsideFile()).toMatch(/^integrations\.json\.unreadable-/u)
    const next = add(store, 'Jira')
    expect(next.serverName).toBe(`jira-${next.id.slice(0, 6)}`)
    vi.restoreAllMocks()
  })

  it('the file set aside deleted by hand: the names it gave stay unknown, in a store read anew and after other writes too', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = new IntegrationStore(dir)
    add(store, 'Jira')
    expect(file().earlierNamesUnknown).toBeUndefined()
    writeFileSync(join(dir, 'integrations.json'), '{"version":1,')
    const linear = add(store, 'Linear')
    unlinkSync(join(dir, store.setAsideFile() ?? 'none'))
    expect(store.setAsideFile()).toBeNull()
    const jira = add(new IntegrationStore(dir), 'Jira')
    expect(jira.serverName).toBe(`jira-${jira.id.slice(0, 6)}`)
    store.setOnIn(jira.id, 'all')
    expect(new IntegrationStore(dir).rename(linear.id, 'Tracker').serverName).toBe(`tracker-${linear.id.slice(0, 6)}`)
    vi.restoreAllMocks()
  })
})

describe('the field `integrations` of a Project settings.json', () => {
  it('reads an old settings.json without the field as an empty list, and a save of Project settings keeps the field', () => {
    const data = join(root, 'data', 'p1')
    mkdirSync(data, { recursive: true })
    writeFileSync(settingsPath(data), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
    expect(readProjectIntegrations(data)).toEqual([])
    writeProjectIntegrations(data, [{ id: 'abcd1234', enabled: true, tools: 'read-only', autopilot: false }])
    expect(readProjectIntegrations(data)).toEqual([{ id: 'abcd1234', enabled: true, tools: 'read-only', autopilot: false }])
    expect(JSON.parse(readFileSync(settingsPath(data), 'utf8')).integrations).toEqual([{ id: 'abcd1234', enabled: true, tools: 'read-only', autopilot: false }])
    // The dialog's Save does not send the field, and a Linked machine of an older build cannot: it stays.
    const dialog = { ...readProjectSettings(data, 'plugin'), terminalShell: 'powershell' as const, defaultVendor: 'codex' as const }
    delete dialog.integrations
    writeProjectSettings(data, dialog, 'plugin')
    expect(readProjectIntegrations(data)).toEqual([{ id: 'abcd1234', enabled: true, tools: 'read-only', autopilot: false }])
    expect(readProjectSettings(data, 'plugin').defaultVendor).toBe('codex')
    // An input that names the field does not write it either: only writeProjectIntegrations does.
    writeProjectSettings(data, { ...readProjectSettings(data, 'plugin'), integrations: [] }, 'plugin')
    expect(readProjectIntegrations(data)).toEqual([{ id: 'abcd1234', enabled: true, tools: 'read-only', autopilot: false }])
  })

  it('reads a broken field as an empty list and keeps the rest of the settings', () => {
    const data = join(root, 'data', 'p2')
    mkdirSync(data, { recursive: true })
    writeFileSync(settingsPath(data), `${JSON.stringify({ ...defaultProjectSettings('plugin'), defaultVendor: 'codex', integrations: [{ id: 'x' }] })}\n`)
    expect(readProjectIntegrations(data)).toEqual([])
    expect(readProjectSettings(data, 'plugin').defaultVendor).toBe('codex')
  })
})

/** The Vendor accounts of the bench's Machine: two of Claude, «Personal» the first, and Codex's first. */
const WORK = 'work-0000a1b2'
const VENDOR_ACCOUNTS: VendorAccount[] = [
  { ...firstVendorAccount('claude'), label: 'Personal' },
  { id: WORK, vendor: 'claude', label: 'Work', folder: '/accounts/work', signIn: null, addedAt: '2026-12-01T00:00:00.000Z' },
  firstVendorAccount('codex'),
]

interface Bench {
  module: HandlerModule
  store: IntegrationStore
  dataDir: (id: string) => string
  call: (channel: string, input: unknown) => Promise<unknown>
}

function bench(closed: (string | undefined)[] = [], onQuit?: (listener: () => void) => void): Bench {
  const store = new IntegrationStore(join(root, 'worfy-data', 'integrations'))
  const projects = [
    { id: 'p1', name: 'One' },
    { id: 'p2', name: 'Two' },
  ]
  const dataDir = (id: string): string => join(root, 'worfy-data', 'projects', id)
  for (const project of projects) {
    mkdirSync(dataDir(project.id), { recursive: true })
    writeFileSync(settingsPath(dataDir(project.id)), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  }
  // The token check of ticket 04 asks the service; these Integrations are on the catalogue's real addresses, so a
  // stand-in lets every token in and no request leaves the machine (test/contract/integrations-token-auth.test.ts
  // checks against a stub server).
  const module = integrationsHandlers({ store: () => store, projects: { list: () => projects, dataDir }, check: async () => ({ status: { state: 'signed-in' }, transient: false }),
    accounts: () => VENDOR_ACCOUNTS,
    closeConnections: async (id) => void closed.push(id),
    ...(onQuit === undefined ? {} : { onQuit }),
  })
  const call = async (channel: string, input: unknown): Promise<unknown> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    return handler.handle(handler.channel.input.parse(input), { event: {} as never })
  }
  return { module, store, dataDir, call }
}

describe('the channels integrations.*', () => {
  it('add enables the new Integration in its Project; another Project enables it with a tick; nothing outside the data folder changes', async () => {
    const repo = join(root, 'repo')
    const home = join(root, 'claude-home')
    mkdirSync(join(repo, '.git'), { recursive: true })
    writeFileSync(join(repo, '.mcp.json'), '{"mcpServers":{}}\n')
    mkdirSync(join(home, 'worfy-harness', 'projects', 'p'), { recursive: true })
    writeFileSync(join(home, 'worfy-harness', 'projects', 'p', 'profile.json'), '{"schema":2,"mcp":{"allowed":["qmd"]}}\n')
    writeFileSync(join(home, '.claude.json'), '{"mcpServers":{}}\n')
    const before = { repo: snapshot(repo), home: snapshot(home) }

    const { call, dataDir, store } = bench()
    const added = (await call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear — client A', auth: 'bearer' })) as { integration: { id: string } }
    const id = added.integration.id
    await call('integrations.setSecret', { id, part: 'access', value: SECRET })
    expect(readProjectIntegrations(dataDir('p1'))).toEqual([{ id, enabled: true, tools: 'all', autopilot: false }])
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([])

    await call('integrations.setEnabled', { projectId: 'p2', id, enabled: true })
    await call('integrations.setTools', { projectId: 'p2', id, tools: 'read-only' })
    await call('integrations.setAutopilot', { projectId: 'p2', id, autopilot: true })
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([{ id, enabled: true, tools: 'read-only', autopilot: true }])
    await call('integrations.rename', { projectId: 'p2', id, label: 'Linear — client B' })
    expect(store.get(id)?.label).toBe('Linear — client B')

    const listed = (await call('integrations.list', { projectId: 'p2' })) as { items: { integration: { id: string }; project: unknown }[] }
    expect(listed.items).toEqual([{ integration: store.get(id), project: { id, enabled: true, tools: 'read-only', autopilot: true }, blocked: [] }])
    expect(JSON.stringify(listed)).not.toContain(SECRET)
    expect(await call('integrations.status', { projectId: 'p2' })).toEqual({ statuses: [{ id, status: { state: 'signed-in' } }] })

    expect(snapshot(repo)).toEqual(before.repo)
    expect(snapshot(home)).toEqual(before.home)
  })

  it('a Project that does not use an Integration lists it unticked, and status says sign-in is needed without a token', async () => {
    const { call } = bench()
    const added = (await call('integrations.add', { projectId: 'p1', service: 'notion', label: 'Notion', auth: 'oauth' })) as { integration: { id: string } }
    const listed = (await call('integrations.list', { projectId: 'p2' })) as { items: { project: unknown }[] }
    expect(listed.items[0]?.project).toBeNull()
    expect(await call('integrations.status', { projectId: 'p1' })).toEqual({ statuses: [{ id: added.integration.id, status: { state: 'needs-sign-in' } }] })
  })

  it('remove of an Integration enabled in another Project needs the confirmation; with it, the Integration leaves every Project', async () => {
    const { call, dataDir, store } = bench()
    const added = (await call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear', auth: 'bearer' })) as { integration: { id: string } }
    const id = added.integration.id
    await call('integrations.setSecret', { id, part: 'access', value: SECRET })
    await call('integrations.setEnabled', { projectId: 'p2', id, enabled: true })

    expect(await call('integrations.remove', { projectId: 'p1', id })).toEqual({ status: 'confirm', projects: ['Two'] })
    expect(store.get(id)).toBeDefined()
    expect(store.hasSecret(id, 'access')).toBe(true)

    expect(await call('integrations.remove', { projectId: 'p1', id, confirmed: true })).toEqual({ status: 'removed' })
    expect(store.get(id)).toBeUndefined()
    expect(store.hasSecret(id, 'access')).toBe(false)
    expect(readProjectIntegrations(dataDir('p1'))).toEqual([])
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([])
  })

  it('remove of an Integration only its own Project uses goes without the confirmation; a disabled one elsewhere does not count', async () => {
    const { call } = bench()
    const added = (await call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear', auth: 'bearer' })) as { integration: { id: string } }
    const id = added.integration.id
    await call('integrations.setEnabled', { projectId: 'p2', id, enabled: false })
    expect(await call('integrations.remove', { projectId: 'p1', id })).toEqual({ status: 'removed' })
  })

  it('remove closes the proxy`s connection of the Integration, so a stdio server`s process ends with it (ticket 06)', async () => {
    const closed: (string | undefined)[] = []
    const { call } = bench(closed)
    const added = (await call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear', auth: 'bearer' })) as { integration: { id: string } }
    expect(closed).toEqual([])
    await call('integrations.remove', { projectId: 'p1', id: added.integration.id })
    expect(closed).toEqual([added.integration.id])
  })

  it('the app`s quit closes every connection of the proxy (ticket 06; src/main/quit-listeners.ts)', () => {
    const closed: (string | undefined)[] = []
    const listeners: (() => void)[] = []
    bench(closed, (listener) => void listeners.push(listener))
    expect(listeners).toHaveLength(1)
    listeners[0]?.()
    expect(closed).toEqual([undefined])
  })

  // worfy-mcp-accounts ticket 01: «On in» and «Accounts».
  it('«On in: all» puts the Integration in every Project, on, tools All, Autopilot off; «Off here» is that Project`s entry turned off', async () => {
    const { call, dataDir, store } = bench()
    const added = (await call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear', auth: 'bearer' })) as { integration: { id: string } }
    const id = added.integration.id
    await call('integrations.setSecret', { id, part: 'access', value: SECRET })
    expect(await call('integrations.setOnIn', { id, onIn: 'all' })).toEqual({ integration: { ...store.get(id), onIn: 'all' } })
    // p2 never touched it: listed on, with nothing written to its settings.json.
    const listed = (await call('integrations.list', { projectId: 'p2' })) as { items: { project: unknown }[] }
    expect(listed.items[0]?.project).toEqual({ id, enabled: true, tools: 'all', autopilot: false })
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([])
    expect(await call('integrations.status', { projectId: 'p2' })).toEqual({ statuses: [{ id, status: { state: 'signed-in' } }] })
    // Remove from p1 asks: p2 has it on.
    expect(await call('integrations.remove', { projectId: 'p1', id })).toEqual({ status: 'confirm', projects: ['Two'] })
    // «Off here» in p2.
    await call('integrations.setEnabled', { projectId: 'p2', id, enabled: false })
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([{ id, enabled: false, tools: 'all', autopilot: false }])
    const machine = (await call('integrations.machine', undefined)) as { items: { projects: unknown[] }[] }
    expect(machine.items[0]?.projects).toEqual([
      { id: 'p1', name: 'One', enabled: true },
      { id: 'p2', name: 'Two', enabled: false },
    ])
    // Off in p2 now: Remove from p1 asks nothing.
    expect(await call('integrations.remove', { projectId: 'p1', id })).toEqual({ status: 'removed' })
  })

  it('«Accounts» of a Vendor names that Vendor`s accounts; the list says which of the Project`s accounts it is not allowed for', async () => {
    const { call, dataDir, store } = bench()
    const added = (await call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear', auth: 'bearer' })) as { integration: { id: string } }
    const id = added.integration.id
    await call('integrations.setEnabled', { projectId: 'p2', id, enabled: true })
    writeProjectVendorAccounts(dataDir('p2'), { claude: WORK })
    await call('integrations.setAccounts', { projectId: 'p1', id, vendor: 'claude', accounts: [WORK] })
    await call('integrations.setAccounts', { id, vendor: 'codex', accounts: 'all' })
    expect(store.get(id)?.accounts).toEqual({ claude: [WORK], codex: 'all' })
    // p1 runs Claude under its first account, «Personal»; p2 under «Work».
    const inP1 = (await call('integrations.list', { projectId: 'p1' })) as { items: { blocked: unknown }[]; accounts: unknown }
    expect(inP1.items[0]?.blocked).toEqual([{ vendor: 'claude', account: 'Personal' }])
    expect(inP1.accounts).toEqual([
      { id: 'claude-first', vendor: 'claude', label: 'Personal' },
      { id: WORK, vendor: 'claude', label: 'Work' },
      { id: 'codex-first', vendor: 'codex', label: 'Default' },
    ])
    const inP2 = (await call('integrations.list', { projectId: 'p2' })) as { items: { blocked: unknown }[] }
    expect(inP2.items[0]?.blocked).toEqual([])
    // An account the Machine does not have, or another Vendor's, is refused and nothing changes.
    await expect(call('integrations.setAccounts', { id, vendor: 'claude', accounts: ['nobody-0000'] })).rejects.toThrow('no claude account nobody-0000')
    await expect(call('integrations.setAccounts', { id, vendor: 'codex', accounts: [WORK] })).rejects.toThrow(`no codex account ${WORK}`)
    expect(store.get(id)?.accounts).toEqual({ claude: [WORK], codex: 'all' })
  })
})

describe('the channels integrations.* from a Linked machine', () => {
  const peers: LinkPeer[] = []

  afterEach(() => {
    for (const peer of peers.splice(0)) peer.close()
  })

  async function linked(level: 'read' | 'all'): Promise<{ call: (channel: string, input: unknown) => Promise<unknown>; b: Bench; id: string }> {
    const b = bench()
    const added = (await b.call('integrations.add', { projectId: 'p1', service: 'linear', label: 'Linear', auth: 'bearer' })) as { integration: { id: string } }
    await b.call('integrations.setEnabled', { projectId: 'p2', id: added.integration.id, enabled: true })
    const adapter = await createLinkIpc({ modules: { './integrations.ts': async () => b.module }, isLinked: () => true })
    const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
    peer.setAccess(level)
    peers.push(peer)
    return { b, id: added.integration.id, call: (channel, input) => adapter.call(peer, channel, input, 'Studio') }
  }

  it('Read only: list and status answer, setEnabled is refused and changes nothing', async () => {
    const { call, b, id } = await linked('read')
    const listed = (await call('integrations.list', { projectId: 'p1' })) as { ok: boolean }
    expect(listed.ok).toBe(true)
    expect(((await call('integrations.status', { projectId: 'p1' })) as { ok: boolean }).ok).toBe(true)
    for (const [channel, input] of [
      ['integrations.setEnabled', { projectId: 'p1', id, enabled: false }],
      ['integrations.setTools', { projectId: 'p1', id, tools: 'read-only' }],
      ['integrations.setAutopilot', { projectId: 'p1', id, autopilot: true }],
      ['integrations.rename', { projectId: 'p1', id, label: 'Other' }],
    ] as const) {
      expect(await call(channel, input)).toEqual({ ok: false, error: readOnlyRefusal('Studio') })
    }
    expect(readProjectIntegrations(b.dataDir('p1'))).toEqual([{ id, enabled: true, tools: 'all', autopilot: false }])
    expect(b.store.get(id)?.label).toBe('Linear')
  })

  it('Full access: setEnabled goes through; add, setSecret and remove are never open — no secret crosses the link', async () => {
    const { call, b, id } = await linked('all')
    expect(await call('integrations.setEnabled', { projectId: 'p1', id, enabled: false })).toEqual({ ok: true, value: { project: { id, enabled: false, tools: 'all', autopilot: false } } })
    expect(readProjectIntegrations(b.dataDir('p1'))).toEqual([{ id, enabled: false, tools: 'all', autopilot: false }])
    for (const [channel, input] of [
      ['integrations.add', { projectId: 'p1', service: 'notion', label: 'Notion', auth: 'oauth' }],
      ['integrations.setSecret', { id, part: 'access', value: SECRET }],
      ['integrations.remove', { projectId: 'p1', id, confirmed: true }],
    ] as const) {
      expect(await call(channel, input)).toEqual({ ok: false, error: notOpenRefusal(channel) })
    }
    expect(b.store.list().map((entry) => entry.label)).toEqual(['Linear'])
    expect(b.store.hasSecret(id, 'access')).toBe(false)
  })
})
