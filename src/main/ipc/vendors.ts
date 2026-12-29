// Handlers of the `vendors` domain (src/shared/ipc/vendors.ts, worfy-multi-vendor ticket 29): the sign-in
// of each Vendor for Settings → Vendors and Getting started. They ask the account part of each Vendor's
// driver — the same part whose check the Vendor picker of "New session" reads (`sessions.vendors`,
// signInRefusal of src/main/agent/node-sessions.ts) — and keep nothing: the next ask asks the Vendor again.
// `vendors.accounts` reads the Machine's list of Vendor accounts (src/main/vendors/accounts-store.ts, worfy-accounts
// ticket 03). The channels of worfy-accounts ticket 04 add an account — its New folder made and, when asked, given the
// first account's settings (src/main/vendors/account-folders.ts), or a folder the person has, left as it is — rename
// and remove one (never its folder), open the Terminal of its sign-in with its folder on the typed command line, and
// keep who it is signed in as once the person confirms. All `local`.
//
// A sign-in runs in main until it is over, failed, cancelled or timed out (the Vendor's account part ends
// it); the window only waits for the answer. One sign-in per Vendor at a time: a second call while one
// runs opens its page again, which the person may have closed, and gets the answer of the first. Every sign-in still running when the app quits is cancelled.
import { rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import {
  vendorsAccount,
  vendorsAccounts,
  vendorsAccountSignIn,
  vendorsAddAccount,
  vendorsCancelLogin,
  vendorsCodexMcpFileStore,
  vendorsConfirmSignIn,
  vendorsList,
  vendorsNewAccountFolder,
  vendorsOpenSignInTerminal,
  vendorsRemoveAccount,
  vendorsRenameAccount,
  vendorsStartLogin,
  type AccountSignInState,
} from '../../shared/ipc/vendors'
import type { VendorAccount } from '../../shared/vendors/account'
import { UNNAMED_VENDOR, VENDOR_IDS, type VendorId } from '../../shared/vendors/vendor'
import { agentEnv } from '../agent/env'
import { bindProjectsToFirstAccount, projectsUsingAccount, type AccountProjects } from '../projects/accounts'
import { projectStore } from '../projects/store'
import { claudeConfigDir } from '../storage/paths'
import { codexEnv } from '../storage/vendor-homes'
import type { AccountConnection, AccountPart, LoginAttempt } from '../vendors/account'
import { CODEX_MCP_OAUTH_FILE_STORE, copyAccountSettings, createAccountFolder, newAccountFolder, useCodexMcpFileStore } from '../vendors/account-folders'
import { vendorAccountStore, type VendorAccountStore } from '../vendors/accounts-store'
import { codexHomeOf } from '../vendors/codex/account'
import { vendorDriver } from '../vendors/registry'
import { defineHandler, type HandlerModule } from './index'
import type { TerminalNodeOpener } from './terminal'

/** What `vendors.startLogin` answers. */
interface LoginAnswer {
  connections: AccountConnection[] | null
  command: string | null
}

/** Where the folders of accounts are: the home New folder puts them in, and the first account's folder of each Vendor. */
export interface AccountFolders {
  home(): string
  /** The folder the Vendor uses now, with no variable of its own: what Copy settings copies from. */
  first(vendor: VendorId): Promise<string>
}

/** The command typed into the Terminal of a sign-in: Claude Code signs in from its own interface (/login), Codex with `codex login`. */
export const SIGN_IN_COMMANDS: Readonly<Record<VendorId, string>> = { claude: 'claude', codex: 'codex login' }

/** The variable that names the folder of an account, by Vendor. */
export const ACCOUNT_FOLDER_VARIABLES: Readonly<Record<VendorId, string>> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' }

/** The variables of the Terminal of `account`'s sign-in: its folder; none for the first account. */
export function signInTerminalEnv(account: Pick<VendorAccount, 'vendor' | 'folder'>): Record<string, string> {
  return account.folder === null ? {} : { [ACCOUNT_FOLDER_VARIABLES[account.vendor]]: account.folder }
}

/** The app's folders: the home folder, and CLAUDE_CONFIG_DIR of the agent's environment or ~/.claude, CODEX_HOME of it or ~/.codex (codexEnv). */
const appAccountFolders: AccountFolders = {
  home: () => homedir(),
  first: async (vendor) => {
    if (vendor === 'codex') return codexHomeOf(await codexEnv())
    return claudeConfigDir((await agentEnv()).env)
  },
}

export interface VendorsHandlersOptions {
  /** The account part of each Vendor; its driver's by default. */
  account?: (vendor: VendorId) => AccountPart
  /** The Vendor accounts of the Machine (worfy-accounts ticket 03); the store in worfy's data folder by default. */
  accountStore?: () => Pick<VendorAccountStore, 'list' | 'get' | 'add' | 'check' | 'rename' | 'remove' | 'setSignIn'>
  /** Where the folders of accounts are (worfy-accounts ticket 04); the home folder and the Vendors' own by default. */
  accountFolders?: AccountFolders
  /** Who an account's folder is signed in as now; readAccountSignIn (src/main/vendors/account-sign-in.ts) by default. */
  readSignIn?: (account: VendorAccount) => Promise<AccountSignInState>
  /** The Projects of the Machine and their data folders (worfy-accounts ticket 05); the app's ProjectStore by default. */
  projects?: () => AccountProjects
  /**
   * The names of the Projects that use account `accountId`, for Remove: those whose settings name it
   * (projectsUsingAccount, src/main/projects/accounts.ts) by default.
   */
  projectsUsing?: (accountId: string) => string[]
  /** Opens the shell of a Terminal Node; the app's (src/main/ipc/terminal.ts, appTerminalNodeOpen) by default. */
  openTerminal?: TerminalNodeOpener
  /** Where the handlers learn that the app quits; app.on('will-quit') by default. */
  onQuit?: (listener: () => void) => void
  /** The dialog before a Fix writes a file of an account's folder; a native one on the window that asked by default. */
  confirm?: (event: IpcMainInvokeEvent, question: { message: string; detail: string }) => Promise<boolean>
}

/** The native dialog of a Fix on the window that asked; only "Fix" (button 0) writes. */
async function confirmInWindow(event: IpcMainInvokeEvent, question: { message: string; detail: string }): Promise<boolean> {
  const owner = BrowserWindow.fromWebContents(event.sender)
  const options = { type: 'question' as const, buttons: ['Fix', 'Cancel'], defaultId: 0, cancelId: 1, title: 'worfy Health check', ...question, noLink: true }
  const { response } = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options)
  return response === 0
}

