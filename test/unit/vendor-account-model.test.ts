// The Vendor account model (worfy-accounts ticket 03; CONTEXT.md, Vendor account): the label is unique on the
// Machine without case and the spaces around it, the folder is kept as the very string it was given and refused
// with `~` or a `/` at its end, the account keeps who signed in (e-mail and organisation) while the fingerprint a
// Session keeps is a hash in which no e-mail can be read, and the second
// account of a Vendor needs a label for the first. Fixtures are made-up accounts of example.com only.
import { describe, expect, it } from 'vitest'
import { signInFingerprint } from '../../src/main/vendors/account'
import { claudeSignInOf } from '../../src/main/vendors/claude/account'
import { codexSignInOf } from '../../src/main/vendors/codex/account'
import {
  addVendorAccount,
  AccountFolderTakenError,
  AccountLabelTakenError,
  DEFAULT_FIRST_ACCOUNT_LABEL,
  firstVendorAccount,
  signInFingerprintSchema,
  vendorAccountSchema,
  FirstAccountLabelNeededError,
  sameAccountLabel,
  vendorAccountFolderSchema,
  type VendorAccount,
} from '../../src/shared/vendors/account'

const AT = '2026-12-08T10:00:00.000Z'
const made = (id: string) => ({ id, addedAt: AT })
const firstOfBoth = (): VendorAccount[] => [firstVendorAccount('claude'), firstVendorAccount('codex')]

describe('the label', () => {
  it('is the same label without case and without the spaces around it', () => {
    expect(sameAccountLabel('Work', '  work ')).toBe(true)
    expect(sameAccountLabel('WORK', 'Work')).toBe(true)
    expect(sameAccountLabel('Work', 'Work 2')).toBe(false)
  })

  it('is refused when another account of the Machine has it, whatever its case and spaces', () => {
    const accounts = addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' }, made('aaaa1111'))
    expect(() => addVendorAccount(accounts, { vendor: 'claude', label: ' work  ', folder: '/Users/someone/.claude-other' }, made('bbbb2222'))).toThrow(AccountLabelTakenError)
    expect(() => addVendorAccount(accounts, { vendor: 'claude', label: 'PERSONAL', folder: '/Users/someone/.claude-other' }, made('bbbb2222'))).toThrow(AccountLabelTakenError)
    // Unique on the Machine, not per Vendor: the second Codex account cannot be "Work" either.
    expect(() => addVendorAccount(accounts, { vendor: 'codex', label: 'Work', folder: '/Users/someone/.codex-work', firstLabel: 'Home' }, made('cccc3333'))).toThrow(AccountLabelTakenError)
  })

  it('of the first account may not be the label of the account added with it', () => {
    expect(() => addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: ' WORK' }, made('aaaa1111'))).toThrow(AccountLabelTakenError)
  })
})

describe('the folder', () => {
  it('is kept as the very string it was given: absolute, POSIX or Windows', () => {
    for (const folder of ['/Users/someone/.claude-work', '/Users/someone/../someone/.claude-work', 'C:\\Users\\someone\\.claude-work', '\\\\server\\share\\.codex-work']) {
      expect(vendorAccountFolderSchema.parse(folder)).toBe(folder)
    }
    const accounts = addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/../someone/.claude-work', firstLabel: 'Personal' }, made('aaaa1111'))
    expect(accounts.find((account) => account.id === 'aaaa1111')?.folder).toBe('/Users/someone/../someone/.claude-work')
  })

  it('is refused with ~, relative, or with / or \\ at its end', () => {
    for (const folder of ['~/.claude-work', '~', 'relative/.claude-work', '.claude-work', '/Users/someone/.claude-work/', 'C:\\Users\\someone\\.claude-work\\', '/', '']) {
      expect(vendorAccountFolderSchema.safeParse(folder).success, folder).toBe(false)
    }
    expect(() => addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '~/.claude-work', firstLabel: 'Personal' }, made('aaaa1111'))).toThrow()
  })

  it('of another account of the Machine is refused', () => {
    const accounts = addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' }, made('aaaa1111'))
    expect(() => addVendorAccount(accounts, { vendor: 'claude', label: 'Client', folder: '/Users/someone/.claude-work' }, made('bbbb2222'))).toThrow(AccountFolderTakenError)
  })

  it('of another account is refused when it is the same folder spelt another way, and kept as given when it is not', () => {
    const accounts = addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' }, made('aaaa1111'))
    for (const folder of ['/Users/someone/./.claude-work', '//Users/someone/.claude-work', '/Users//someone/.claude-work', '/Users/someone/x/../.claude-work']) {
      expect(() => addVendorAccount(accounts, { vendor: 'codex', label: 'Client', folder, firstLabel: 'Home' }, made('bbbb2222')), folder).toThrow(AccountFolderTakenError)
    }
    const windows = addVendorAccount(firstOfBoth(), { vendor: 'codex', label: 'Work', folder: 'C:\\Users\\someone\\.codex-work', firstLabel: 'Home' }, made('aaaa1111'))
    for (const folder of ['C:/Users/someone/.codex-work', 'c:\\users\\someone\\.\\.codex-work', 'C:\\Users\\someone\\x\\..\\.codex-work']) {
      expect(() => addVendorAccount(windows, { vendor: 'claude', label: 'Client', folder, firstLabel: 'Personal' }, made('bbbb2222')), folder).toThrow(AccountFolderTakenError)
    }
    const other = addVendorAccount(accounts, { vendor: 'claude', label: 'Client', folder: '/Users/someone/./.claude-client' }, made('bbbb2222'))
    expect(other.find((account) => account.id === 'bbbb2222')?.folder).toBe('/Users/someone/./.claude-client')
  })

  it('of the first account is none: it has no variable of its own', () => {
    expect(firstVendorAccount('claude')).toMatchObject({ vendor: 'claude', folder: null, label: null, signIn: null })
    expect(firstVendorAccount('codex').id).not.toBe(firstVendorAccount('claude').id)
  })
})

