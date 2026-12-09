// A Vendor account (CONTEXT.md, Vendor account; worfy-accounts ticket 03): one sign-in to a Vendor on this Machine,
// each in a folder of its own — a Claude Code login with its organisation, a Codex ChatGPT sign-in with its
// workspace. The Machine keeps the list in `<WORFY_DATA_DIR>/vendor-accounts.json` (src/main/vendors/accounts-store.ts;
// ADR-0005, Amendment 2026-12-08), beside the list of Integrations.
//
// The first account of each Vendor always exists: it is the folder the Vendor uses now, with no variable of its own
// (no CLAUDE_CONFIG_DIR, no CODEX_HOME), so it has no folder here and, while it is alone, no label either. The
// folder of every other account is kept as the very string it was given: Claude Code names its Keychain entry after
// that string, so another spelling of the same path is another sign-in.
//
// The list keeps who each account is signed in as — the e-mail and the organisation (Codex: the workspace) — in worfy's
// data folder only (spec, advisor's decision 6; the risk on personal data in worfy): personal data that stays on the Machine,
// never in a repository, in `~/.claude` or in a log line. A Session keeps only the account id and the fingerprint of
// the sign-in (signInFingerprint, src/main/vendors/account.ts), a hash in which no e-mail can be read.
import { z } from 'zod'
import { isWindowsAbsolutePath } from '../paths'
import { vendorIdSchema, type VendorId } from './vendor'

/** The label the interface offers for the first account when a second one is added (spec, advisor's decision 7). */
export const DEFAULT_FIRST_ACCOUNT_LABEL = 'Default'

/** The id of an added account: random, made by the Machine's store; lowercase letters, digits and `-`. */
export const vendorAccountIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{3,63}$/u, 'a Vendor account id is lowercase letters, digits and -')

/** What the user calls the account: «Personal», «Work». Unique on the Machine, compared as sameAccountLabel does. */
export const vendorAccountLabelSchema = z.string().trim().min(1).max(40)

/** Whether two labels are one: without case and without the spaces around them, the same in every locale. */
export const sameAccountLabel = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The folder `folder` names, for comparing two folders only — an account keeps its folder as the string given. A path
 * that starts with `/` is a POSIX one (`//x` is `/x` there); any other is a Windows one, compared without case and
 * with `/` taken for a backslash. `.`, `..` and repeated separators are resolved the way path.posix and path.win32
 * normalize do.
 */
export function accountFolderKey(folder: string): string {
  const windows = !folder.startsWith('/')
  const text = windows ? folder.replaceAll('/', '\\').toLowerCase() : folder
  const separator = windows ? '\\' : '/'
  const unc = windows && text.startsWith('\\\\')
  const [head, ...rest] = (unc ? text.slice(2) : text).split(separator)
  const root = windows ? (unc ? `\\\\${head}` : (head ?? '')) : ''
  const segments: string[] = []
  for (const segment of windows ? rest : [head ?? '', ...rest]) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return `${root}${separator}${segments.join(separator)}`
}

/** Why `folder` cannot be the folder of an account; null when it can. */
function folderProblem(folder: string): string | null {
  if (folder.startsWith('~')) return 'the folder of a Vendor account is written without ~'
  if (!folder.startsWith('/') && !isWindowsAbsolutePath(folder)) return 'the folder of a Vendor account is an absolute path'
  if (folder.endsWith('/') || folder.endsWith('\\')) return 'the folder of a Vendor account has no / at its end'
  return null
}

/** The folder of an added account: absolute, without `~` and without `/` at its end, kept as the string given. */
export const vendorAccountFolderSchema = z.string().superRefine((folder, context) => {
  const problem = folderProblem(folder)
  if (problem !== null) context.addIssue({ code: 'custom', message: problem })
})

/** The fingerprint of a sign-in a Session keeps: `sha256:` and 64 hex digits; an e-mail never passes. */
export const signInFingerprintSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/u, 'a sign-in fingerprint is a sha256 hash')

/**
 * Who an account is signed in as (SignInIdentity of src/main/vendors/account.ts): the e-mail and the organisation of a
 * Claude Code login, the e-mail and the workspace of a Codex ChatGPT sign-in, and the Codex `userId` where Codex gives
 * one (0.169 and later). One e-mail in two organisations is two Vendor accounts.
 */