export function vendorsHandlers(options: VendorsHandlersOptions = {}): HandlerModule {
  const account = options.account ?? ((vendor: VendorId) => vendorDriver(vendor).account)
  const accountStore = options.accountStore ?? vendorAccountStore
  const folders = options.accountFolders ?? appAccountFolders
  const readSignIn = options.readSignIn ?? (async (of: VendorAccount) => (await import('../vendors/account-sign-in')).readAccountSignIn(of))
  const projects = options.projects ?? projectStore
  const projectsUsing = options.projectsUsing ?? ((accountId: string) => projectsUsingAccount(projects(), accountId))
  const openTerminal: TerminalNodeOpener = options.openTerminal ?? (async (event, request) => (await import('./terminal')).appTerminalNodeOpen(event, request))
  /** The account `id` of the Machine; throws for one that is not on it. */
  const accountOf = (id: string): VendorAccount => {
    const found = accountStore().get(id)
    if (found === undefined) throw new Error(`no Vendor account ${id} on this Machine`)
    return found
  }
  const running = new Map<VendorId, Promise<LoginAnswer>>()
  /** The sign-ins that have started, among those of `running`. */
  const attempts = new Map<VendorId, LoginAttempt>()
  // Cancelled while the sign-in was still starting: it is cancelled as soon as it has started.
  const cancelledEarly = new Set<VendorId>()
  const cancel = (vendor: VendorId): void => {
    const now = attempts.get(vendor)
    if (now !== undefined) now.cancel()
    else if (running.has(vendor)) cancelledEarly.add(vendor)
  }
  options.onQuit?.(() => {
    for (const vendor of running.keys()) cancel(vendor)
  })

  const login = async (vendor: VendorId): Promise<LoginAnswer> => {
    const attempt = await account(vendor).startLogin()
    attempts.set(vendor, attempt)
    if (cancelledEarly.has(vendor)) attempt.cancel()
    const connections = await attempt.completed
    return { connections, command: attempt.start.kind === 'terminal' ? attempt.start.command : null }
  }

  return [
    defineHandler(vendorsList, async () => ({
      vendors: await Promise.all(
        VENDOR_IDS.map(async (vendor) => ({
          vendor,
          inBuild: (await account(vendor).inBuild?.()) ?? true,
          // The first-run checks demand the sign-in of the Vendor every Session ran on before worfy-multi-vendor.
          required: vendor === UNNAMED_VENDOR,
        })),
      ),
    })),
    defineHandler(vendorsAccount, async ({ vendor }) => ({ connections: await account(vendor).check() })),
    defineHandler(vendorsStartLogin, ({ vendor }) => {
      const pending = running.get(vendor)
      if (pending !== undefined) {
        // As Integrations do (src/main/integrations/auth/oauth.ts, signIn): a browser that does not open now does not end
        // the sign-in in the page opened before.
        void attempts.get(vendor)?.openAgain?.().catch(() => undefined)
        return pending
      }
      const started = login(vendor).finally(() => {
        running.delete(vendor)
        attempts.delete(vendor)
        cancelledEarly.delete(vendor)
      })
      running.set(vendor, started)
      return started
    }),
    defineHandler(vendorsCancelLogin, ({ vendor }) => cancel(vendor)),
    defineHandler(vendorsAccounts, () => ({ accounts: accountStore().list() })),
    defineHandler(vendorsNewAccountFolder, ({ vendor, label }) => ({ folder: newAccountFolder(vendor, label, folders.home()) })),
    defineHandler(vendorsAddAccount, async ({ vendor, label, firstLabel, folder: choice, copySettings }) => {
      const store = accountStore()
      const folder = choice.kind === 'new' ? newAccountFolder(vendor, label, folders.home()) : choice.path
      const input = { vendor, label, folder, ...(firstLabel === undefined ? {} : { firstLabel }) }
      // Asked before any folder is made: an account that cannot be added leaves nothing behind.
      store.check(input)
      let copied: string[] = []
      let account: VendorAccount
      if (choice.kind === 'existing') {
        // Connected as it is: nothing is written in a folder the person already has.
        if (!(await stat(choice.path).catch(() => null))?.isDirectory()) throw new Error('there is no folder there: choose New folder, or a folder that exists')
        account = store.add(input)
      } else {
        const from = copySettings ? await folders.first(vendor) : null
        // Refuses a folder that is there already: from here on the folder is the one this call made, empty before.
        createAccountFolder(vendor, folder)
        try {
          if (from !== null) copied = await copyAccountSettings(vendor, from, folder)
          account = store.add(input)
        } catch (error) {
          // Only the folder this call made goes, so that a retry finds nothing in its way. The error says a code, never
          // a path: the handler's failure is logged as it is.
          await rm(folder, { recursive: true, force: true })
          // No `cause`: the caught error names the paths, and the log would print it with the error.
          // eslint-disable-next-line preserve-caught-error
          throw new Error(`Copy settings failed (${(error as NodeJS.ErrnoException).code ?? 'unknown'}): the new folder was removed and no account was added`)
        }
      }
      // The second account of a Vendor binds every Project of the Machine to the first (worfy-accounts ticket 05, owner's
      // decision 14) — what addMachineVendorAccount does, split around the undo of the new folder: a Project's settings
      // that cannot be written never take away the folder of an account already on the list.
      bindProjectsToFirstAccount(projects(), store.list(), account.vendor)
      return { account, copied }
    }),
    defineHandler(vendorsRenameAccount, ({ accountId, label }) => ({ account: accountStore().rename(accountId, label) })),
    defineHandler(vendorsRemoveAccount, ({ accountId, confirmed }) => {
      const store = accountStore()
      accountOf(accountId)
      const projects = projectsUsing(accountId)
      if (projects.length > 0 && !confirmed) return { removed: false, projects }
      store.remove(accountId)
      return { removed: true, projects }
    }),
    defineHandler(vendorsOpenSignInTerminal, ({ accountId, projectId, nodeId, cols, rows }, { event }) => {
      const of = accountOf(accountId)
      return openTerminal(event, { projectId, nodeId, cols, rows, command: SIGN_IN_COMMANDS[of.vendor], env: signInTerminalEnv(of) })
    }),
    defineHandler(vendorsAccountSignIn, ({ accountId }) => readSignIn(accountOf(accountId))),
    defineHandler(vendorsConfirmSignIn, ({ accountId, signIn }) => ({ account: accountStore().setSignIn(accountId, signIn) })),
    defineHandler(vendorsCodexMcpFileStore, async ({ accountId }, { event }) => {
      const of = accountOf(accountId)
      if (of.vendor !== 'codex') throw new Error('only a Codex account keeps MCP sign-ins in its config.toml')
      const folder = of.folder ?? (await folders.first('codex'))
      const question = {
        message: 'Keep the MCP sign-ins of this Codex account in its own folder?',
        detail: `worfy adds the line\n  ${CODEX_MCP_OAUTH_FILE_STORE}\nat the top of ${join(folder, 'config.toml')}; nothing else in the file changes. MCP servers you signed in to under this account ask for a sign-in once more.`,
      }
      if (!(await (options.confirm ?? confirmInWindow)(event, question))) return { written: false }
      await useCodexMcpFileStore(folder)
      return { written: true }
    }),
  ]
}

export default vendorsHandlers({ onQuit: (listener) => app.on('will-quit', listener) })
