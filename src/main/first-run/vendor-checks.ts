// The rows of Health check for the Vendors other than Claude Code (worfy-auth-check ticket 08; the
// critic of 2026-11-18, "Alternative": the Codex row lives in a module of its own, and checks.ts only
// adds what this module answers). Claude Code's sign-in stays a row of checks.ts: it is the default
// Vendor (ADR-0094), and its row is critical.
//
// Codex sign-in, always non-critical (owner's decision Q11: a Codex Session says itself what it lacks):
// - no row in a build that cannot start Codex, nor while Codex was never run on this Machine (no
//   CODEX_HOME): a user who never chose Codex gets no yellow dot for it;
// - `ok` with the email and the plan of the ChatGPT sign-in;
// - not signed in: a warning with "Sign in to Codex…", the sign-in of Settings → Vendors
//   (codex/account.ts, startCodexLogin), which the screen starts through `vendors.startLogin`;
// - an app-server that did not start, or did not answer: `unknown`, not a failure — whether Codex is
//   signed in could not be checked.
// Reads only: the account is read on a short-lived app-server, as Settings → Vendors reads it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODEX_MCP_OAUTH_FILE_STORE, codexMcpStoreIsFile } from '../vendors/account-folders'
import type { CodexSignIn } from '../vendors/codex/account'
import { REPORTED_ROWS } from './health-reports'
import { severityOf } from '../../shared/health/severity'
import type { Check, CheckStatus } from '../../shared/ipc/first-run'
import type { AccountSignInState } from '../../shared/ipc/vendors'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { DEFAULT_FIRST_ACCOUNT_LABEL, firstVendorAccountId, type VendorAccount } from '../../shared/vendors/account'
import { VENDOR_IDS } from '../../shared/vendors/vendor'

export interface VendorCheckDeps {
  /** Whether this build can start a Codex: the pinned binary, or the fake under WORFY_CODEX=fake. */
  codexInBuild: () => Promise<boolean>
  /** One read of the Codex sign-in (readCodexSignIn). */
  codexSignIn: () => Promise<CodexSignIn>
  /** The folder CODEX_HOME names for Codex when it is not there (missingCodexFolder); absent: not looked at. */
  missingCodexFolder?: () => Promise<string | null>
}

const messageOf = (error: unknown): string => redactSecrets(error instanceof Error ? error.message : String(error))

function codexRow(status: CheckStatus, detail: string, hint = '', actions: Check['actions'] = []): Check {
  return {
    id: 'codex-login',
    ...REPORTED_ROWS['codex-login'],
    status,
    severity: severityOf({ id: 'codex-login', status }, { githubProject: false }),
    detail,
    hint,
    command: null,
    actions,
    opensFirstRun: false,
  }
}

/** The Codex sign-in row, or null when Codex is not in this build or was never run here. Never rejects. */
export async function codexSignInRow(deps: VendorCheckDeps): Promise<Check | null> {
  let read: CodexSignIn
  try {
    if (!(await deps.codexInBuild())) return null
    read = await deps.codexSignIn()
  } catch (error) {
    return codexRow('unknown', `Couldn't check: ${messageOf(error)}`)
  }
  if (read.kind === 'no-home') return null
  const missing = (await deps.missingCodexFolder?.().catch(() => null)) ?? null
  if (missing !== null) return codexRow('warn', `CODEX_HOME names a folder that is not there: ${missing}`, 'Make the folder, or change CODEX_HOME in the file of your shell, then start worfy again')
  if (read.kind === 'not-started') return codexRow('unknown', `Couldn't check: the Codex app-server did not start (${messageOf(read.error)})`)
  const { connection } = read
  if (!connection.signedIn) {
    return codexRow('warn', 'not signed in to Codex', 'Sign in with your ChatGPT account: Codex Sessions need it, Claude Code Sessions do not', [{ id: 'codex-sign-in', label: 'Sign in to Codex…' }])
  }
  const who = [connection.email, connection.plan].filter((part): part is string => typeof part === 'string' && part !== '')
  return codexRow('ok', who.length > 0 ? who.join(' · ') : 'signed in')
}