export const vendorAccountSignInSchema = z.object({
  email: z.string().trim().min(1),
  /** The organisation (Claude Code) or the workspace (Codex); null when the Vendor names none. */
  organization: z.string().nullable(),
  userId: z.string().min(1).optional(),
})
export type VendorAccountSignIn = z.output<typeof vendorAccountSignInSchema>

export const vendorAccountSchema = z.object({
  /** `<vendor>-first` for the first account of a Vendor, a random id for the others. */
  id: z.string().min(1),
  vendor: vendorIdSchema,
  /** null only for a first account while it is the Vendor's only one. */
  label: vendorAccountLabelSchema.nullable(),
  /** null for the first account: the folder the Vendor uses now, with no variable of its own. */
  folder: vendorAccountFolderSchema.nullable(),
  /** Who the account was confirmed signed in as; null before the first sign-in. */
  signIn: vendorAccountSignInSchema.nullable(),
  /** When the account was added; null for the first account, which was always there. */
  addedAt: z.iso.datetime().nullable(),
})
export type VendorAccount = z.output<typeof vendorAccountSchema>

/** The id of the first account of `vendor`. */
export const firstVendorAccountId = (vendor: VendorId): string => `${vendor}-first`

/** The first account of `vendor` as it is before anything is known of it. */
export function firstVendorAccount(vendor: VendorId): VendorAccount {
  return { id: firstVendorAccountId(vendor), vendor, label: null, folder: null, signIn: null, addedAt: null }
}

/**
 * The Vendor account a Session runs under (worfy-accounts ticket 06, ADR-0125): the account's id and the fingerprint of
 * its sign-in when the Session started — null while the account had no confirmed sign-in. A Session keeps it beside its
 * Vendor: in the data of its Node, in the record of live Sessions, in the Autopilot journal and in a scheduled run's
 * line. Every process of the Session takes it from there, never from the Project's settings of the moment.
 */
export const sessionAccountSchema = z.object({
  account: z.string().min(1).max(64),
  signInFingerprint: signInFingerprintSchema.nullable(),
})
export type SessionAccount = z.output<typeof sessionAccountSchema>

/**
 * Whether a Session recorded under `recorded` may go on under `current`, the account its Project uses now (the check
 * before every `resume`). A record with no account — one written before ticket 06 — is the first account of
 * `vendor`. The ids must be one; the fingerprints too when both are known: a new sign-in in the account's folder
 * ("Use this sign-in") leaves the account's older Sessions read-only.
 */
export function sameSessionAccount(recorded: SessionAccount | null, current: SessionAccount, vendor: VendorId): boolean {
  if ((recorded?.account ?? firstVendorAccountId(vendor)) !== current.account) return false
  const was = recorded?.signInFingerprint ?? null
  return was === null || current.signInFingerprint === null || was === current.signInFingerprint
}

/** The fields a record keeps a Session's account in, flat beside its Vendor: none for none, no fingerprint while unknown. */
export function sessionAccountFields(account: SessionAccount | null | undefined): { account?: string; signInFingerprint?: string } {
  if (account === null || account === undefined) return {}
  return { account: account.account, ...(account.signInFingerprint === null ? {} : { signInFingerprint: account.signInFingerprint }) }
}

/**
 * What a record kept in `data` (a Node's) gets merged in to name `account` (patchData): null when it names it already.
 * A fingerprint the record had and `account` has not is written as null, so no stale one stays.
 */
export function sessionAccountPatch(data: Readonly<Record<string, unknown>>, account: SessionAccount): Record<string, string | null> | null {
  const kept = readSessionAccount(data)
  if (kept !== null && kept.account === account.account && kept.signInFingerprint === account.signInFingerprint) return null
  const stale = account.signInFingerprint === null && typeof data.signInFingerprint === 'string'
  return { ...sessionAccountFields(account), ...(stale ? { signInFingerprint: null } : {}) }
}

/**
 * The account a Session goes on under once the check passed (sameSessionAccount): the Project's, with the fingerprint
 * its record knows when the Project's account has none now.
 */
export function continuedSessionAccount(recorded: SessionAccount | null, current: SessionAccount): SessionAccount {
  return { account: current.account, signInFingerprint: current.signInFingerprint ?? recorded?.signInFingerprint ?? null }
}

