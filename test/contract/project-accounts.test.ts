// The Vendor account of a Project (worfy-accounts ticket 05; spec, owner's decisions 2, 7 and 14, advisor's decisions 8
// and 9): the field of its settings.json, the explicit binding of every Project to the first account once a Vendor gets
// its second, the change that stops the Project's running Sessions only after a confirmation that names them, the
// Autopilot run that is stopped first, and the Linked machine that changes it with Full access only. The Sessions are
// fakes: no Claude Code, no Codex. The Machine's accounts are fictional, of the domain example.com.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectAccountsHandlers } from '../../src/main/ipc/project-accounts'
import { createLinkIpc, LinkPeer, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { addMachineVendorAccount, ProjectAccounts, type LiveProjectSession } from '../../src/main/projects/accounts'
import { readProjectSettings, settingsPath, writeProjectSettings } from '../../src/main/projects/settings'
import { ScheduleStore } from '../../src/main/schedules/store'
import { VendorAccountStore } from '../../src/main/vendors/accounts-store'
import { defaultProjectSettings, projectVendorAccount } from '../../src/shared/projects/action-templates'
import { firstVendorAccountId } from '../../src/shared/vendors/account'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const ALPHA = 'alpha-0000000a'
const BETA = 'beta-0000000b'

let scratch: string
let store: VendorAccountStore
let projects: { id: string; name: string; path: string }[]
let live: LiveProjectSession[]
let closed: string[]
let autopilot: Set<string>
/** What happens while a confirmed Session stops: a Session or a run that starts meanwhile. */
let whileClosing: (() => void) | undefined
let peers: LinkPeer[]

const dataDir = (id: string): string => join(scratch, 'data', 'projects', id)
const projectPath = (id: string): string => join(scratch, id === ALPHA ? 'alpha' : 'beta')
const saved = (id: string): Record<string, unknown> => JSON.parse(readFileSync(settingsPath(dataDir(id)), 'utf8')) as Record<string, unknown>
const projectList = { list: () => projects, dataDir }

/** Every file under the data folder with its contents: what a change wrote, compared before and after. */
function dataFiles(): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else files[relative(join(scratch, 'data'), path)] = readFileSync(path, 'utf8')
    }
  }
  walk(join(scratch, 'data'))
  return files
}

function accounts(): ProjectAccounts {
  return new ProjectAccounts({
    projects: projectList,
    accounts: () => store.list(),
    sessions: async () => ({
      list: () => live.filter((session) => !closed.includes(session.sessionId)),
      close: async (sessionId) => {
        closed.push(sessionId)
        whileClosing?.()
      },
    }),
    autopilotRuns: async (projectId) => autopilot.has(projectId),
  })
}

