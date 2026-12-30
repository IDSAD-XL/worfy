// The Vendor account of a Project (worfy-accounts ticket 05; CONTEXT.md, Vendor account): one per Vendor, kept in the
// field `vendorAccounts` of the Project's settings.json (src/main/projects/settings.ts). A Vendor the field does not name
// uses its first account (projectVendorAccount, src/shared/projects/action-templates.ts).
//
// Owner's decision 14: once a Vendor gets its second account, every Project of the Machine gets the first account
// written into the field — an explicit binding, so adding an account moves no Project. addMachineVendorAccount is the
// Add account of the Machine that does it; the channel of Add account (Settings → Vendors) calls it.
//
// Owner's decision 7, advisor's decisions 8 and 9: a change stops the Project's running Sessions of that Vendor, and only
// after a confirmation that names them; while an Autopilot run of the Project goes on, nothing changes until the run is
// stopped. The account is written after the Sessions stopped, so none of them goes on under the old account with
// the new one recorded. A Linked machine changes it with Full access (`projects.accounts.set` is `project`/`write`).
//
// The consent (Accept) of the Project's Schedules is not touched here: whether an account change takes it back is an
// open question to the owner (ADR-0118, item 3: its fingerprint holds the text, the Project, the Vendor and the model,
// no account). Until the answer this module writes only the Project's settings.json.
import { projectVendorAccount, type ProjectSettings } from '../../shared/projects/action-templates'
import type { AccountChange, ProjectAccountChoices, ReturnedSession, RunningSession } from '../../shared/ipc/projects'
import type { NewVendorAccount, VendorAccount } from '../../shared/vendors/account'
import { VENDOR_IDS, type VendorId } from '../../shared/vendors/vendor'
import { queueRefusal } from '../agent/resume'
import type { TakeQueue } from '../agent/returned-queue'
import type { VendorAccountStore } from '../vendors/accounts-store'
import { projectOfFolder } from './project-of-folder'
import { readProjectSettings, readProjectVendorAccounts, writeProjectVendorAccounts } from './settings'
import type { StoredProject } from './store'

/** The Projects of the Machine and their data folders (ProjectStore). */
export interface AccountProjects {
  list(): readonly StoredProject[]
  dataDir(projectId: string): string
}

/** A live Session of the app: where it runs, what the confirmation says of it, and its Vendor (null: not known). */
export interface LiveProjectSession extends RunningSession {
  cwd: string
  vendor: VendorId | null
}

/**
 * The live Sessions of the app (SessionRegistry): `close` closes them and answers at once; `ended` settles once their
 * processes have exited. With `take` it answers what waited in the queues of those on a Node; when `take` throws, no
 * Session closes and every queue is as it was.
 */
export interface ProjectSessions {
  list(): readonly LiveProjectSession[]
  close(sessionIds: readonly string[], take?: TakeQueue): { returned: ReturnedSession[]; ended: Promise<unknown> }
}

export interface ProjectAccountsDeps {
  projects: AccountProjects
  /** Every Vendor account of the Machine (VendorAccountStore.list). */
  accounts(): readonly VendorAccount[]
  sessions(): Promise<ProjectSessions>
  /** Whether an Autopilot run of the Project goes on: running, or waiting for its Orchestrator. */
  autopilotRuns(projectId: string): Promise<boolean>
}

/**
 * Writes the first account of `vendor` into every Project of the Machine that names none for it, once the Vendor has two
 * accounts or more; with one, writes nothing. Answers the ids of the Projects it wrote.
 */
export function bindProjectsToFirstAccount(projects: AccountProjects, accounts: readonly VendorAccount[], vendor: VendorId): string[] {
  const ofVendor = accounts.filter((account) => account.vendor === vendor)
  const first = ofVendor[0]
  if (ofVendor.length < 2 || first === undefined) return []
  const bound: string[] = []
  for (const project of projects.list()) {
    const dir = projects.dataDir(project.id)
    if (readProjectVendorAccounts(dir)[vendor] !== undefined) continue
    writeProjectVendorAccounts(dir, { [vendor]: first.id })
    bound.push(project.id)
  }
  return bound
}

/**
 * Add account of the Machine: the account added to `store`, then every Project bound to the first account of its Vendor
 * (owner's decision 14). A refusal of the store (a label or folder taken, no label for the first account) throws, and
 * no Project is written.
 */
export function addMachineVendorAccount(store: Pick<VendorAccountStore, 'add' | 'list'>, projects: AccountProjects, input: NewVendorAccount): VendorAccount {
  const added = store.add(input)
  bindProjectsToFirstAccount(projects, store.list(), added.vendor)
  return added
}

/**
 * The names of the Projects of the Machine whose settings name account `accountId`, for Remove of Settings → Vendors.
 * A Project that names none uses the first account of each Vendor, which cannot be removed.
 */
export function projectsUsingAccount(projects: AccountProjects, accountId: string): string[] {
  return projects
    .list()
    .filter((project) => Object.values(readProjectVendorAccounts(projects.dataDir(project.id))).includes(accountId))
    .map((project) => project.name)
}

/** The accounts of each Vendor in the Machine's order, labels only. */
export function accountChoices(accounts: readonly VendorAccount[]): ProjectAccountChoices {
  return {
    vendors: VENDOR_IDS.map((vendor) => ({
      vendor,
      accounts: accounts.filter((account) => account.vendor === vendor).map((account) => ({ id: account.id, label: account.label })),
    })),
  }
}

