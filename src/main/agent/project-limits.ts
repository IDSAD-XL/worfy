// The Limits of a Project (worfy-accounts ticket 07; spec, owner's decision 9): the window of the Vendor account the
// Project names for each Vendor (worfy-accounts ticket 05, `vendorAccounts` of its settings.json, read through
// readProjectVendorAccounts; a Vendor it does not name — its first account). The waits and the checks before a call —
// an Autopilot run, the Auto-continue of an Orchestrator, a scheduled run, the Assistant's continuation of a Session —
// read the Limits through here, so a Project on the account "Work" waits for the reset of Work's window and never for
// another account's. worfy never moves a Project to another account when a window is used up (owner's decision 1):
// nothing here writes.
import type { LimitWindow, LimitsState } from '../../shared/agent/limits'
import { projectVendorAccount } from '../../shared/projects/action-templates'
import { firstVendorAccountId, type SessionAccount, type VendorAccount } from '../../shared/vendors/account'
import { VENDOR_IDS, type VendorId } from '../../shared/vendors/vendor'
import { projectOfFolder } from '../projects/project-of-folder'
import { readProjectVendorAccounts } from '../projects/settings'
import { projectStore } from '../projects/store'
import { sessionAccountOf } from '../vendors/account'
import { vendorAccountStore } from '../vendors/accounts-store'
import { appAccountLimits, type LimitsByAccount, type LimitsSource } from './limits'
import type { ProbedAccount } from './limits-usage'

/** The Vendor account a Project uses for `vendor`. */
export type ProjectAccountOf = (projectId: string, vendor: VendorId) => string

/**
 * The account of each Project as its settings.json in `dataDir(projectId)` names it; the first account of the Vendor for
 * a Vendor it does not name, and for a settings file that cannot be read.
 */
export function projectSettingsAccountOf(dataDir: (projectId: string) => string): ProjectAccountOf {
  return (projectId, vendor) => {
    try {
      return projectVendorAccount({ vendorAccounts: readProjectVendorAccounts(dataDir(projectId)) }, vendor)
    } catch (error) {
      console.warn(`[limits] ${projectId}: the account of the Project could not be read; the Limits of the first ${vendor} account count`, error)
      return firstVendorAccountId(vendor)
    }
  }
}

/** The Limits of a run, a Session or a check: of the Project's account when the Project is named, of the first account otherwise. */
export interface ProjectLimitsDeps {
  /** Claude's state of the Project's Claude Code account. */
  state(projectId?: string): LimitsState
  /** The windows of `vendor` of the Project's account for it; null when unknown. */
  windows(vendor: string, projectId?: string): readonly LimitWindow[] | null
}

/** The Limits of a Project, over `limits`, by the account `accountOf` names. */
export function projectLimitsOf(limits: LimitsByAccount, accountOf: ProjectAccountOf, projectId?: string): LimitsSource {
  return limits.forAccounts((vendor) => (projectId === undefined ? firstVendorAccountId(vendor) : accountOf(projectId, vendor)))
}

/** state() and windows() of LimitsWaitDeps, by the Project each call names (projectLimitsOf). */
export function projectLimitsDeps(limits: LimitsByAccount, accountOf: ProjectAccountOf): ProjectLimitsDeps {
  return {
    state: (projectId) => projectLimitsOf(limits, accountOf, projectId).snapshot(),
    windows: (vendor, projectId) => projectLimitsOf(limits, accountOf, projectId).windowsOf(vendor),
  }
}

/** The account each Project of this Machine names, from its settings.json in worfy's data folder. */
export const appProjectAccountOf: ProjectAccountOf = (projectId, vendor) => projectSettingsAccountOf((id) => projectStore().dataDir(id))(projectId, vendor)

/**
 * The account a new Session of Project `projectId` on `vendor` runs under, as the Session records it (worfy-accounts
 * ticket 06): the account the Project names, with the fingerprint of its confirmed sign-in among the Machine's accounts.
 */
export function appSessionAccount(projectId: string, vendor: VendorId): SessionAccount {
  return sessionAccountOf(vendorAccountStore().list(), appProjectAccountOf(projectId, vendor), vendor)
}

/** The app's Limits of the Project `projectId`; of the first accounts when none is named. */
export function appProjectLimits(projectId?: string): LimitsSource {
  return projectLimitsOf(appAccountLimits(), appProjectAccountOf, projectId)
}

/** The app's state() and windows() by Project (projectLimitsDeps). */
export function appProjectLimitsDeps(): ProjectLimitsDeps {
  return projectLimitsDeps(appAccountLimits(), appProjectAccountOf)
}

/**
 * The Vendor accounts other than the first that `projects` use, each once, with its folder from `accounts`: what the probe
 * asks (AccountRefreshers, src/main/agent/limits-usage.ts). An account no longer on the Machine, or without a folder,
 * is left out.
 */
export function accountsInUse(projects: readonly { id: string }[], accounts: readonly Pick<VendorAccount, 'id' | 'vendor' | 'folder'>[], accountOf: ProjectAccountOf): ProbedAccount[] {
  const used = new Set(projects.flatMap((project) => VENDOR_IDS.map((vendor) => accountOf(project.id, vendor))))
  return accounts.flatMap((account) => (used.has(account.id) && account.folder !== null && account.id !== firstVendorAccountId(account.vendor) ? [{ id: account.id, vendor: account.vendor, folder: account.folder }] : []))
}

/** The accounts other than the first that the Projects of this Machine use (accountsInUse). */
export const appAccountsInUse = (): ProbedAccount[] => accountsInUse(projectStore().list(), vendorAccountStore().list(), appProjectAccountOf)

/**
 * The account for `vendor` of the Project of `cwd` — where a Session of it runs, a worktree outside its root too
 * (projectOfFolder) —; null for a folder of no Project (worfy's own processes, a Session outside every Project), whose
 * Limits are the first account's.
 */
export function appAccountOfCwd(cwd: string, vendor: VendorId): string | null {
  const project = projectOfFolder(projectStore().list(), cwd)
  return project === undefined ? null : appProjectAccountOf(project.id, vendor)
}

/** The Claude Code account of the Project of `cwd` (appAccountOfCwd). */
export const appClaudeAccountOfCwd = (cwd: string): string | null => appAccountOfCwd(cwd, 'claude')
