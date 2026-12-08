// The Vendor account list of a Machine (worfy-accounts ticket 03; ADR-0005 Amendment 2026-12-08): one file in worfy's
// data folder (the WORFY_DATA_DIR of test/setup-contract.ts), nothing in the Claude Code home (the fixture folder of
// WORFY_CLAUDE_HOME), in a CODEX_HOME or in a Project's repository. The file keeps who each account is signed in as
// (e-mail and organisation: personal data that stays on the Machine), and no e-mail or organisation reaches a log line
// or an error. Real folders, no Electron; made-up accounts of example.com and example organisations only.
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VendorAccountStore, vendorAccountsFile } from '../../src/main/vendors/accounts-store'
import { dataRoot } from '../../src/main/storage/paths'
import { AccountFolderTakenError, AccountLabelTakenError, firstVendorAccount, FirstAccountLabelNeededError } from '../../src/shared/vendors/account'

const EMAIL = 'dana.rivers@example.com'
const WORK = { email: EMAIL, organization: 'Example Org' }
const LABS = { email: EMAIL, organization: 'Example Labs' }

/** Everything written to the console and to stderr while `run` runs, one string per call. */
function logged(run: () => void): string[] {
  const lines: string[] = []
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' '))),
  )
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => (lines.push(String(chunk)), true))
  try {
    run()
  } finally {
    for (const spy of [...spies, stderr]) spy.mockRestore()
  }
  return lines
}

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
    const lines = logged(() => {
      store.setSignIn(work.id, WORK)
      store.setSignIn(firstVendorAccount('claude').id, LABS)
    })

    expect(vendorAccountsFile()).toBe(join(dataRoot(), 'vendor-accounts.json'))
    const added = readdirSync(dataRoot()).filter((name) => !before.has(name))
    expect(added).toEqual(['vendor-accounts.json'])
    expect(foreign.unchanged()).toEqual(foreign.before)

    // The file keeps who signed in, in worfy's data folder only; no log line names them.
    const text = readFileSync(vendorAccountsFile(), 'utf8')
    for (const part of [EMAIL, 'Example Org', 'Example Labs']) expect(text).toContain(part)
    for (const part of [EMAIL, 'example.com', 'Example Org', 'Example Labs']) expect(lines.join('\n')).not.toContain(part)
  })

  it('keeps the list across stores: the first accounts named, the added ones with their folder string and time', () => {
    const times = [new Date('2026-12-08T10:00:00.000Z'), new Date('2026-12-08T11:00:00.000Z')]
    const store = new VendorAccountStore(vendorAccountsFile(), { now: () => times.shift() ?? new Date(0) })
    const work = store.add({ vendor: 'claude', label: 'Work', folder: '/Users/someone/../someone/.claude-work', firstLabel: 'Default' })
    store.setSignIn(work.id, WORK)

    const again = new VendorAccountStore(vendorAccountsFile())
    expect(again.list()).toEqual([
      { ...firstVendorAccount('claude'), label: 'Default' },
      { id: work.id, vendor: 'claude', label: 'Work', folder: '/Users/someone/../someone/.claude-work', signIn: WORK, addedAt: '2026-12-08T10:00:00.000Z' },
      firstVendorAccount('codex'),
    ])
    expect(again.get(work.id)?.signIn).toEqual(WORK)
  })

  it('keeps the sign-in of a first account that has no label, across stores', () => {
    const first = firstVendorAccount('claude').id
    new VendorAccountStore(vendorAccountsFile()).setSignIn(first, WORK)
    const again = new VendorAccountStore(vendorAccountsFile())
    expect(again.get(first)).toEqual({ ...firstVendorAccount('claude'), signIn: WORK })
  })

  it('refuses a second account without a label for the first, and writes nothing then', () => {
    const store = new VendorAccountStore(vendorAccountsFile())
    expect(() => store.add({ vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work' })).toThrow(FirstAccountLabelNeededError)
    expect(readdirSync(dataRoot())).not.toContain('vendor-accounts.json')
  })

  it('refuses a sign-in without an e-mail, and an account it does not have, naming no e-mail or organisation', () => {
    const store = new VendorAccountStore(vendorAccountsFile())
    const errors: string[] = []
    const lines = logged(() => {
      for (const attempt of [() => store.setSignIn(firstVendorAccount('claude').id, { email: ' ', organization: 'Example Org' }), () => store.setSignIn('ffff0000', WORK)]) {
        try {
          attempt()
          errors.push('no error')
        } catch (error) {
          errors.push(String(error))
        }
      }
    })
    expect(errors[0]).not.toBe('no error')
    expect(errors[1]).toContain('no Vendor account ffff0000')
    for (const part of [EMAIL, 'example.com', 'Example Org']) expect([...errors, ...lines].join('\n')).not.toContain(part)
    expect(readdirSync(dataRoot())).not.toContain('vendor-accounts.json')
  })

  it('refuses a taken label or folder naming only the account that has it: the label and the path are fields of the error', () => {
    const store = new VendorAccountStore(vendorAccountsFile())
    const work = store.add({ vendor: 'claude', label: 'Work Example', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' })
    const caught: unknown[] = []
    const lines = logged(() => {
      for (const input of [
        { vendor: 'claude' as const, label: 'work example', folder: '/Users/someone/.claude-other' },
        { vendor: 'claude' as const, label: 'Client', folder: '/Users/someone/.claude-work' },
      ]) {
        try {
          store.add(input)
          caught.push('no error')
        } catch (error) {
          caught.push(error)
        }
      }
    })
    const [label, folder] = caught
    expect(label).toBeInstanceOf(AccountLabelTakenError)
    expect(label).toMatchObject({ label: 'work example', takenBy: work.id })
    expect(folder).toBeInstanceOf(AccountFolderTakenError)
    expect(folder).toMatchObject({ folder: '/Users/someone/.claude-work', takenBy: work.id })
    const text = [...caught.map((error) => (error instanceof Error ? `${error.message} ${error.stack ?? ''}` : String(error))), ...lines].join('\n')
    for (const part of ['someone', '.claude-work', 'Work Example', 'work example']) expect(text).not.toContain(part)
    expect(text).toContain(work.id)
  })
})
