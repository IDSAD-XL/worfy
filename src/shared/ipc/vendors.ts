// The `vendors` domain (worfy-multi-vendor ticket 29): the sign-in of each Vendor this build runs, for
// Settings → Vendors and the optional step "Use Codex too" of Getting started. main asks each Vendor's
// account part (src/main/vendors/<id>/account.ts), the same one the Vendor picker of "New session" asks
// through `sessions.vendors`; worfy keeps no tokens, the Vendor keeps them in its own home (ADR-0009).
// Every channel is `local`: a sign-in is this Machine's, and a Linked machine never starts one here.
import { z } from 'zod'
import { vendorAccountFolderSchema, vendorAccountLabelSchema, vendorAccountSchema, vendorAccountSignInSchema } from '../vendors/account'
import { vendorIdSchema } from '../vendors/vendor'
import { invokeChannel } from './channels'
import { terminalOpen } from './terminal'

/** One sign-in of a Vendor (AccountConnection of src/main/vendors/account.ts). */
export const vendorConnectionSchema = z.object({
  /** Whose account it is: `anthropic`, `openai`, … */
  provider: z.string(),
  signedIn: z.boolean(),
  email: z.string().nullable(),
  /** The subscription, as the Vendor names it; null when it names none. */
  plan: z.string().nullable(),
})
export type VendorConnection = z.output<typeof vendorConnectionSchema>

export const vendorEntrySchema = z.object({
  vendor: vendorIdSchema,
  /** Whether this build carries the Vendor's agent; a Vendor not in the build cannot be signed in to. */
  inBuild: z.boolean(),
  /** The first-run checks demand this Vendor's sign-in (Claude Code); the others are optional. */
  required: z.boolean(),
})
export type VendorEntry = z.output<typeof vendorEntrySchema>

/** The Vendors this build runs, in their order, and which of them it carries. Starts no process. */
export const vendorsList = invokeChannel('vendors.list', z.void(), z.object({ vendors: z.array(vendorEntrySchema) }), 'local')

/**
 * Who is signed in to `vendor`: its connections. May start a process of the Vendor to ask it; refused,
 * with the Vendor's reason, when that process did not answer.
 */
export const vendorsAccount = invokeChannel('vendors.account', z.object({ vendor: vendorIdSchema }), z.object({ connections: z.array(vendorConnectionSchema) }), 'local')

/**
 * Starts a sign-in to `vendor` and answers once it is over. `connections`: the sign-in as it ended; null
 * when the Vendor cannot tell (a sign-in in its own terminal: ask `vendors.account` again). `command`:
 * what the user runs in a Terminal to sign in there; null for a sign-in in the browser, which main opens
 * itself. Refused when the sign-in failed, was cancelled or timed out. A second call while one runs opens
 * its page once more and gets the answer of the first.
 */
export const vendorsStartLogin = invokeChannel(
  'vendors.startLogin',
  z.object({ vendor: vendorIdSchema }),
  z.object({ connections: z.array(vendorConnectionSchema).nullable(), command: z.string().nullable() }),
  'local',
)

/** Cancels the sign-in to `vendor` that runs; nothing when none does. */
export const vendorsCancelLogin = invokeChannel('vendors.cancelLogin', z.object({ vendor: vendorIdSchema }), z.void(), 'local')

/**
 * The Vendor accounts of this Machine (src/main/vendors/accounts-store.ts): the first account of each Vendor, then
 * the ones added, Vendor by Vendor, each with who it is signed in as (e-mail and organisation, for Settings → Vendors).
 * Reads worfy's data folder only; starts no process.
 */
export const vendorsAccounts = invokeChannel('vendors.accounts', z.void(), z.object({ accounts: z.array(vendorAccountSchema) }), 'local')

// The channels of Settings → Vendors that add, rename and remove a Vendor account and sign in to it (worfy-accounts
// ticket 04). All `local`, as `integrations.add` and `remove` are (ADR-0111 item 8): a Linked machine never adds,
// removes or signs in to an account of this Machine (ADR-0066).

const accountRef = { accountId: z.string().min(1) }

/** Where New folder would put the account `label`: `~/.claude-<label>` or `~/.codex-<label>`, as one absolute string. Makes nothing. */
export const vendorsNewAccountFolder = invokeChannel(
  'vendors.newAccountFolder',
  z.object({ vendor: vendorIdSchema, label: vendorAccountLabelSchema }),
  z.object({ folder: z.string() }),
  'local',
)

/** The folder of a new account: one worfy makes (New folder), or one the person already has, kept as given. */
export const newAccountFolderChoiceSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('new') }), z.object({ kind: z.literal('existing'), path: vendorAccountFolderSchema })])
export type NewAccountFolderChoice = z.output<typeof newAccountFolderChoiceSchema>