/** The rows of the Vendors besides Claude Code, for the local checks (runChecks, CheckDeps.vendorRows). */
export async function vendorRows(deps: VendorCheckDeps, accounts?: AccountCheckDeps): Promise<Check[]> {
  const [codex, ofAccounts] = await Promise.all([codexSignInRow(deps), accounts === undefined ? [] : accountRows(accounts)])
  return [...(codex === null ? [] : [codex]), ...ofAccounts]
}

// The rows of the Vendor accounts (worfy-accounts ticket 10; owner's decisions 10 and 20, stories 25, 26 and 39):
// - a sign-in row per account added to a Vendor (`account-login`, told apart by `subject`), titled with its label:
//   `ok` with who it is signed in as; not signed in — `fail` with «Sign in…», the Terminal of its sign-in, as Sign in
//   again of Settings → Vendors; a Vendor that does not answer — `unknown`. A Claude Code account is critical while a
//   Project in the list uses it, and non-critical otherwise: an expired sign-in nobody works under stops nothing. A
//   Codex account is never critical (Q11: a Codex Session says itself what it lacks; every Project is bound to a Codex
//   account once Codex has two, whether it runs Codex or not). The first account of each Vendor keeps its own row
//   (`claude-login` of checks.ts, `codex-login` above), which takes its label once there are two (claudeFirstAccountUse);
// - while Codex has two accounts or more, «MCP sign-ins shared with other accounts» (`codex-mcp-login`, non-critical)
//   for each Codex folder whose config.toml does not keep them in a file of the folder: the first account's and the
//   connected ones (worfy writes the line into a folder it makes). Its Fix writes the line after a dialog
//   (`vendors.codexMcpFileStore`).
// Reads only: the sign-in is read from the Vendor in the account's folder, config.toml as a file.

export interface AccountCheckDeps {
  /** Every Vendor account of the Machine, the first of each Vendor included (VendorAccountStore.list). */
  accounts: () => readonly VendorAccount[]
  /** The ids of the accounts the Projects in the list use, each Project one per Vendor (projectVendorAccount). */
  inUse: () => Promise<ReadonlySet<string>>
  /** Who an account's folder is signed in as now (readAccountSignIn). */
  signIn: (account: VendorAccount) => Promise<AccountSignInState>
  /** The folder of the first Codex account: CODEX_HOME, else `~/.codex` (codexHomeOf). */
  firstCodexFolder: () => Promise<string>
}

const labelOf = (account: VendorAccount): string => account.label ?? DEFAULT_FIRST_ACCOUNT_LABEL

function accountRow(account: VendorAccount, used: boolean, status: CheckStatus, detail: string, actions: Check['actions'] = []): Check {
  const claude = account.vendor === 'claude'
  return {
    id: 'account-login',
    group: claude ? 'Claude Code' : 'Codex',
    title: `Sign-in · ${labelOf(account)}`,
    subject: { id: account.id, label: labelOf(account) },
    status,
    severity: severityOf({ id: 'account-login', status }, { githubProject: false, accountInUse: claude && used }),
    detail,
    hint: status === 'fail' ? `Sign in to this ${claude ? 'Claude' : 'Codex'} account in the Terminal worfy opens: you sign in yourself` : '',
    command: null,
    actions,
    opensFirstRun: false,
  }
}

async function signInRow(account: VendorAccount, used: boolean, deps: AccountCheckDeps): Promise<Check> {
  let state: AccountSignInState
  try {
    state = await deps.signIn(account)
  } catch (error) {
    return accountRow(account, used, 'unknown', `Couldn't check: ${messageOf(error)}`)
  }
  if (!state.signedIn) return accountRow(account, used, 'fail', 'not signed in', [{ id: 'account-sign-in', label: 'Sign in…', account: account.id }])
  const who = [state.signIn?.email, state.signIn?.organization, state.plan].filter((part): part is string => typeof part === 'string' && part !== '')
  return accountRow(account, used, 'ok', who.length > 0 ? who.join(' · ') : 'signed in')
}

/** The config.toml of a Codex folder, or null when the folder is not there; an unreadable file reads as empty. */
function codexConfig(folder: string): string | null {
  if (!existsSync(folder)) return null
  try {
    return readFileSync(join(folder, 'config.toml'), 'utf8')
  } catch {
    return ''
  }
}

