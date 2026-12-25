// "Add project" asked for from outside the Projects section (worfy-onboarding ticket 07): "Connect…"
// of Getting started opens the same thing as "+" of Projects. The windows of the Projects section own that flow —
// the Machine step, the account step, the folder picker, the connect dialog — and listen here, with the Sidebar hidden
// too (ProjectWindows in shell/sidebar/ProjectsSection.tsx, worfy-polish ticket 406); anything else asks.
//
// The account step (worfy-accounts ticket 05, owner's decisions 5 and 14): which Vendors "Add project" asks an account
// of — those with two accounts or more on the Machine of the Project (`projects.accounts.choices`); none while each
// Vendor has one, and then nothing new is shown.
import { firstVendorAccountId } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'

/** A Vendor with the accounts to choose from, as `projects.accounts.choices` answers it. */
export interface AccountChoice {
  vendor: VendorId
  /** The first account, then the ones added; a label is null only while the first account is its Vendor's only one. */
  accounts: readonly { id: string; label: string | null }[]
}

/** The Vendors of `choices` with two accounts or more, in their order. */
export function accountsToChoose(choices: { vendors: readonly AccountChoice[] }): AccountChoice[] {
  return choices.vendors.filter((each) => each.accounts.length >= 2)
}

/** The Vendor accounts of a Project in Project settings: those it uses, as main last said, and those picked in the fields. */
export interface ProjectAccounts {
  used: Partial<Record<VendorId, string>>
  picked: Partial<Record<VendorId, string>>
}

/** The account the Project uses for `vendor`: the first without one named. */
export const usedAccount = ({ used }: ProjectAccounts, vendor: VendorId): string => used[vendor] ?? firstVendorAccountId(vendor)

/** The Vendors whose picked account is not the one the Project uses: only "Change account" applies it. */
export function unappliedAccounts(accounts: ProjectAccounts): VendorId[] {
  return (Object.keys(accounts.picked) as VendorId[]).filter((vendor) => accounts.picked[vendor] !== usedAccount(accounts, vendor))
}

type Listener = () => void

const listeners = new Set<Listener>()

/** Listens for requests of "Add project"; answers the function that stops listening. */
export function onAddProjectRequest(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Asks for "Add project", as "+" of Projects does. False when nothing listens (no shell on screen). */
export function requestAddProject(): boolean {
  for (const listener of [...listeners]) listener()
  return listeners.size > 0
}
