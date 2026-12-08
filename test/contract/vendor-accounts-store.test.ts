// The Vendor account list of a Machine (worfy-accounts ticket 03; ADR-0005 Amendment 2026-12-08): one file in worfy's
// data folder (the WORFY_DATA_DIR of test/setup-contract.ts), nothing in the Claude Code home (the fixture folder of
// WORFY_CLAUDE_HOME), in a CODEX_HOME or in a Project's repository, and no e-mail in the file — only the fingerprint
// hash. Real folders, no Electron; made-up accounts of example.com only.
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signInFingerprint } from '../../src/main/vendors/account'
import { VendorAccountStore, vendorAccountsFile } from '../../src/main/vendors/accounts-store'
import { dataRoot } from '../../src/main/storage/paths'
import { firstVendorAccount, FirstAccountLabelNeededError } from '../../src/shared/vendors/account'

const EMAIL = 'dana.rivers@example.com'

// The data folder of the file (test/setup-contract.ts) is shared by its tests: each test gets an empty one inside it.
const fileDataDir = process.env.WORFY_DATA_DIR
let testCount = 0
beforeEach(() => {
  if (fileDataDir === undefined) throw new Error('test/setup-contract.ts sets WORFY_DATA_DIR')
  const dir = join(fileDataDir, `test-${++testCount}`)
  mkdirSync(dir)
  process.env.WORFY_DATA_DIR = dir
})
afterEach(() => {
  process.env.WORFY_DATA_DIR = fileDataDir
})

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

/** The folders a store must never write to, each with one file in it, and their snapshots. */
function foreignFolders() {
  const claudeHome = process.env.WORFY_CLAUDE_HOME
  const codexHome = process.env.CODEX_HOME
  if (claudeHome === undefined || codexHome === undefined) throw new Error('test/setup-contract.ts sets WORFY_CLAUDE_HOME and CODEX_HOME')
  const repo = join(claudeHome, '..', `repo-${process.pid}`)
  for (const dir of [claudeHome, codexHome, repo]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(claudeHome, '.claude.json'), '{}\n')
  writeFileSync(join(codexHome, 'config.toml'), '\n')
  writeFileSync(join(repo, 'README.md'), '# repo\n')
  const before = [claudeHome, codexHome, repo].map((dir) => ({ dir, files: snapshot(dir) }))
  return { unchanged: () => before.map(({ dir }) => ({ dir, files: snapshot(dir) })), before }
}

describe('the Machine store of Vendor accounts', () => {
  it('lists the first account of each Vendor before anything is added, and writes nothing to read it', () => {
    const file = vendorAccountsFile()
    const store = new VendorAccountStore(file)
    expect(store.list()).toEqual([firstVendorAccount('claude'), firstVendorAccount('codex')])
    expect(readdirSync(dataRoot())).not.toContain('vendor-accounts.json')
  })

  it("writes only <WORFY_DATA_DIR>/vendor-accounts.json: nothing in Claude Code's home, CODEX_HOME or a repository", () => {
    const foreign = foreignFolders()
    const before = new Set(readdirSync(dataRoot()))
    let tick = 0
    const store = new VendorAccountStore(vendorAccountsFile(), { now: () => new Date(Date.UTC(2026, 11, 8, 10, 0, tick++)) })
    const work = store.add({ vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' })
    store.add({ vendor: 'codex', label: 'Client', folder: '/Users/someone/.codex-client', firstLabel: 'Home' })
    store.setFingerprint(work.id, signInFingerprint('claude', { email: EMAIL, organization: 'Example Org' }))
    store.setFingerprint(firstVendorAccount('claude').id, signInFingerprint('claude', { email: EMAIL, organization: 'Example Labs' }))

    expect(vendorAccountsFile()).toBe(join(dataRoot(), 'vendor-accounts.json'))
    const added = readdirSync(dataRoot()).filter((name) => !before.has(name))
    expect(added).toEqual(['vendor-accounts.json'])
    expect(foreign.unchanged()).toEqual(foreign.before)

    // The file has the fingerprint hash, never the e-mail or the organisation it was made of.
    const text = readFileSync(vendorAccountsFile(), 'utf8')
    expect(text).toContain('sha256:')
    for (const part of [EMAIL, '@', 'example.com', 'Example Org', 'Example Labs']) expect(text).not.toContain(part)
  })

  it('keeps the list across stores: the first accounts named, the added ones with their folder string and time', () => {
    const times = [new Date('2026-12-08T10:00:00.000Z'), new Date('2026-12-08T11:00:00.000Z')]
    const store = new VendorAccountStore(vendorAccountsFile(), { now: () => times.shift() ?? new Date(0) })
    const work = store.add({ vendor: 'claude', label: 'Work', folder: '/Users/someone/../someone/.claude-work', firstLabel: 'Default' })
    const fingerprint = signInFingerprint('claude', { email: EMAIL, organization: 'Example Org' })
    store.setFingerprint(work.id, fingerprint)

    const again = new VendorAccountStore(vendorAccountsFile())
    expect(again.list()).toEqual([
      { ...firstVendorAccount('claude'), label: 'Default' },
      { id: work.id, vendor: 'claude', label: 'Work', folder: '/Users/someone/../someone/.claude-work', fingerprint, addedAt: '2026-12-08T10:00:00.000Z' },
      firstVendorAccount('codex'),
    ])
    expect(again.get(work.id)?.fingerprint).toBe(fingerprint)
  })

  it('refuses a second account without a label for the first, and writes nothing then', () => {
    const store = new VendorAccountStore(vendorAccountsFile())
    expect(() => store.add({ vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work' })).toThrow(FirstAccountLabelNeededError)
    expect(readdirSync(dataRoot())).not.toContain('vendor-accounts.json')
  })

  it('refuses a fingerprint that is not a hash, and an account it does not have', () => {
    const store = new VendorAccountStore(vendorAccountsFile())
    expect(() => store.setFingerprint(firstVendorAccount('claude').id, EMAIL)).toThrow()
    expect(() => store.setFingerprint('ffff0000', signInFingerprint('claude', { email: EMAIL, organization: null }))).toThrow('no Vendor account ffff0000')
    expect(readdirSync(dataRoot())).not.toContain('vendor-accounts.json')
  })
})
