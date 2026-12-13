// worfy-harness ticket 40: every window learns that the Harness changed, without a reload. Main sends
// `harness.changed` to every window after each install whose answer is `done` — from the toolbar's
// `harness.install` and from the first-run screen alike, as both call appInstaller().install — and
// `harnessMigration.changed` after a move of the old Harness whose answer is `done`. Over a mocked
// `electron` with two fake windows; the installer and the move are fakes with scripted answers, so
// nothing runs `claude` and nothing reaches the real ~/.claude (WORFY_CLAUDE_HOME is a temp folder).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerIpc, type ModuleLoader } from '../../src/main/ipc/index'
import { accessOf, IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { HarnessHooksTrust, HarnessStatus } from '../../src/shared/ipc/harness'
import type { MigrationResult } from '../../src/shared/ipc/harness-migration'
import { removeTestTree } from '../remove'

const env = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-harness-changed-')))
  // A sandbox: the installer may install (installOffered), and no path reaches the real ~/.claude.
  process.env.WORFY_CLAUDE_HOME = path.join(scratch, 'claude')
  process.env.WORFY_HARNESS_HOME = path.join(scratch, 'harness')
  process.env.WORFY_DATA_DIR = path.join(scratch, 'data')
  return { scratch }
})

afterAll(() => removeTestTree(env.scratch))

const electron = vi.hoisted(() => {
  const sent: { window: string; channel: string; payload: unknown }[] = []
  const windowOf = (window: string) => {
    const webContents = { send: (channel: string, payload: unknown) => sent.push({ window, channel, payload }) }
    return { isDestroyed: () => false, webContents }
  }
  const windows = [windowOf('first'), windowOf('second')]
  return { sent, windows }
})

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: {
    getAllWindows: () => electron.windows,
    fromWebContents: (webContents: unknown) => electron.windows.find((window) => window.webContents === webContents) ?? null,
  },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
}))

type InstallResult = { outcome: 'done' | 'declined' | 'nothing-to-do'; status: HarnessStatus }

/** The fake installer's script: the answer of the next run, and how many runs started. */
const installs = vi.hoisted(() => ({
  next: null as null | (() => Promise<unknown>),
  runs: 0,
  calls: 0,
  /** The answer of the next enable (worfy-polish ticket 167). */
  enable: null as null | (() => Promise<unknown>),
}))

vi.mock('../../src/main/harness/install', async (original) => {
  const actual = await original<typeof import('../../src/main/harness/install')>()
  /** As the real one: a second call while a run is going gets the same promise. */
  class FakeInstaller {
    private running: Promise<unknown> | null = null
    status(): Promise<unknown> {
      return Promise.reject(new Error('not read in this test'))
    }
    install(): Promise<unknown> {
      if (installs.next === null) return Promise.reject(new Error('no install scripted'))
      const next = installs.next
      installs.calls++
      this.running ??= (installs.runs++, next()).finally(() => {
        this.running = null
      })
      return this.running
    }
    enable(): Promise<unknown> {
      return installs.enable === null ? Promise.reject(new Error('no enable scripted')) : installs.enable()
    }
  }
  return { ...actual, HarnessInstaller: FakeInstaller }
})

const migration = vi.hoisted(() => ({ result: null as unknown, legacy: true as boolean | 'throws' }))

vi.mock('../../src/main/harness/migrate/apply', async (original) => ({
  ...(await original<typeof import('../../src/main/harness/migrate/apply')>()),
  applyMigration: () => Promise.resolve(migration.result),
}))

vi.mock('../../src/main/harness/migrate/plan', async (original) => ({
  ...(await original<typeof import('../../src/main/harness/migrate/plan')>()),
  hasLegacyHarness: () => {
    if (migration.legacy === 'throws') throw new Error("EACCES: permission denied, scandir '/sandbox/claude'")
    return migration.legacy
  },
}))

/**
 * The Harness-hooks part of the Codex driver while a test scripts it (mutation-2026-12-13-r7 ticket 02): the answer of
 * the default CODEX_HOME, and the answer of each account's CODEX_HOME by its folder. Null: the real driver, untouched.
 */
