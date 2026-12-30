// The Linked machine row of Health check (worfy-auth-check ticket 08): one row of this Machine, failed
// while a Linked machine answers with another certificate than the one remembered at linking, or while
// the link secrets file is set aside as unreadable (secrets.ts) — its tokens are gone, so every Linked
// machine needs linking again. The step links again by code, with «Link a machine…». After a lost secrets
// file it starts on the other Machine: this one has a new certificate, and a Linked machine refuses its id
// with another certificate until it is removed there (service.ts, checkPeerId), one failed attempt each time.
//
// What takes a problem off: a Machine linked again by code, a connection that opens to it or comes from it
// (the server takes one only with the remembered certificate), or its refusal of another link protocol, which
// it gives after showing that certificate; a Machine that is no longer linked. The secrets problem goes with
// the first Machine linked again or dialled with success after it: the store holds a working token again.
// Non-critical (src/shared/health/severity.ts): one Linked machine is gone, the rest of worfy works. The row
// names Machines and a file name, never a token.
import type { HealthReports } from '../first-run/health-reports'

/** The part of the Health check report the link tells. */
export type LinkHealthReports = Pick<HealthReports, 'reportFailure' | 'reportOk'>

/** The one key of the secrets problem among the Machine ids. */
const SECRETS = '\u0000secrets'

/** Of another certificate: only a dial finds one, and nobody dials a phone, so it is always between two computers. */
export const LINK_AGAIN_STEP = 'Link it again by code: open Link a machine… on both computers'

export const REMOVE_THERE_FIRST_STEP =
  'On each Linked machine first remove this one: Machines in its sidebar, the row of this Machine, Remove. Then link it again by code: open Link a machine… on both computers'

/** The same for a phone (worfy-mobile ticket 02): it shows no code of its own and has no sidebar. */
export const REMOVE_ON_PHONE_FIRST_STEP = 'On the iPhone first remove this computer in worfy. Then link it again with the code Link a machine… shows here'

/** What there is to do after a lost secrets file, for the Machines that are linked. */
function removeFirstStep({ computers, phones }: LinkedCount): string {
  if (phones === 0) return REMOVE_THERE_FIRST_STEP
  return computers === 0 ? REMOVE_ON_PHONE_FIRST_STEP : `${REMOVE_THERE_FIRST_STEP}. ${REMOVE_ON_PHONE_FIRST_STEP}`
}

/** How many of the Linked machines are computers, and how many phones. */
export interface LinkedCount {
  computers: number
  phones: number
}

export class LinkHealth {
  private readonly problems = new Map<string, string>()

  constructor(
    private readonly reports: LinkHealthReports | undefined,
    private readonly linked: () => LinkedCount,
  ) {}

  /** The secrets file could not be read and was set aside as `name`. */
  secretsSetAside(name: string): void {
    this.set(SECRETS, `the link secrets file could not be read and was set aside as ${name}: the tokens of the Linked machines are gone`)
  }

  /** Machine `machine` answered with another certificate than the one remembered at linking. */
  certificateChanged(machine: { id: string; name: string }): void {
    this.set(machine.id, `${machine.name} answered with another certificate than the one remembered at linking`)
  }

  /** Machine `id` was linked again by code, or a connection to it opened: it works, and so do the secrets. */
  linkedAgain(id: string): void {
    const had = this.problems.delete(id)
    if (this.problems.delete(SECRETS) || had) this.tell()
  }

  /**
   * Nothing to fix with Machine `id` any more: it is no longer linked, or it showed the
   * remembered certificate (service.ts, certificateProved). The secrets problem stays: neither shows that a token of this side works.
   */
  settled(id: string): void {
    if (this.problems.delete(id)) this.tell()
  }

  private set(key: string, reason: string): void {
    if (this.problems.get(key) === reason) return
    this.problems.set(key, reason)
    this.tell()
  }

  private tell(): void {
    if (this.reports === undefined) return
    if (this.problems.size === 0) {
      this.reports.reportOk('linked-machine', undefined)
      return
    }
    this.reports.reportFailure('linked-machine', undefined, [...this.problems.values()].join('; '), this.problems.has(SECRETS) ? removeFirstStep(this.linked()) : LINK_AGAIN_STEP, [{ id: 'link-machine', label: 'Link a machine…' }])
  }
}
