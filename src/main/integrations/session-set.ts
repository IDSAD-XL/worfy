// Which Integrations a Session of a Project gets (worfy-mcp-accounts ticket 01; spec, implementation decisions, «Model»;
// ADR-0111 items 2 and 7). The one place that decides it: the Claude Session (src/main/vendors/claude/query.ts), the Codex
// Session (src/main/vendors/codex/mcp.ts), Autopilot (the same Sessions, unattended) and the rows of a running Session
// (integrationRowFacts, proxy.ts) all ask here.
//
// A Session of Project P under Vendor account A gets an Integration of the Machine when
// - it is on in P: P's own entry (settings.json) is enabled, or the Integration is «On in: all» and P has no entry for it
//   (an entry with `enabled: false` turns it off in P — «Off here»);
// - it is allowed for A: «Accounts» of the Session's Vendor is All or names A. «Accounts» is stronger than «On in» and
//   than P's own entry (spec, advisor's decision 2);
// - for a Session no person is at (Autopilot), also «Available to Autopilot» in P. «On in: all» never sets it: a Project
//   without an entry has it off (advisor's decision 3).
//
// The account is the one P names for the Vendor (projectVendorAccount): a Session goes on only under the account its
// Project uses now (sameSessionAccount, the check before every resume — worfy-accounts ticket 06), so the two are one.
import { integrationAllowed, projectEntryOf, type Integration, type ProjectIntegration } from '../../shared/integrations/types'
import { projectVendorAccount } from '../../shared/projects/action-templates'
import type { VendorId } from '../../shared/vendors/vendor'
import { readProjectSettings } from '../projects/settings'

/** The Integrations of the Machine, as this module reads them: the store (src/main/integrations/store.ts) is one. */
export interface MachineIntegrations {
  list(): readonly Integration[]
}

export interface IntegrationsOnInput {
  /** The Project's own entries (`integrations` of its settings.json). */
  entries: readonly ProjectIntegration[]
  /** The Integrations of the Machine: an entry of an id it does not have is skipped. */
  integrations: readonly Integration[]
  vendor: VendorId
  /** The id of the Vendor account the Session runs under. */
  account: string
}

/**
 * The Project's entries of the Integrations on for a Session of `vendor` under `account`, before Autopilot's filter
 * (givenTo): the Project's own entries in their order, then the Integrations «On in: all» it has no entry for, in the
 * Machine's order, each as projectEntryOf makes it.
 */
export function integrationsOn(input: IntegrationsOnInput): ProjectIntegration[] {
  const machine = new Map(input.integrations.map((integration) => [integration.id, integration]))
  const own = input.entries.filter((entry) => machine.has(entry.id))
  const global = input.integrations.flatMap((integration) => {
    if (input.entries.some((entry) => entry.id === integration.id)) return []
    const entry = projectEntryOf(integration, input.entries)
    return entry === null ? [] : [entry]
  })
  return [...own, ...global].filter((entry) => {
    const integration = machine.get(entry.id)
    return entry.enabled && integration !== undefined && integrationAllowed(integration, input.vendor, input.account)
  })
}

/** Whether a Session gets an entry that is on: one a person is at always, one without a person only «Available to Autopilot». */
export const givenTo = (entry: ProjectIntegration, unattended: boolean): boolean => !unattended || entry.autopilot

/** integrationsOn for the Project whose data folder is `dataDir`: its entries and its account of `vendor`, read now. */
export function readIntegrationsOn(input: { dataDir: string; machine: MachineIntegrations; vendor: VendorId }): ProjectIntegration[] {
  const settings = readProjectSettings(input.dataDir)
  return integrationsOn({ entries: settings.integrations ?? [], integrations: input.machine.list(), vendor: input.vendor, account: projectVendorAccount(settings, input.vendor) })
}