const codexHooks = vi.hoisted(() => ({
  part: null as null | { trust: HarnessHooksTrust; trustIn: Record<string, HarnessHooksTrust> },
  /** The folders trustIn was asked about, in order. */
  asked: [] as string[],
}))

vi.mock('../../src/main/vendors/registry', async (original) => {
  const actual = await original<typeof import('../../src/main/vendors/registry')>()
  return {
    ...actual,
    vendorDriver: (id: Parameters<typeof actual.vendorDriver>[0]) => {
      const driver = actual.vendorDriver(id)
      const part = codexHooks.part
      if (id !== 'codex' || part === null) return driver
      return {
        ...driver,
        harnessHooks: {
          refusal: 'the hooks of the Harness are not approved in Codex',
          trust: () => Promise.resolve(part.trust),
          trustIn: (home: string) => {
            codexHooks.asked.push(home)
            return Promise.resolve(part.trustIn[home] ?? 'unknown')
          },
        },
      }
    },
  }
})

const status = (kind: 'installed' | 'not-installed' | 'error'): HarnessStatus => ({
  state:
    kind === 'installed'
      ? { kind, version: '0.2.0+bbbbbbb', enabled: true }
      : kind === 'error'
        ? { kind, step: 'install', reason: 'claude plugin install worfy@worfy exited with 1' }
        : { kind },
  bundledVersion: '0.2.0+bbbbbbb',
  canInstall: true,
  pluginDir: '/sandbox/worfy-harness/plugin',
  dependencies: [],
})

const modules: Record<string, ModuleLoader> = {
  './harness.ts': () => import('../../src/main/ipc/harness').then((module) => module.default),
  './harness-migration.ts': () => import('../../src/main/ipc/harness-migration').then((module) => module.default),
}

/** The handlers as window `first` reaches them. */
async function firstWindowCaller(): Promise<(channel: string, input?: unknown) => Promise<IpcResult<unknown>>> {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc({ handle: (channel, listener) => handlers.set(channel, listener) }, { modules, isTrustedSender: () => true })
  const event = { senderFrame: { url: 'app://index.html' }, sender: electron.windows[0]?.webContents } as unknown as IpcMainInvokeEvent
  return async (channel, input) => {
    const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
    if (!listener) throw new Error(`${channel} is not registered`)
    return (await listener(event, input)) as IpcResult<unknown>
  }
}

const events = (channel: string) => electron.sent.filter((sent) => sent.channel === IPC_CHANNEL_PREFIX + channel).map((sent) => [sent.window, sent.payload])

beforeEach(() => {
  electron.sent.length = 0
  installs.next = null
  installs.runs = 0
  installs.calls = 0
  installs.enable = null
  migration.result = null
  migration.legacy = true
})