/** Adds a second Claude account, «Work», naming the first «Personal». */
const addWork = (): string => addMachineVendorAccount(store, projectList, { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' }).id

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-project-accounts-')))
  projects = [
    { id: ALPHA, name: 'alpha', path: projectPath(ALPHA) },
    { id: BETA, name: 'beta', path: projectPath(BETA) },
  ]
  for (const project of projects) {
    mkdirSync(dataDir(project.id), { recursive: true })
    mkdirSync(join(project.path, '.claude', 'worktrees', '05'), { recursive: true })
    writeFileSync(settingsPath(dataDir(project.id)), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  }
  store = new VendorAccountStore(join(scratch, 'data', 'vendor-accounts.json'), { now: () => new Date('2026-12-08T10:00:00.000Z') })
  live = []
  closed = []
  autopilot = new Set()
  whileClosing = undefined
  peers = []
})

afterEach(async () => {
  for (const peer of peers.splice(0)) peer.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('the explicit binding to the first account', () => {
  it('the second account of a Vendor writes its first account into every Project of the Machine', () => {
    expect(saved(ALPHA)).not.toHaveProperty('vendorAccounts')
    addWork()
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
    expect(saved(BETA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('a Project that already names an account keeps it, and the other Vendor is not bound', () => {
    const work = addWork()
    // Beta moved to «Work» meanwhile; a third account binds nobody anew.
    writeFileSync(settingsPath(dataDir(BETA)), JSON.stringify({ ...saved(BETA), vendorAccounts: { claude: work } }))
    addMachineVendorAccount(store, projectList, { vendor: 'claude', label: 'Client', folder: '/Users/someone/.claude-client' })
    expect(saved(BETA).vendorAccounts).toEqual({ claude: work })
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('with one account of a Vendor nothing is written', () => {
    const before = dataFiles()
    expect(accounts().choices()).toEqual({
      vendors: [
        { vendor: 'claude', accounts: [{ id: firstVendorAccountId('claude'), label: null }] },
        { vendor: 'codex', accounts: [{ id: firstVendorAccountId('codex'), label: null }] },
      ],
    })
    expect(dataFiles()).toEqual(before)
  })
})

describe('the accounts "Add project" chose, written into a new Project', () => {
  const GAMMA = 'gamma-0000000c'

  beforeEach(() => {
    mkdirSync(dataDir(GAMMA), { recursive: true })
    writeFileSync(settingsPath(dataDir(GAMMA)), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
  })

  it('writes the chosen account', () => {
    const work = addWork()
    accounts().bindNew(GAMMA, { claude: work })
    expect(saved(GAMMA).vendorAccounts).toEqual({ claude: work })
  })

  it('an account removed after the check falls back to the first account of its Vendor, without a refusal', () => {
    addWork()
    // «Client» was checked by projects.add and removed before the Project got its settings.
    expect(() => accounts().bindNew(GAMMA, { claude: 'feedfacecafebeef' })).not.toThrow()
    expect(saved(GAMMA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })
})

describe('an old client', () => {
  it('a save without the field keeps it, and a save with another value does not change it', () => {
    const work = addWork()
    writeFileSync(settingsPath(dataDir(ALPHA)), JSON.stringify({ ...saved(ALPHA), vendorAccounts: { claude: work } }))
    const withoutField = { ...readProjectSettings(dataDir(ALPHA)) }
    delete withoutField.vendorAccounts
    writeProjectSettings(dataDir(ALPHA), { ...withoutField, actionTemplates: { ...withoutField.actionTemplates, shipTicket: 'ship {epic} {NN}' } })
    expect(saved(ALPHA)).toMatchObject({ vendorAccounts: { claude: work }, actionTemplates: { shipTicket: 'ship {epic} {NN}' } })
    writeProjectSettings(dataDir(ALPHA), { ...withoutField, vendorAccounts: { claude: firstVendorAccountId('claude') } })
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: work })
  })

  it('a Vendor this version does not know is left out on reading, the others stay', () => {
    writeFileSync(settingsPath(dataDir(ALPHA)), JSON.stringify({ ...saved(ALPHA), vendorAccounts: { claude: 'abcd1234', gemini: 'efgh5678' } }))
    expect(readProjectSettings(dataDir(ALPHA)).vendorAccounts).toEqual({ claude: 'abcd1234' })
  })

  it('an empty account id is left out on reading, and the Vendor falls back to its first account', () => {
    writeFileSync(settingsPath(dataDir(ALPHA)), JSON.stringify({ ...saved(ALPHA), vendorAccounts: { claude: '' } }))
    expect(readProjectSettings(dataDir(ALPHA)).vendorAccounts).not.toHaveProperty('claude')
    expect(projectVendorAccount(readProjectSettings(dataDir(ALPHA)), 'claude')).toBe(firstVendorAccountId('claude'))
  })
})

describe('changing the account of a Project', () => {
  let work: string

  beforeEach(() => {
    work = addWork()
    live = [
      { sessionId: 'orchestrator-a', cwd: projectPath(ALPHA), name: 'Orchestrator', vendor: 'claude' },
      { sessionId: 'worktree-a', cwd: join(projectPath(ALPHA), '.claude', 'worktrees', '05'), name: 'Session 1f2e3d4c', vendor: null },
      { sessionId: 'codex-a', cwd: projectPath(ALPHA), name: 'Codex Session 9a8b7c6d', vendor: 'codex' },
      { sessionId: 'orchestrator-b', cwd: projectPath(BETA), name: 'Orchestrator', vendor: 'claude' },
    ]
  })

  it('asks first, naming the running Sessions of the Project on that Vendor, and stops nothing', async () => {
    const before = dataFiles()
    const answer = await accounts().change(ALPHA, 'claude', work, [])
    expect(answer).toEqual({
      status: 'confirm',
      sessions: [
        { sessionId: 'orchestrator-a', name: 'Orchestrator' },
        { sessionId: 'worktree-a', name: 'Session 1f2e3d4c' },
      ],
    })
    expect(closed).toEqual([])
    expect(dataFiles()).toEqual(before)
  })

  it('after the confirmation it stops those Sessions, then writes the account', async () => {
    const answer = await accounts().change(ALPHA, 'claude', work, ['orchestrator-a', 'worktree-a'])
    expect(closed).toEqual(['orchestrator-a', 'worktree-a'])
    expect(answer).toMatchObject({ status: 'changed', settings: { vendorAccounts: { claude: work } } })
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: work })
    expect(saved(BETA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('a Session that started after the confirmation is named in a new one, and nothing stops', async () => {
    live.push({ sessionId: 'late-a', cwd: projectPath(ALPHA), name: 'Session 0a0b0c0d', vendor: 'claude' })
    const answer = await accounts().change(ALPHA, 'claude', work, ['orchestrator-a', 'worktree-a'])
    expect(answer).toMatchObject({ status: 'confirm', sessions: expect.arrayContaining([{ sessionId: 'late-a', name: 'Session 0a0b0c0d' }]) })
    expect(closed).toEqual([])
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('a Session that starts while the confirmed ones stop is named in a new confirmation, and the account stays', async () => {
    whileClosing = () => {
      if (!live.some((session) => session.sessionId === 'late-a')) live.push({ sessionId: 'late-a', cwd: projectPath(ALPHA), name: 'Session 0a0b0c0d', vendor: 'claude' })
    }
    const answer = await accounts().change(ALPHA, 'claude', work, ['orchestrator-a', 'worktree-a'])
    expect(answer).toEqual({ status: 'confirm', sessions: [{ sessionId: 'late-a', name: 'Session 0a0b0c0d' }] })
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('an Autopilot run that starts while the confirmed Sessions stop is offered to stop first, and the account stays', async () => {
    whileClosing = () => autopilot.add(ALPHA)
    expect(await accounts().change(ALPHA, 'claude', work, ['orchestrator-a', 'worktree-a'])).toEqual({ status: 'autopilot' })
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('with no running Session it changes at once', async () => {
    live = []
    expect(await accounts().change(ALPHA, 'claude', work, [])).toMatchObject({ status: 'changed' })
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: work })
  })

  it('while an Autopilot run goes on it offers to stop the run first, and changes nothing', async () => {
    autopilot.add(ALPHA)
    const before = dataFiles()
    expect(await accounts().change(ALPHA, 'claude', work, ['orchestrator-a', 'worktree-a'])).toEqual({ status: 'autopilot' })
    expect(closed).toEqual([])
    expect(dataFiles()).toEqual(before)
  })

  it('refuses an account that is not one of the Machine`s accounts of that Vendor', async () => {
    await expect(accounts().change(ALPHA, 'claude', 'feedfacecafebeef', [])).rejects.toThrow(/no claude account feedfacecafebeef/u)
    await expect(accounts().change(ALPHA, 'codex', work, [])).rejects.toThrow(/no codex account/u)
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: firstVendorAccountId('claude') })
  })

  it('leaves the consent of the Project`s Schedules as it is: only the Project`s settings.json changes', async () => {
    const schedules = new ScheduleStore(join(scratch, 'data', 'schedules'), { now: () => Date.parse('2026-12-08T10:00:00Z') })
    const schedule = schedules.create(
      {
        name: 'nightly-audit',
        projectId: ALPHA,
        vendor: 'claude',
        model: 'claude-opus-5-5',
        modelAlias: null,
        prompt: 'Audit the modules.',
        rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-12-01T07:40', timeZone: 'Europe/Berlin' },
        limits: 'global',
      },
      { kind: 'form' },
    )
    expect(schedules.stateOf(schedule)).toBe('Active')
    const before = dataFiles()
    await accounts().change(ALPHA, 'claude', work, ['orchestrator-a', 'worktree-a'])
    const after = dataFiles()
    const changed = Object.keys(after).filter((file) => after[file] !== before[file])
    expect(changed).toEqual([relative(join(scratch, 'data'), settingsPath(dataDir(ALPHA)))])
    expect(schedules.get(schedule.id).consent).toEqual(schedule.consent)
    expect(schedules.stateOf(schedules.get(schedule.id))).toBe('Active')
  })
})

/** A call from a Linked machine with access `level`, served by this Machine's handlers of the Project's account. */
async function linked(level: 'read' | 'all'): Promise<(channel: string, input?: unknown) => Promise<{ ok: boolean; value?: unknown; error?: string }>> {
  const module = projectAccountsHandlers({ accounts })
  const adapter = await createLinkIpc({ modules: { './project-accounts.ts': async () => module }, isLinked: () => true })
  const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
  peer.setAccess(level)
  peers.push(peer)
  return (channel, input) => adapter.call(peer, channel, input, 'Studio') as Promise<{ ok: boolean; value?: unknown; error?: string }>
}

describe('a Linked machine', () => {
  let work: string

  beforeEach(() => {
    work = addWork()
    live = [{ sessionId: 'orchestrator-a', cwd: projectPath(ALPHA), name: 'Orchestrator', vendor: 'claude' }]
  })

  it('with Read only sees the accounts to choose from, and its change is refused', async () => {
    const call = await linked('read')
    const choices = await call('projects.accounts.choices')
    expect(choices).toEqual({
      ok: true,
      value: {
        vendors: [
          {
            vendor: 'claude',
            accounts: [
              { id: firstVendorAccountId('claude'), label: 'Personal' },
              { id: work, label: 'Work' },
            ],
          },
          { vendor: 'codex', accounts: [{ id: firstVendorAccountId('codex'), label: null }] },
        ],
      },
    })
    // Labels only: who an account is signed in as stays on this Machine.
    store.setSignIn(work, { email: 'work@example.com', organization: 'Example Org' })
    expect(JSON.stringify(await call('projects.accounts.choices'))).not.toContain('example.com')
    const before = dataFiles()
    expect(await call('projects.accounts.set', { id: ALPHA, vendor: 'claude', accountId: work, stop: ['orchestrator-a'] })).toEqual({ ok: false, error: readOnlyRefusal('Studio') })
    expect(closed).toEqual([])
    expect(dataFiles()).toEqual(before)
  })

  it('with Full access changes it as on the Machine: the confirmation first, then the Sessions stop', async () => {
    const call = await linked('all')
    expect(await call('projects.accounts.set', { id: ALPHA, vendor: 'claude', accountId: work })).toEqual({
      ok: true,
      value: { status: 'confirm', sessions: [{ sessionId: 'orchestrator-a', name: 'Orchestrator' }] },
    })
    expect(closed).toEqual([])
    const changed = await call('projects.accounts.set', { id: ALPHA, vendor: 'claude', accountId: work, stop: ['orchestrator-a'] })
    expect(changed).toMatchObject({ ok: true, value: { status: 'changed', settings: { vendorAccounts: { claude: work } } } })
    expect(closed).toEqual(['orchestrator-a'])
    expect(saved(ALPHA).vendorAccounts).toEqual({ claude: work })
  })
})