export class ProjectAccounts {
  /** The Sessions a change stopped that still end, by Project: no account is written before they have. */
  private readonly ending = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: ProjectAccountsDeps) {}

  choices(): ProjectAccountChoices {
    return accountChoices(this.deps.accounts())
  }

  /**
   * The accounts "Add project" chose for a Project new to the list, each checked to be one of the Machine's accounts of
   * its Vendor; throws for any other.
   */
  checked(chosen: Partial<Record<VendorId, string>>): Partial<Record<VendorId, string>> {
    for (const vendor of VENDOR_IDS) {
      const id = chosen[vendor]
      if (id !== undefined) this.account(vendor, id)
    }
    return chosen
  }

  /**
   * Writes the accounts "Add project" chose (checked before the add) into the settings of Project `projectId`. One
   * removed since that check falls back to the first account of its Vendor: the Project is in the list already, and a
   * refusal here would leave it there inactive.
   */
  bindNew(projectId: string, chosen: Partial<Record<VendorId, string>>): void {
    const all = this.deps.accounts()
    const accounts: Partial<Record<VendorId, string>> = {}
    for (const vendor of VENDOR_IDS) {
      const id = chosen[vendor]
      if (id === undefined) continue
      const kept = all.some((each) => each.id === id && each.vendor === vendor)
      const fallback = all.find((each) => each.vendor === vendor)?.id
      if (kept) accounts[vendor] = id
      else if (fallback !== undefined) accounts[vendor] = fallback
    }
    if (Object.keys(accounts).length > 0) writeProjectVendorAccounts(this.deps.projects.dataDir(projectId), accounts)
  }

  /**
   * Moves Project `projectId` to account `accountId` of `vendor` (projects.accounts.set): `autopilot` while a run of
   * the Project goes on; `confirm` with the Project's running Sessions of that Vendor (and those whose Vendor is not
   * known) while `stop` does not name each of them; else those Sessions are stopped and the account written. `take`: what
   * the caller gets of a person's messages in their queues, to put them back into the fields of the Nodes, as Close of a
   * Session Node does. It gets them before the Sessions have ended (`stopped`), so that no message is in this call alone
   * for seconds, and calls again for the account. Messages nobody would put back refuse the change, and nothing stops
   * (worfy-polish ticket 581).
   */
  async change(projectId: string, vendor: VendorId, accountId: string, stop: readonly string[], take?: TakeQueue): Promise<AccountChange> {
    const project = this.deps.projects.list().find((each) => each.id === projectId)
    if (project === undefined) throw new Error(`no Project ${projectId} on this Machine`)
    this.account(vendor, accountId)
    const dir = this.deps.projects.dataDir(project.id)
    // The account the Project uses already: no Session runs under another one, so none stops; it is only named.
    if (projectVendorAccount(readProjectSettings(dir), vendor) === accountId) {
      writeProjectVendorAccounts(dir, { [vendor]: accountId })
      return changed(readProjectSettings(dir))
    }
    await this.ending.get(project.id)
    if (await this.deps.autopilotRuns(project.id)) return { status: 'autopilot' }
    const sessions = await this.deps.sessions()
    const running = this.running(sessions, project, vendor)
    if (running.some((session) => !stop.includes(session.sessionId))) {
      return { status: 'confirm', sessions: running.map(named) }
    }
    for (const { name, node, waiting = 0 } of running) {
      const refusal = take === undefined || node === undefined ? queueRefusal({ personsWaiting: waiting }) : null
      if (refusal !== null) throw new Error(`${name}: ${refusal}`)
    }
    if (running.length > 0) {
      const { returned, ended } = sessions.close(
        running.map((session) => session.sessionId),
        take,
      )
      const ending = this.waitFor(project.id, ended)
      if (take !== undefined) return { status: 'stopped', returned }
      await ending
    }
    // Something may have started while they stopped: a run is offered to stop first again, and a Session is named in a
    // new confirmation; the account never changes under it unasked. Another window may have stopped the Sessions while this
    // call read what goes on: they are waited for here too (worfy-polish ticket 603).
    do {
      await this.ending.get(project.id)
      if (await this.deps.autopilotRuns(project.id)) return { status: 'autopilot' }
    } while (this.ending.has(project.id))
    const started = this.running(sessions, project, vendor)
    if (started.length > 0) return { status: 'confirm', sessions: started.map(named) }
    writeProjectVendorAccounts(dir, { [vendor]: accountId })
    return changed(readProjectSettings(dir))
  }

  /** Keeps `ended` for every change of the Project's account until it settles, with what still ends there already. */
  private waitFor(projectId: string, ended: Promise<unknown>): Promise<unknown> {
    const ending = Promise.allSettled([this.ending.get(projectId), ended]).then(() => {
      if (this.ending.get(projectId) === ending) this.ending.delete(projectId)
    })
    this.ending.set(projectId, ending)
    return ending
  }

  /** The live Sessions in Project `project` — of nested Projects, the deepest holds a Session — on `vendor` or an unknown one. */
  private running(sessions: ProjectSessions, project: StoredProject, vendor: VendorId): LiveProjectSession[] {
    const all = this.deps.projects.list()
    return sessions.list().filter((session) => (session.vendor === null || session.vendor === vendor) && projectOfFolder(all, session.cwd)?.id === project.id)
  }

  /** The account `id` of `vendor` on this Machine; throws for any other. */
  private account(vendor: VendorId, id: string): VendorAccount {
    const account = this.deps.accounts().find((each) => each.id === id && each.vendor === vendor)
    if (account === undefined) throw new Error(`no ${vendor} account ${id} on this Machine`)
    return account
  }
}

const named = ({ sessionId, name, node, waiting }: LiveProjectSession): RunningSession => ({ sessionId, name, ...(node === undefined ? {} : { node }), ...(waiting === undefined ? {} : { waiting }) })

const changed = (settings: ProjectSettings) => ({ status: 'changed' as const, settings })
