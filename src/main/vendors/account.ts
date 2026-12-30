// The account part of a Vendor driver (ADR-0094 item 2): who is signed in, and how to sign in. The
// tokens stay in the Vendor's own home folder (ADR-0009).
import { createHash } from 'node:crypto'
import type { SessionAccount, VendorAccount, VendorAccountSignIn } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'

/**
 * Who a sign-in is (worfy-accounts ticket 03): the e-mail and the organisation of a Claude Code login, the e-mail and
 * the workspace of a Codex ChatGPT sign-in — what a Vendor account keeps (vendorAccountSignInSchema). One e-mail in two
 * organisations is two Vendor accounts. Never written to a log or an error message.
 */
export type SignInIdentity = VendorAccountSignIn

/**
 * The fingerprint of a sign-in, as a Session keeps it beside its account id (spec, advisor's decision 6): a sha256 of
 * the Vendor, the e-mail without case and the spaces around it, and the organisation — `sha256:<hex>`, in which no
 * e-mail can be read. The Vendor account itself keeps the e-mail and the organisation in worfy's data folder; a
 * Session never does. The Codex `userId` is not part of it.
 */
export function signInFingerprint(vendor: VendorId, identity: SignInIdentity): string {
  const parts = ['worfy-sign-in/1', vendor, identity.email.trim().toLowerCase(), identity.organization?.trim() ?? '']
  return `sha256:${createHash('sha256').update(parts.join('\0')).digest('hex')}`
}

/**
 * The account a new Session runs under (worfy-accounts ticket 06): account `id` of `vendor` among `accounts`, with the
 * fingerprint of its confirmed sign-in; no fingerprint when it has none, or when the account is no longer on the
 * Machine.
 */
export function sessionAccountOf(accounts: readonly VendorAccount[], id: string, vendor: VendorId): SessionAccount {
  const signIn = accounts.find((account) => account.id === id && account.vendor === vendor)?.signIn ?? null
  return { account: id, signInFingerprint: signIn === null ? null : signInFingerprint(vendor, signIn) }
}

/** One sign-in of a Vendor; Claude Code and Codex have one, a Vendor like OpenCode one per provider. */
export interface AccountConnection {
  /** Whose account it is: `anthropic`, `openai`, … */
  provider: string
  signedIn: boolean
  email: string | null
  /** The subscription, as the Vendor names it; null when it names none. */
  plan: string | null
}

/**
 * How a sign-in starts: worfy opens a URL the Vendor gave (`url`), the Vendor opens the browser
 * itself (`vendorOpensBrowser`), or the user signs in in the Vendor's own terminal interface by
 * running `command` (`terminal`).
 */
export type LoginStart = { kind: 'url'; url: string } | { kind: 'vendorOpensBrowser' } | { kind: 'terminal'; command: string }

/** A sign-in that started. */
export interface LoginAttempt {
  start: LoginStart
  /**
   * The connections once the sign-in is over; null when the Vendor cannot tell (a sign-in in its
   * own terminal: check() again). Rejects when the sign-in failed or was cancelled.
   */
  completed: Promise<AccountConnection[] | null>
  /** Stops a sign-in that is not over; nothing once it is. */
  cancel(): void
  /** Opens the page of the same sign-in once more, when the person closed it; nothing once it is over. Absent: it has no page worfy opens. */
  openAgain?(): Promise<void>
}

export interface AccountPart {
  /**
   * The Vendor's connections; rejects when the Vendor did not answer. `signal` stops the ask. `isolated`: asked without the
   * settings, hooks, plugins and MCP servers of the person, as for a oneShot (one-shot.ts); for a question nobody pressed for.
   */
  check(signal?: AbortSignal, options?: { isolated?: boolean }): Promise<AccountConnection[]>
  startLogin(): Promise<LoginAttempt>
  /**
   * Whether this build carries the Vendor's agent, so that a sign-in can happen at all; starts nothing.
   * Absent: always (Claude Code comes with every build).
   */
  inBuild?(): Promise<boolean>
}
