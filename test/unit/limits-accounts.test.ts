// The parts of the Limits of a Vendor account that need no app (worfy-accounts ticket 07): the status line command that
// names an account, which accounts the probe asks and in which folder, and the ask's environment. The accounts are made up.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { accountsInUse } from '../../src/main/agent/project-limits'
import { AccountRefreshers, type LimitsStore } from '../../src/main/agent/limits-usage'
import { accountOfRest, limitsBridgeState, withBridge } from '../../src/main/harness/status-line'
import { accountUsageEnv } from '../../src/main/vendors/claude/limits'
import type { LimitUpdate, LimitsState } from '../../src/shared/agent/limits'
import type { VendorAccount } from '../../src/shared/vendors/account'
import { removeTestTree } from '../remove'

const WORK = 'work0000example'
const BRIDGE = '/Users/someone/.claude/worfy-harness/statusline-bridge.sh'

let scratch: string

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-limits-accounts-unit-')))
})

afterEach(() => {
  removeTestTree(scratch)
})

describe('the status line command of an account folder', () => {
  it('names the account after the bridge, and keeps the user command', () => {
    expect(withBridge('darwin', BRIDGE, 'bash ~/.claude/statusline.sh', WORK)).toBe(`${BRIDGE} --worfy-account ${WORK} 'bash ~/.claude/statusline.sh'`)
    expect(withBridge('darwin', BRIDGE, null, WORK)).toBe(`${BRIDGE} --worfy-account ${WORK}`)
    // The first account's folder names none, as before accounts.
    expect(withBridge('darwin', BRIDGE, 'bash ~/.claude/statusline.sh')).toBe(`${BRIDGE} 'bash ~/.claude/statusline.sh'`)
  })

  it('replaces the account of a bridge that named another one, and reads it back', () => {
    const named = withBridge('darwin', BRIDGE, `/old/statusline-bridge.sh --worfy-account other0000example 'cat'`, WORK)
    expect(named).toBe(`${BRIDGE} --worfy-account ${WORK} 'cat'`)
    expect(accountOfRest(` --worfy-account ${WORK} 'cat'`)).toEqual({ account: WORK, rest: " 'cat'" })
    expect(accountOfRest(" 'cat'")).toEqual({ account: null, rest: " 'cat'" })
  })

  it('offers the bridge anew to a folder whose status line names no account or another one', () => {
    const settingsFile = join(scratch, 'settings.json')
    const exists = (path: string): boolean => path === settingsFile || path === BRIDGE
    writeFileSync(settingsFile, JSON.stringify({ statusLine: { type: 'command', command: `${BRIDGE} 'cat'` } }))
    expect(limitsBridgeState({ platform: 'darwin', settingsFile, bridge: BRIDGE, exists }).kind).toBe('bridged')
    const offer = limitsBridgeState({ platform: 'darwin', settingsFile, bridge: BRIDGE, exists, account: WORK })
    expect(offer).toMatchObject({ kind: 'offer', command: `${BRIDGE} --worfy-account ${WORK} 'cat'` })
    writeFileSync(settingsFile, JSON.stringify({ statusLine: { type: 'command', command: `${BRIDGE} --worfy-account ${WORK} 'cat'` } }))
    expect(limitsBridgeState({ platform: 'darwin', settingsFile, bridge: BRIDGE, exists, account: WORK }).kind).toBe('bridged')
    expect(limitsBridgeState({ platform: 'darwin', settingsFile, bridge: BRIDGE, exists }).kind).toBe('offer')
  })
})

describe('the accounts the probe asks', () => {
  const accounts: Pick<VendorAccount, 'id' | 'vendor' | 'folder'>[] = [
    { id: 'claude-first', vendor: 'claude', folder: null },
    { id: WORK, vendor: 'claude', folder: '/Users/someone/.claude-work' },
    { id: 'idle0000example', vendor: 'claude', folder: '/Users/someone/.claude-idle' },
    { id: 'codex-first', vendor: 'codex', folder: null },
    { id: 'cwork000example', vendor: 'codex', folder: '/Users/someone/.codex-work' },
  ]
  const named: Record<string, Partial<Record<string, string>>> = { personal: {}, work: { claude: WORK, codex: 'cwork000example' }, gone: { claude: 'gone0000example' } }
  const accountOf = (projectId: string, vendor: 'claude' | 'codex'): string => named[projectId]?.[vendor] ?? `${vendor}-first`

  it('are the accounts other than the first that a Project uses, each with its folder', () => {
    expect(accountsInUse([{ id: 'personal' }, { id: 'work' }, { id: 'gone' }], accounts, accountOf)).toEqual([
      { id: WORK, vendor: 'claude', folder: '/Users/someone/.claude-work' },
      { id: 'cwork000example', vendor: 'codex', folder: '/Users/someone/.codex-work' },
    ])
    expect(accountsInUse([{ id: 'personal' }], accounts, accountOf)).toEqual([])
  })

  it('ask in the account folder and record in its own Limits; an account no Project uses any more is not asked', async () => {
    const recorded = new Map<string, LimitUpdate[][]>()
    const polled: string[] = []
    const store = (account: string): LimitsStore => ({
      snapshot: (): LimitsState => ({ windows: {} }),
      record: (updates) => void recorded.set(account, [...(recorded.get(account) ?? []), [...updates]]),
      setWindows: () => undefined,
    })
    let inUse = [
      { id: WORK, vendor: 'claude', folder: '/Users/someone/.claude-work' },
      { id: 'cwork000example', vendor: 'codex', folder: '/Users/someone/.codex-work' },
    ]
    const folders: string[] = []
    const refreshers = new AccountRefreshers({
      inUse: () => inUse,
      limits: store,
      reader: async (folder) => {
        folders.push(folder)
        return async () => ({ rate_limits: { five_hour: { utilization: 40, resets_at: '2026-10-05T07:10:00Z' } } })
      },
      poll: (vendor, folder) => ({ vendor, poll: async () => (polled.push(folder), []) }),
      intervalMs: 60_000_000,
      log: () => undefined,
    })
    try {
      refreshers.sync()
      expect(refreshers.asks(WORK)).toBe(true)
      expect(refreshers.asks('cwork000example')).toBe(true)
      await refreshers.refreshIfOlder(WORK, 0)
      expect(folders).toEqual(['/Users/someone/.claude-work'])
      await refreshers.refreshIfOlder('cwork000example', 0, 'codex')
      expect(polled).toContain('/Users/someone/.codex-work')
      expect([...recorded.keys()]).toEqual([WORK])
      inUse = []
      refreshers.sync()
      expect(refreshers.asks(WORK)).toBe(false)
    } finally {
      refreshers.stop()
    }
  })

  it('give the ask of an account its folder as CLAUDE_CONFIG_DIR, and the first account none', () => {
    expect(accountUsageEnv({ HOME: '/Users/someone' }, '/Users/someone/.claude-work')).toEqual({ HOME: '/Users/someone', CLAUDE_CONFIG_DIR: '/Users/someone/.claude-work' })
    expect(accountUsageEnv({ HOME: '/Users/someone' }, undefined)).toEqual({ HOME: '/Users/someone' })
  })
})