describe('who the account is signed in as', () => {
  it('is kept with the account: e-mail and organisation or workspace, the Codex userId only when there is one', () => {
    const account = { ...firstVendorAccount('codex'), signIn: { email: 'dana.rivers@example.com', organization: 'Example Workspace' } }
    expect(vendorAccountSchema.parse(account).signIn).toEqual({ email: 'dana.rivers@example.com', organization: 'Example Workspace' })
    const withUser = { ...account, signIn: { ...account.signIn, userId: 'user-example-1' } }
    expect(vendorAccountSchema.parse(withUser).signIn).toEqual({ email: 'dana.rivers@example.com', organization: 'Example Workspace', userId: 'user-example-1' })
    expect(vendorAccountSchema.safeParse({ ...account, signIn: { email: '', organization: null } }).success).toBe(false)
  })
})

describe('the sign-in fingerprint a Session keeps', () => {
  const EMAIL = 'dana.rivers@example.com'

  it('is a sha256 hash in which neither the e-mail nor its parts can be read', () => {
    const fingerprint = signInFingerprint('claude', { email: EMAIL, organization: 'Example Org' })
    expect(fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/u)
    for (const part of [EMAIL, 'dana', 'rivers', 'example', 'Example Org']) expect(fingerprint.toLowerCase()).not.toContain(part.toLowerCase())
    expect(signInFingerprintSchema.safeParse(fingerprint).success).toBe(true)
    expect(signInFingerprintSchema.safeParse(EMAIL).success).toBe(false)
  })

  it('is one for one e-mail whatever its case and spaces, and two for one e-mail in two organisations', () => {
    const work = signInFingerprint('claude', { email: EMAIL, organization: 'Example Org' })
    expect(signInFingerprint('claude', { email: ' Dana.Rivers@Example.com ', organization: 'Example Org' })).toBe(work)
    expect(signInFingerprint('claude', { email: EMAIL, organization: 'Example Labs' })).not.toBe(work)
    expect(signInFingerprint('claude', { email: EMAIL, organization: null })).not.toBe(work)
    expect(signInFingerprint('codex', { email: EMAIL, organization: 'Example Org' })).not.toBe(work)
  })

  it("is read from Claude Code's accountInfo(): e-mail and organisation; none without a login", () => {
    expect(claudeSignInOf({ email: EMAIL, organization: 'Example Org', subscriptionType: 'max' })).toEqual({ email: EMAIL, organization: 'Example Org' })
    expect(claudeSignInOf({ email: EMAIL, subscriptionType: 'max' })).toEqual({ email: EMAIL, organization: null })
    expect(claudeSignInOf({ apiProvider: 'firstParty', tokenSource: 'none' })).toBeNull()
  })

  it("is read from Codex's account/read: the ChatGPT e-mail and workspace; none for another sign-in", () => {
    expect(codexSignInOf({ account: { type: 'chatgpt', email: EMAIL, planType: 'plus', workspaceName: 'Example Workspace' }, requiresOpenaiAuth: true })).toEqual({
      email: EMAIL,
      organization: 'Example Workspace',
    })
    expect(codexSignInOf({ account: { type: 'chatgpt', email: null, planType: 'plus', workspaceName: null }, requiresOpenaiAuth: true })).toBeNull()
    expect(codexSignInOf({ account: { type: 'apiKey' }, requiresOpenaiAuth: true })).toBeNull()
    expect(codexSignInOf({ account: null, requiresOpenaiAuth: true })).toBeNull()
  })
})

describe('the second account of a Vendor', () => {
  it('is refused without a label for the first one; with it, the first is named too', () => {
    expect(() => addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work' }, made('aaaa1111'))).toThrow(FirstAccountLabelNeededError)
    expect(() => addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: '   ' }, made('aaaa1111'))).toThrow()
    const accounts = addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: DEFAULT_FIRST_ACCOUNT_LABEL }, made('aaaa1111'))
    expect(accounts.filter((account) => account.vendor === 'claude')).toEqual([
      { ...firstVendorAccount('claude'), label: 'Default' },
      { id: 'aaaa1111', vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', signIn: null, addedAt: AT },
    ])
    // The other Vendor keeps its one unnamed account.
    expect(accounts.filter((account) => account.vendor === 'codex')).toEqual([firstVendorAccount('codex')])
  })

  it('names the first account by default "Default"', () => {
    expect(DEFAULT_FIRST_ACCOUNT_LABEL).toBe('Default')
  })

  it('a third account needs no label for the first again, and keeps the one it has', () => {
    const two = addVendorAccount(firstOfBoth(), { vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', firstLabel: 'Personal' }, made('aaaa1111'))
    const three = addVendorAccount(two, { vendor: 'claude', label: 'Client', folder: '/Users/someone/.claude-client' }, made('bbbb2222'))
    expect(three.filter((account) => account.vendor === 'claude').map((account) => account.label)).toEqual(['Personal', 'Work', 'Client'])
  })
})