function mcpRow(account: VendorAccount, folder: string): Check {
  return {
    id: 'codex-mcp-login',
    group: 'Codex',
    title: `MCP sign-ins · ${labelOf(account)}`,
    subject: { id: account.id, label: labelOf(account) },
    status: 'warn',
    severity: severityOf({ id: 'codex-mcp-login', status: 'warn' }, { githubProject: false }),
    detail: 'MCP sign-ins shared with other Codex accounts',
    hint: `Codex keeps the MCP sign-ins of ${folder} in the system keychain, where every Codex account sees them; Fix keeps them in a file of this folder (${CODEX_MCP_OAUTH_FILE_STORE} in its config.toml)`,
    command: null,
    actions: [{ id: 'codex-mcp-file', label: 'Fix', safe: true, account: account.id }],
    opensFirstRun: false,
  }
}

/** The rows of the Vendor accounts; none while each Vendor has one account. Never rejects for one account. */
export async function accountRows(deps: AccountCheckDeps): Promise<Check[]> {
  const accounts = deps.accounts()
  const added = accounts.filter((account) => account.folder !== null)
  const codex = accounts.filter((account) => account.vendor === 'codex')
  if (added.length === 0) return []
  const used = await deps.inUse()
  const signIns = await Promise.all(added.map((account) => signInRow(account, used.has(account.id), deps)))
  const mcp: Check[] = []
  if (codex.length > 1) {
    const firstFolder = await deps.firstCodexFolder()
    for (const account of codex) {
      const folder = account.folder ?? firstFolder
      const text = codexConfig(folder)
      if (text !== null && !codexMcpStoreIsFile(text)) mcp.push(mcpRow(account, folder))
    }
  }
  return [...signIns, ...mcp]
}

/**
 * The first Claude Code account as its `claude-login` row shows it: its label and whether a Project in the list uses
 * it. Null while Claude Code has one account: the row is then as it always was, critical and without a label.
 */
export async function claudeFirstAccountUse(deps: Pick<AccountCheckDeps, 'accounts' | 'inUse'>): Promise<{ label: string; inUse: boolean } | null> {
  const claude = deps.accounts().filter((account) => account.vendor === 'claude')
  const first = claude.find((account) => account.id === firstVendorAccountId('claude'))
  if (claude.length < 2 || first === undefined) return null
  return { label: labelOf(first), inUse: (await deps.inUse()).has(first.id) }
}

/** The app's account deps: the Machine's store, the Projects in the list, the sign-in read as Settings → Vendors reads it. */
export async function appAccountDeps(): Promise<AccountCheckDeps> {
  const [{ vendorAccountStore }, { projectStore }, { readProjectSettings }, { projectVendorAccount }, { readAccountSignIn }, { codexHomeOf }, { codexEnv }] = await Promise.all([
    import('../vendors/accounts-store'),
    import('../projects/store'),
    import('../projects/settings'),
    import('../../shared/projects/action-templates'),
    import('../vendors/account-sign-in'),
    import('../vendors/codex/account'),
    import('../storage/vendor-homes'),
  ])
  return {
    accounts: () => vendorAccountStore().list(),
    inUse: () => {
      const store = projectStore()
      const used = new Set<string>()
      for (const project of store.list()) {
        const settings = readProjectSettings(store.dataDir(project.id))
        for (const vendor of VENDOR_IDS) used.add(projectVendorAccount(settings, vendor))
      }
      return Promise.resolve(used)
    },
    signIn: (account) => readAccountSignIn(account),
    // The folder a Codex Session of the first account runs in today, and the one the Fix writes (vendors.codexMcpFileStore).
    firstCodexFolder: async () => codexHomeOf(await codexEnv()),
  }
}

/** The app's Vendor rows: the Codex of this build, read as Settings → Vendors reads it, and the rows of the Vendor accounts. */
export async function appVendorRows(): Promise<Check[]> {
  const [{ appCodexInBuild, appCodexStarter, readCodexSignIn }, { codexHomes, missingCodexFolder }] = await Promise.all([import('../vendors/codex/account'), import('../storage/vendor-homes')])
  return vendorRows({ codexInBuild: appCodexInBuild, codexSignIn: async () => readCodexSignIn(appCodexStarter, await codexHomes()), missingCodexFolder: () => missingCodexFolder() }, await appAccountDeps())
}