/** The account `fields` of a record name (sessionAccountFields); null when they name none or it does not read. */
export function readSessionAccount(fields: Readonly<Record<string, unknown>>): SessionAccount | null {
  const parsed = sessionAccountSchema.safeParse({ account: fields.account, signInFingerprint: fields.signInFingerprint ?? null })
  return parsed.success ? parsed.data : null
}

/**
 * A label another account of the Machine already has. The message names only the account that has it: the label is a
 * field, kept out of the text that reaches a log.
 */
export class AccountLabelTakenError extends Error {
  constructor(
    readonly label: string,
    readonly takenBy: string,
  ) {
    super(`Vendor account ${takenBy} already has this label`)
  }
}

/**
 * A folder another account of the Machine already has, spelt the same or another way (accountFolderKey). The message
 * names only that account: the path, which holds the user name, is a field.
 */
export class AccountFolderTakenError extends Error {
  constructor(
    readonly folder: string,
    readonly takenBy: string,
  ) {
    super(`Vendor account ${takenBy} already uses this folder`)
  }
}

/** The second account of a Vendor added without a label for the first: the two could not be told apart. */
export class FirstAccountLabelNeededError extends Error {
  constructor(readonly vendor: VendorId) {
    super(`name the first ${vendor} account too before adding a second one`)
  }
}

/** What Add account gives. */
export interface NewVendorAccount {
  vendor: VendorId
  label: string
  folder: string
  /** The label of the first account; required while the first has none, ignored after. */
  firstLabel?: string
}

/**
 * `accounts` with the account `input` describes added under `made.id`: its label unique on the Machine, its folder
 * valid and no other account's, and the first account of its Vendor named with `firstLabel` when it had no label yet.
 * `accounts` holds every account of the Machine, the first of each Vendor included. Throws and changes nothing when
 * the account cannot be added.
 */
export function addVendorAccount(accounts: readonly VendorAccount[], input: NewVendorAccount, made: { id: string; addedAt: string }): VendorAccount[] {
  const label = vendorAccountLabelSchema.parse(input.label)
  const folder = vendorAccountFolderSchema.parse(input.folder)
  const id = vendorAccountIdSchema.parse(made.id)
  const firstId = firstVendorAccountId(input.vendor)
  const first = accounts.find((account) => account.id === firstId) ?? firstVendorAccount(input.vendor)
  let firstLabel: string | null = first.label
  if (firstLabel === null) {
    if (input.firstLabel === undefined) throw new FirstAccountLabelNeededError(input.vendor)
    const given = vendorAccountLabelSchema.parse(input.firstLabel)
    if (sameAccountLabel(given, label)) throw new AccountLabelTakenError(label, firstId)
    const holder = accounts.find((other) => other.id !== firstId && other.label !== null && sameAccountLabel(other.label, given))
    if (holder !== undefined) throw new AccountLabelTakenError(given, holder.id)
    firstLabel = given
  }
  const labelHolder = accounts.find((other) => other.label !== null && sameAccountLabel(other.label, label))
  if (labelHolder !== undefined) throw new AccountLabelTakenError(label, labelHolder.id)
  if (accounts.some((other) => other.id === id)) throw new Error(`a Vendor account ${id} is already on this Machine`)
  const folderHolder = accounts.find((other) => other.folder !== null && accountFolderKey(other.folder) === accountFolderKey(folder))
  if (folderHolder !== undefined) throw new AccountFolderTakenError(folder, folderHolder.id)
  const added = vendorAccountSchema.parse({ id, vendor: input.vendor, label, folder, signIn: null, addedAt: made.addedAt })
  const named = { ...first, label: firstLabel }
  const hadFirst = accounts.some((account) => account.id === firstId)
  const rest = accounts.map((account) => (account.id === firstId ? named : account))
  const withFirst = hadFirst ? rest : [...rest, named]
  // The new account goes after the last account of its Vendor, so each Vendor's accounts stay together.
  const lastOfVendor = withFirst.findLastIndex((account) => account.vendor === input.vendor)
  return [...withFirst.slice(0, lastOfVendor + 1), added, ...withFirst.slice(lastOfVendor + 1)]
}
