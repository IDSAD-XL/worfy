// Who the folder of a Vendor account is signed in as now (worfy-accounts ticket 04): what Settings → Vendors shows for
// each account — signed in or not, the e-mail and the organisation, the plan — and what the person confirms after the
// Terminal of a sign-in («Work: e-mail · organisation»). Read from the Vendor itself in the account's folder, kept
// nowhere here: the account keeps who it is signed in as only once the person confirms (vendors.confirmSignIn).
//
// Claude Code: accountInfo() of a process that sends no message, started with CLAUDE_CONFIG_DIR of the account (the
// first account: as the first-run sign-in check asks it, with no variable of its own); under WORFY_AGENT=fake the fake
// agent answers, so no test and no e2e run reaches a real Claude Code. Codex: `account/read` of an app-server started
// with CODEX_HOME of the account; under WORFY_CODEX=fake the fake app-server answers. Each process is closed after the
// answer. Nothing here logs the e-mail or the organisation.
import { mkdirSync } from 'node:fs'
import { app } from 'electron'
import type { AccountSignInState } from '../../shared/ipc/vendors'
import type { VendorAccount } from '../../shared/vendors/account'
import { DEFAULT_SETTINGS } from '../../shared/agent/settings'
import { agentEnv } from '../agent/env'
import type { AccountInfoLike } from '../agent/session'
import { ACCOUNT_TIMEOUT_MS, askAccount, type AccountQuery } from '../first-run/checks'
import { dataRoot } from '../storage/paths'
import { assistDir } from '../terminal-ai/options'
import { claudeSignedIn, claudeSignInOf } from './claude/account'
import { codexAskStarter, CODEX_ASK_TIMEOUT_MS, codexConnectionOf, codexSignInOf, withCodex } from './codex/account'
import type { GetAccountResponse } from './codex/protocol/ts/v2/GetAccountResponse'

/** What accountInfo() answers, with the organisation the Agent SDK gives beside the e-mail. */
type ClaudeAccountInfo = AccountInfoLike & { organization?: string | undefined }

/** The state of a Claude Code sign-in from its accountInfo(). */
export function claudeSignInState(info: ClaudeAccountInfo): AccountSignInState {
  return { signedIn: claudeSignedIn(info), signIn: claudeSignInOf(info), plan: info.subscriptionType ?? null }
}

/** The state of a Codex sign-in from its `account/read`. */
export function codexSignInState(answer: GetAccountResponse): AccountSignInState {
  const connection = codexConnectionOf(answer)
  return { signedIn: connection.signedIn, signIn: codexSignInOf(answer), plan: connection.plan }
}

/** A prompt that never yields: the process only answers accountInfo() and is closed. */
const silence = (): AsyncIterable<never> => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) })

/** accountInfo() of Claude Code in the folder `folder` (CLAUDE_CONFIG_DIR). */
async function claudeAccountInfo(folder: string): Promise<ClaudeAccountInfo> {
  const open = async (): Promise<AccountQuery> => {
    const environment = await agentEnv()
    const env = { ...environment.env, CLAUDE_CONFIG_DIR: folder }
    const cwd = assistDir(dataRoot())
    mkdirSync(cwd, { recursive: true })
    if (process.env.WORFY_AGENT === 'fake') {
      const { queryFactoryFromEnv } = await import('./claude/query')
      return queryFactoryFromEnv()({
        prompt: silence(),
        cwd,
        resume: undefined,
        stderr: () => undefined,
        settings: { ...DEFAULT_SETTINGS, permissionMode: 'default' },
        canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'the sign-in check runs no tools' }),
        unattended: false,
      })
    }
    const [{ query }, { inventoryOptions }] = await Promise.all([import('@anthropic-ai/claude-agent-sdk'), import('./claude/options')])
    const runtime = { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch }
    return query({ prompt: silence(), options: inventoryOptions({ cwd, env, runtime }) }) as unknown as AccountQuery
  }
  return askAccount(open, ACCOUNT_TIMEOUT_MS)
}

/** `account/read` of Codex in the folder `folder` (CODEX_HOME). */
async function codexAccountRead(folder: string | null): Promise<GetAccountResponse> {
  const cwd = assistDir(dataRoot())
  mkdirSync(cwd, { recursive: true })
  const runtime = { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch }
  const env = folder === null ? process.env : { ...process.env, CODEX_HOME: folder }
  const start = codexAskStarter({ runtime, appPath: app.getAppPath(), clientVersion: app.getVersion(), cwd, env })
  return withCodex(start, undefined, (ask) => ask.request<GetAccountResponse>('account/read', { refreshToken: false }, CODEX_ASK_TIMEOUT_MS))
}

/** Who `account`'s folder is signed in as now; rejects when the Vendor did not answer. */
export async function readAccountSignIn(account: VendorAccount): Promise<AccountSignInState> {
  if (account.vendor === 'codex') return codexSignInState(await codexAccountRead(account.folder))
  if (account.folder === null) {
    const { askSignedInAccount } = await import('../ipc/first-run')
    return claudeSignInState(await askSignedInAccount())
  }
  return claudeSignInState(await claudeAccountInfo(account.folder))
}