/**
 * Add account: the label, the label of the first account while it has none, the folder and "Copy settings from …".
 * A New folder is made — a Codex one with `mcp_oauth_credentials_store = "file"` — and gets the first account's
 * settings when `copySettings`; nothing is written in an existing folder. Refused, with no folder made, when the
 * account cannot be added. `copied`: the names of what was copied.
 */
export const vendorsAddAccount = invokeChannel(
  'vendors.addAccount',
  z.object({
    vendor: vendorIdSchema,
    label: vendorAccountLabelSchema,
    firstLabel: vendorAccountLabelSchema.optional(),
    folder: newAccountFolderChoiceSchema,
    copySettings: z.boolean(),
  }),
  z.object({ account: vendorAccountSchema, copied: z.array(z.string()) }),
  'local',
)

/** Rename: a new label for the account, unique on the Machine. */
export const vendorsRenameAccount = invokeChannel('vendors.renameAccount', z.object({ ...accountRef, label: vendorAccountLabelSchema }), z.object({ account: vendorAccountSchema }), 'local')

/**
 * Remove: takes the account off the list; its folder is never deleted. `projects`: the names of the Projects that use
 * it. While some do and `confirmed` is false, nothing is removed (`removed: false`), so the window can name them and ask.
 */
export const vendorsRemoveAccount = invokeChannel(
  'vendors.removeAccount',
  z.object({ ...accountRef, confirmed: z.boolean() }),
  z.object({ removed: z.boolean(), projects: z.array(z.string()) }),
  'local',
)

/**
 * Opens the Terminal of the account's sign-in in the Terminal Node `nodeId` of the Project: main types the Vendor's
 * command (`claude`, `codex login`) into a shell that has the account's folder in CLAUDE_CONFIG_DIR or CODEX_HOME (none
 * for the first account). The person signs in there; worfy sees no password. Answers as `terminal.open`.
 */
export const vendorsOpenSignInTerminal = invokeChannel(
  'vendors.openSignInTerminal',
  z.object({ ...accountRef, projectId: z.string().min(1), nodeId: z.string().min(1).max(200), cols: z.number().int().positive().max(10_000), rows: z.number().int().positive().max(10_000) }),
  terminalOpen.output,
  'local',
)

/** Who the account's folder is signed in as now, read from the Vendor (it may start a process); nothing is kept. */
export const accountSignInStateSchema = z.object({ signedIn: z.boolean(), signIn: vendorAccountSignInSchema.nullable(), plan: z.string().nullable() })
export type AccountSignInState = z.output<typeof accountSignInStateSchema>

export const vendorsAccountSignIn = invokeChannel('vendors.accountSignIn', z.object(accountRef), accountSignInStateSchema, 'local')

/**
 * Fix of the Health check row «MCP sign-ins shared with other accounts» (worfy-accounts ticket 10, owner's decision 20):
 * after a dialog that names the file, main writes `mcp_oauth_credentials_store = "file"` into the config.toml of the
 * Codex account's folder (the first account's: CODEX_HOME or ~/.codex). `written: false` — the person said Cancel.
 */
export const vendorsCodexMcpFileStore = invokeChannel('vendors.codexMcpFileStore', z.object(accountRef), z.object({ written: z.boolean() }), 'local')

/** The person confirmed «Work: e-mail · organisation»: the account keeps who it is signed in as. */
export const vendorsConfirmSignIn = invokeChannel('vendors.confirmSignIn', z.object({ ...accountRef, signIn: vendorAccountSignInSchema }), z.object({ account: vendorAccountSchema }), 'local')

declare module './channels' {
  interface IpcContract {
    'vendors.list': typeof vendorsList
    'vendors.account': typeof vendorsAccount
    'vendors.startLogin': typeof vendorsStartLogin
    'vendors.cancelLogin': typeof vendorsCancelLogin
    'vendors.accounts': typeof vendorsAccounts
    'vendors.newAccountFolder': typeof vendorsNewAccountFolder
    'vendors.addAccount': typeof vendorsAddAccount
    'vendors.renameAccount': typeof vendorsRenameAccount
    'vendors.removeAccount': typeof vendorsRemoveAccount
    'vendors.openSignInTerminal': typeof vendorsOpenSignInTerminal
    'vendors.accountSignIn': typeof vendorsAccountSignIn
    'vendors.confirmSignIn': typeof vendorsConfirmSignIn
    'vendors.codexMcpFileStore': typeof vendorsCodexMcpFileStore
  }
}
