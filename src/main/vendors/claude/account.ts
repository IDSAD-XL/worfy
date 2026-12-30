// The account part of the Claude driver: accountInfo() of a Claude Code process, asked the way the
// first-run sign-in check asks it (src/main/ipc/first-run.ts), the one rule that reads a sign-in in
// its answer, and the sign-in that check names. Also the version of Claude Code this build carries,
// which the first-run check compares with the one in the terminal.
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { AccountInfoLike } from '../../agent/session'
import type { AccountPart, SignInIdentity } from '../account'

/**
 * Whether accountInfo() says Claude Code is signed in: with a login it has subscriptionType; without
 * one only apiProvider and tokenSource "none" (ADR-0009). The first-run sign-in check reads it so too
 * (src/main/first-run/checks.ts).
 */
export const claudeSignedIn = (account: AccountInfoLike): boolean => account.subscriptionType !== undefined || (account.tokenSource !== undefined && account.tokenSource !== 'none')

/**
 * Who Claude Code is signed in as, for the fingerprint of a Vendor account (worfy-accounts ticket 03): the e-mail and
 * the organisation accountInfo() gives — it gives no id. null without a login or without an e-mail.
 */
export function claudeSignInOf(account: AccountInfoLike & { organization?: string | undefined }): SignInIdentity | null {
  if (!claudeSignedIn(account) || account.email === undefined || account.email.trim() === '') return null
  return { email: account.email, organization: account.organization ?? null }
}

/** `claudeCodeVersion` of the Agent SDK this build carries (Q20); null when its package.json cannot be read. */
export function bundledClaudeCodeVersion(): string | null {
  try {
    const sdk = createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')
    const manifest = JSON.parse(readFileSync(join(dirname(sdk), 'package.json'), 'utf8')) as { claudeCodeVersion?: unknown }
    return typeof manifest.claudeCodeVersion === 'string' ? manifest.claudeCodeVersion : null
  } catch {
    return null
  }
}

/**
 * accountInfo() of the first account from a process with nothing of the person's: no settings, so no hook and no plugin, no
 * MCP server, in worfy's own folder, as the ask for the Limits runs (usageOptions). The API keys of the environment stay: a
 * oneShot has them too, so who is signed in by one alone can be asked.
 */
async function isolatedAccount(signal: AbortSignal | undefined): Promise<AccountInfoLike> {
  const [{ query }, { app }, { agentEnv }, { ACCOUNT_TIMEOUT_MS, askAccount }, { dataRoot }, { assistDir }, { usageOptions }, { claudeExecutablePath }] = await Promise.all([
    import('@anthropic-ai/claude-agent-sdk'),
    import('electron'),
    import('../../agent/env'),
    import('../../first-run/checks'),
    import('../../storage/paths'),
    import('../../terminal-ai/options'),
    import('./limits'),
    import('./options'),
  ])
  const env = { ...(await agentEnv()).env, DISABLE_TELEMETRY: '1' }
  const cwd = assistDir(dataRoot())
  mkdirSync(cwd, { recursive: true })
  const executable = claudeExecutablePath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch })
  // A prompt that never yields: the process answers the question alone.
  const prompt: AsyncIterable<never> = { [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) }
  return askAccount(() => Promise.resolve(query({ prompt, options: { ...usageOptions({ env, cwd, executable }), env } })), ACCOUNT_TIMEOUT_MS, signal)
}

export const claudeAccount: AccountPart = {
  async check(signal, { isolated = false } = {}) {
    // Loaded at the call: the first-run module and its imports stay out of the Session registry's.
    const account = isolated ? await isolatedAccount(signal) : await (await import('../../ipc/first-run')).askSignedInAccount(signal)
    return [{ provider: 'anthropic', signedIn: claudeSignedIn(account), email: account.email ?? null, plan: account.subscriptionType ?? null }]
  },
  // The user signs in themselves: `claude` in a Terminal Node, then /login (the first-run check's
  // hint). worfy does not see that end: `completed` says so at once, and the caller checks again.
  startLogin: () => Promise.resolve({ start: { kind: 'terminal', command: 'claude' }, completed: Promise.resolve(null), cancel: () => undefined }),
}
