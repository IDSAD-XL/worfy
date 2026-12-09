// accountInfo() of Claude Code in the folder of a Vendor account (worfy-accounts ticket 04): a process started with
// CLAUDE_CONFIG_DIR of that folder that sends no message, closed after the answer. Under WORFY_AGENT=fake the fake agent
// answers, so no test and no e2e run reaches a real Claude Code. Here, in the Claude driver, because it starts the Agent
// SDK (test/contract/vendor-sdk-imports.test.ts); src/main/vendors/account-sign-in.ts reads the answer.
import { mkdirSync } from 'node:fs'
import { app } from 'electron'
import { DEFAULT_SETTINGS } from '../../../shared/agent/settings'
import { agentEnv } from '../../agent/env'
import type { AccountInfoLike } from '../../agent/session'
import { ACCOUNT_TIMEOUT_MS, askAccount, type AccountQuery } from '../../first-run/checks'
import { dataRoot } from '../../storage/paths'
import { assistDir } from '../../terminal-ai/options'

/** What accountInfo() answers, with the organisation the Agent SDK gives beside the e-mail. */
export type ClaudeAccountInfo = AccountInfoLike & { organization?: string | undefined }

/** A prompt that never yields: the process only answers accountInfo() and is closed. */
const silence = (): AsyncIterable<never> => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) })

/** accountInfo() of Claude Code in the folder `folder` (CLAUDE_CONFIG_DIR). */
export async function claudeAccountInfo(folder: string): Promise<ClaudeAccountInfo> {
  const open = async (): Promise<AccountQuery> => {
    const environment = await agentEnv()
    const env = { ...environment.env, CLAUDE_CONFIG_DIR: folder }
    const cwd = assistDir(dataRoot())
    mkdirSync(cwd, { recursive: true })
    if (process.env.WORFY_AGENT === 'fake') {
      const { queryFactoryFromEnv } = await import('./query')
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
    const [{ query }, { inventoryOptions }] = await Promise.all([import('@anthropic-ai/claude-agent-sdk'), import('./options')])
    const runtime = { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch }
    return query({ prompt: silence(), options: inventoryOptions({ cwd, env, runtime }) }) as unknown as AccountQuery
  }
  return askAccount(open, ACCOUNT_TIMEOUT_MS)
}