describe('harness.changed', () => {
  it('is `local`: the Harness belongs to the machine the window runs on', async () => {
    await import('../../src/shared/ipc/harness')
    expect(accessOf('harness.changed')).toBe('local')
  })

  it('after an install from the toolbar (`harness.install`) with `done`, every window gets the status the call answered', async () => {
    const call = await firstWindowCaller()
    const installed = status('installed')
    installs.next = () => Promise.resolve({ outcome: 'done', status: installed } satisfies InstallResult)
    expect(await call('harness.install')).toStrictEqual({ ok: true, value: { outcome: 'done', status: installed } })
    expect(events('harness.changed')).toStrictEqual([
      ['first', installed],
      ['second', installed],
    ])
  })

  it('after an install from the first-run screen (appInstaller().install, not `harness.install`) with `done`, every window gets it too', async () => {
    const { appInstaller } = await import('../../src/main/ipc/harness')
    const installed = status('installed')
    installs.next = () => Promise.resolve({ outcome: 'done', status: installed } satisfies InstallResult)
    expect(await appInstaller().install(() => Promise.resolve(true))).toStrictEqual({ outcome: 'done', status: installed })
    expect(events('harness.changed')).toStrictEqual([
      ['first', installed],
      ['second', installed],
    ])
  })

  it('a step that failed after the consent answers `done` with the error state: every window gets the error', async () => {
    const { appInstaller } = await import('../../src/main/ipc/harness')
    const failed = status('error')
    installs.next = () => Promise.resolve({ outcome: 'done', status: failed } satisfies InstallResult)
    await appInstaller().install(() => Promise.resolve(true))
    expect(events('harness.changed')).toStrictEqual([
      ['first', failed],
      ['second', failed],
    ])
  })

  it.each(['declined', 'nothing-to-do'] as const)('after `%s` (Cancel in the dialog, or nothing to do) no window gets an event', async (outcome) => {
    const call = await firstWindowCaller()
    installs.next = () => Promise.resolve({ outcome, status: status('not-installed') } satisfies InstallResult)
    expect(await call('harness.install')).toMatchObject({ ok: true, value: { outcome } })
    const { appInstaller } = await import('../../src/main/ipc/harness')
    await appInstaller().install(() => Promise.resolve(false))
    expect(events('harness.changed')).toStrictEqual([])
  })

  it('an install that throws sends nothing and the caller gets the error', async () => {
    const call = await firstWindowCaller()
    installs.next = () => Promise.reject(new Error('claude is missing'))
    expect(await call('harness.install')).toMatchObject({ ok: false })
    expect(events('harness.changed')).toStrictEqual([])
  })

  it('two calls during one run (toolbar and first-run screen at once) announce that run once', async () => {
    const call = await firstWindowCaller()
    const { appInstaller } = await import('../../src/main/ipc/harness')
    const installed = status('installed')
    let finish: (result: InstallResult) => void = () => undefined
    installs.next = () => new Promise<InstallResult>((resolve) => (finish = resolve))
    const fromFirstRun = appInstaller().install(() => Promise.resolve(true))
    const fromToolbar = call('harness.install')
    // The toolbar's call goes through the IPC wrapper first; it joins the run before the run ends.
    await vi.waitFor(() => expect(installs.calls).toBe(2))
    finish({ outcome: 'done', status: installed })
    await Promise.all([fromToolbar, fromFirstRun])
    expect(installs.runs).toBe(1)
    expect(events('harness.changed')).toStrictEqual([
      ['first', installed],
      ['second', installed],
    ])
  })
})

describe('harness.enable (worfy-polish ticket 167)', () => {
  const disabled: HarnessStatus = { ...status('installed'), state: { kind: 'installed', version: '0.2.0+bbbbbbb', enabled: false } }

  it('is `local`, as the install: it writes the Claude home of the machine the window runs on', async () => {
    await import('../../src/shared/ipc/harness')
    expect(accessOf('harness.enable')).toBe('local')
  })

  it('an enable that went in answers the status, and every window gets it as `harness.changed`', async () => {
    const call = await firstWindowCaller()
    const installed = status('installed')
    installs.enable = () => Promise.resolve({ status: installed, error: null })
    expect(await call('harness.enable')).toStrictEqual({ ok: true, value: { status: installed, error: null } })
    expect(events('harness.changed')).toStrictEqual([
      ['first', installed],
      ['second', installed],
    ])
  })

  it('a failed enable answers its error with the status still disabled, and no window gets an event', async () => {
    const call = await firstWindowCaller()
    installs.enable = () => Promise.resolve({ status: disabled, error: 'claude plugin enable worfy@worfy-harness --scope user exited with 1' })
    expect(await call('harness.enable')).toMatchObject({ ok: true, value: { status: disabled, error: expect.stringContaining('exited with 1') as unknown } })
    expect(events('harness.changed')).toStrictEqual([])
  })

  it('an enable that throws (a dev run) sends nothing and the caller gets the error', async () => {
    const call = await firstWindowCaller()
    installs.enable = () => Promise.reject(new Error('a dev run does not install the Harness'))
    expect(await call('harness.enable')).toMatchObject({ ok: false })
    expect(events('harness.changed')).toStrictEqual([])
  })
})

