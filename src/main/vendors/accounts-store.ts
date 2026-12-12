// The Vendor accounts of this Machine (worfy-accounts ticket 03; CONTEXT.md, Vendor account; ADR-0005, Amendment
// 2026-12-08). One file, `<WORFY_DATA_DIR>/vendor-accounts.json`, beside the folder of the Machine's Integrations
// (src/main/integrations/store.ts), written through json-file.ts: a write goes to a temporary file and is renamed
// over the list, so a write cut short leaves the old list or the new one.
//
// The file holds no secret. It does hold who each account is signed in as — the e-mail and the organisation or
// workspace (spec, advisor's decision 6): personal data that stays in worfy's data folder on this Machine. Nothing here
// logs it or puts it in an error message. The Vendor keeps the sign-in itself (the tokens) in the account's folder,
// and worfy writes nothing there, in `~/.claude`, in a CODEX_HOME or in a Project's repository. The first account of
// each Vendor is in the file only once it has a label or a sign-in; until then list() gives it as firstVendorAccount
// does.
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import {
  AccountLabelTakenError,
  addVendorAccount,
  firstVendorAccount,
  firstVendorAccountId,
  sameAccountLabel,
  vendorAccountLabelSchema,
  vendorAccountSignInSchema,
  vendorAccountSchema,
  type NewVendorAccount,
  type VendorAccount,
  type VendorAccountSignIn,
} from '../../shared/vendors/account'
import { VENDOR_IDS } from '../../shared/vendors/vendor'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { dataRoot } from '../storage/paths'

export const VENDOR_ACCOUNTS_FILE = 'vendor-accounts.json'

const vendorAccountsFileSchema = z.object({ version: z.literal(1), accounts: z.array(vendorAccountSchema) })

/** The file of the Machine's Vendor accounts: <WORFY_DATA_DIR>/vendor-accounts.json. */
export function vendorAccountsFile(root: string = dataRoot()): string {
  return join(root, VENDOR_ACCOUNTS_FILE)
}

export interface VendorAccountStoreOptions {
  /** The clock of `addedAt`; the system's by default. */
  now?: () => Date
}

export class VendorAccountStore {
  private readonly now: () => Date

  /** Does no I/O: the file is read on first use. */
  constructor(
    private readonly file: string,
    options: VendorAccountStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date())
  }

  /** The accounts the file keeps, as they are in it. */
  private stored(): VendorAccount[] {
    return readJsonFile(this.file, vendorAccountsFileSchema)?.accounts ?? []
  }

  /**
   * Every Vendor account of the Machine: for each Vendor in its order, the first account, then the ones added, in the
   * order they were added. Read from the file on every call; writes nothing.
   */
  list(): VendorAccount[] {
    const stored = this.stored()
    return VENDOR_IDS.flatMap((vendor) => {
      const first = firstVendorAccount(vendor)
      const ofVendor = stored.filter((account) => account.vendor === vendor)
      return [ofVendor.find((account) => account.id === first.id) ?? first, ...ofVendor.filter((account) => account.id !== first.id)]
    })
  }

  get(id: string): VendorAccount | undefined {
    return this.list().find((account) => account.id === id)
  }

  /** Keeps `accounts`, leaving out a first account nothing is known of yet. */
  private save(accounts: readonly VendorAccount[]): void {
    const known = accounts.filter((account) => account.folder !== null || account.label !== null || account.signIn !== null)
    writeJsonFile(this.file, vendorAccountsFileSchema, { version: 1, accounts: [...known] })
  }

  /**
   * Adds an account under a new random id, as addVendorAccount (src/shared/vendors/account.ts) rules: a label taken on
   * the Machine, a folder another account has, or a second account of a Vendor without a label for its first throws,
   * and nothing is written then.
   */
  add(input: NewVendorAccount): VendorAccount {
    const accounts = this.list()
    let id = randomBytes(8).toString('hex')
    while (accounts.some((other) => other.id === id)) id = randomBytes(8).toString('hex')
    const next = addVendorAccount(accounts, input, { id, addedAt: this.now().toISOString() })
    this.save(next)
    const added = next.find((account) => account.id === id)
    if (added === undefined) throw new Error(`the Vendor account ${id} was not added`)
    return added
  }

  /**
   * Throws as add() would for `input`, and writes nothing: Add account asks before it makes the account's folder, so
   * an account that cannot be added leaves no folder behind (worfy-accounts ticket 04).
   */
  check(input: NewVendorAccount): void {
    addVendorAccount(this.list(), input, { id: 'check-only', addedAt: this.now().toISOString() })
  }

  /**
   * Gives account `id` the label `label`, unique on the Machine as sameAccountLabel compares (worfy-accounts ticket 04).
   * A label another account has throws, and nothing is written then; the message names only that account.
   */
  rename(id: string, label: string): VendorAccount {
    const given = vendorAccountLabelSchema.parse(label)
    const accounts = this.list()
    if (!accounts.some((account) => account.id === id)) throw new Error(`no Vendor account ${id} on this Machine`)
    const holder = accounts.find((other) => other.id !== id && other.label !== null && sameAccountLabel(other.label, given))
    if (holder !== undefined) throw new AccountLabelTakenError(given, holder.id)
    const next = accounts.map((account) => (account.id === id ? { ...account, label: given } : account))
    this.save(next)
    const changed = next.find((account) => account.id === id)
    if (changed === undefined) throw new Error(`no Vendor account ${id} on this Machine`)
    return changed
  }

  /**
   * Takes account `id` off the Machine's list (worfy-accounts ticket 04). Its folder stays as it is: worfy never
   * deletes it, with the transcripts and the sign-in in it. The first account of a Vendor always exists and cannot be
   * removed.
   */
  remove(id: string): void {
    const accounts = this.list()
    const account = accounts.find((each) => each.id === id)
    if (account === undefined) throw new Error(`no Vendor account ${id} on this Machine`)
    if (account.id === firstVendorAccountId(account.vendor)) throw new Error('the first account of a Vendor cannot be removed')
    this.save(accounts.filter((each) => each.id !== id))
  }

  /**
   * Records who account `id` was confirmed signed in as (null — nobody). A sign-in without an e-mail throws; neither a
   * throw nor anything else here names the e-mail or the organisation.
   */
  setSignIn(id: string, signIn: VendorAccountSignIn | null): VendorAccount {
    const parsed = signIn === null ? null : vendorAccountSignInSchema.safeParse(signIn)
    if (parsed !== null && !parsed.success) throw new Error(`the sign-in of Vendor account ${id} has no e-mail`)
    const checked = parsed === null ? null : parsed.data
    const accounts = this.list()
    if (!accounts.some((account) => account.id === id)) throw new Error(`no Vendor account ${id} on this Machine`)
    const next = accounts.map((account) => (account.id === id ? { ...account, signIn: checked } : account))
    this.save(next)
    const changed = next.find((account) => account.id === id)
    if (changed === undefined) throw new Error(`no Vendor account ${id} on this Machine`)
    return changed
  }
}

let machineStore: VendorAccountStore | undefined

/** The Vendor accounts of this Machine, in worfy's data folder. */
export function vendorAccountStore(): VendorAccountStore {
  machineStore ??= new VendorAccountStore(vendorAccountsFile())
  return machineStore
}