describe('harnessMigration.changed', () => {
  const selection = { choices: {}, profiles: {} }

  it('is `local`', async () => {
    await import('../../src/shared/ipc/harness-migration')
    expect(accessOf('harnessMigration.changed')).toBe('local')
  })

  it('after a move with `done`, every window gets the new offer: nothing left to move', async () => {
    const call = await firstWindowCaller()
    migration.result = { outcome: 'done', backupDir: '/sandbox/backup', restoreCommand: 'node /sandbox/backup/restore.mjs' } satisfies MigrationResult
    migration.legacy = false
    expect(await call('harnessMigration.apply', selection)).toMatchObject({ ok: true, value: { outcome: 'done' } })
    expect(events('harnessMigration.changed')).toStrictEqual([
      ['first', { offered: false }],
      ['second', { offered: false }],
    ])
  })

  it('a move with `done` still answers the form when the new offer cannot be read; no window gets an event', async () => {
    const call = await firstWindowCaller()
    const done = { outcome: 'done', backupDir: '/sandbox/backup', restoreCommand: 'node /sandbox/backup/restore.mjs' } satisfies MigrationResult
    migration.result = done
    migration.legacy = 'throws'
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(await call('harnessMigration.apply', selection)).toStrictEqual({ ok: true, value: done })
      expect(events('harnessMigration.changed')).toStrictEqual([])
      expect(String(logged.mock.calls[0]?.[0])).toContain('harnessMigration.changed was not sent')
    } finally {
      logged.mockRestore()
    }
  })

  it.each([{ outcome: 'declined' }, { outcome: 'refused', reason: 'the plugin is not installed' }] satisfies MigrationResult[])('after `$outcome` no window gets an event', async (result) => {
    const call = await firstWindowCaller()
    migration.result = result
    expect(await call('harnessMigration.apply', selection)).toMatchObject({ ok: true, value: { outcome: result.outcome } })
    expect(events('harnessMigration.changed')).toStrictEqual([])
  })
})

// mutation-2026-12-13-r7 ticket 02: "Check again" of the step "Approve the Harness hooks in Codex" answers `approved`
// only when the default CODEX_HOME and the CODEX_HOME of every Codex account approve the hooks, as Codex trusts them
// per folder. Two Codex accounts with real folders in the Machine's list (WORFY_DATA_DIR is the sandbox); the Codex
// driver's hooks part is scripted per folder.
describe('harness.codexHooks: every CODEX_HOME of a Codex account (worfy-accounts ticket 10)', () => {
  const work = join(env.scratch, 'codex-homes', 'work')
  const side = join(env.scratch, 'codex-homes', 'side')
  const added: string[] = []
  const installed = status('installed')

  beforeAll(async () => {
    mkdirSync(work, { recursive: true })
    mkdirSync(side, { recursive: true })
    const { vendorAccountStore } = await import('../../src/main/vendors/accounts-store')
    added.push(vendorAccountStore().add({ vendor: 'codex', label: 'Work', folder: work, firstLabel: 'Personal' }).id)
    added.push(vendorAccountStore().add({ vendor: 'codex', label: 'Side', folder: side }).id)
  })

  afterAll(async () => {
    const { vendorAccountStore } = await import('../../src/main/vendors/accounts-store')
    for (const id of added) vendorAccountStore().remove(id)
    codexHooks.part = null
  })

  /** "Check again" as window `first` calls it, with the installer's status read as `installed`. */
  async function checkAgain(trustIn: Record<string, HarnessHooksTrust>): Promise<IpcResult<unknown>> {
    codexHooks.part = { trust: 'approved', trustIn }
    codexHooks.asked.length = 0
    const call = await firstWindowCaller()
    const { appInstaller } = await import('../../src/main/ipc/harness')
    const read = vi.spyOn(appInstaller(), 'status').mockResolvedValue(installed)
    try {
      return await call('harness.codexHooks')
    } finally {
      read.mockRestore()
    }
  }

  it('the default CODEX_HOME approves, one account approves and the other does not: `not-approved`', async () => {
    expect(await checkAgain({ [work]: 'approved', [side]: 'not-approved' })).toStrictEqual({ ok: true, value: { trust: 'not-approved', status: installed } })
    expect([...codexHooks.asked].sort()).toStrictEqual([side, work])
  })

  it('the default CODEX_HOME and both accounts approve: `approved`', async () => {
    expect(await checkAgain({ [work]: 'approved', [side]: 'approved' })).toStrictEqual({ ok: true, value: { trust: 'approved', status: installed } })
    expect([...codexHooks.asked].sort()).toStrictEqual([side, work])
  })

  it('one account approves and the other cannot tell: `unknown`, never `approved`', async () => {
    expect(await checkAgain({ [work]: 'approved', [side]: 'unknown' })).toStrictEqual({ ok: true, value: { trust: 'unknown', status: installed } })
  })
})
