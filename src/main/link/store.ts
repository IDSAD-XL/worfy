// The list of Linked machines (ADR-0052, points 2 and 4): link/linked.json in worfy's data folder,
// read and written through json-file.ts. Per Machine: its id and name, the address and port it was
// last seen at, the SHA-256 fingerprint of its certificate as this side saw it while linking, the
// SHA-256 hash of the token this side issued to it (the incoming token; never the token itself),
// and the secret-store key of the token this side presents to it (the outgoing token).
//
// Two names of the Machine are kept apart from the address (worfy-link ticket 36): its mDNS name
// (`<host>.local`) and its MagicDNS name (`<host>.<tailnet>.ts.net`). A dial tries them when the
// address does not answer (service.ts, connect). Either is kept when it was the address, and so
// stays when an address from Bonjour or the socket replaces it; the `.local` name is also learnt
// from a Bonjour announcement at the address of an open connection (LinkService.learnLocalName).
//
// The platform is the one the Machine named last (worfy-mobile ticket 02): read here, it is known without a connection. A
// record without one is of a computer. Of a phone the time it was last connected is kept too: a phone is mostly away.
import { createHash, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { LINK_PLATFORMS } from '../../shared/ipc/link'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

/**
 * The port in the record of a phone, which listens nowhere: `discard`, where nobody answers. Nobody dials it. A number,
 * not null: a build before worfy-mobile ticket 02, started again after an Update back, would set the whole list aside.
 */
export const PORT_OF_NONE = 9

const linkedMachineSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  address: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  fingerprint: z.string().regex(/^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/),
  incomingTokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  outgoingTokenKey: z.string().min(1),
  linkedAt: z.string(),
  localName: z.string().min(1).optional(),
  tailnetName: z.string().min(1).optional(),
  // A value this build cannot read costs the value, not the list.
  platform: z.enum(LINK_PLATFORMS).optional().catch(undefined),
  /** Milliseconds since epoch; of a phone alone. */
  lastSeen: z.number().optional().catch(undefined),
})

const linkedFileSchema = z.object({ version: z.literal(1), machines: z.array(linkedMachineSchema) })

export type LinkedMachineRecord = z.output<typeof linkedMachineSchema>

/** SHA-256 of a token, hex: what this side keeps of a token it issued. */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** The names a record keeps apart from its address. */
export type LinkedMachineNames = Pick<LinkedMachineRecord, 'localName' | 'tailnetName'>

/** `address` as the name it keeps, when it is an mDNS or a MagicDNS name; {} for an IP address or another name. */
export function namesOf(address: string): LinkedMachineNames {
  const name = address.toLowerCase().replace(/\.$/, '')
  if (name.endsWith('.local')) return { localName: name }
  if (name.endsWith('.ts.net')) return { tailnetName: name }
  return {}
}

/** The secret-store key of the token presented to Machine `id`. */
export const outgoingTokenKey = (id: string): string => `outgoing:${id}`

export class LinkedMachineStore {
  private readonly file: string
  private machines: LinkedMachineRecord[]
  /** A touch() is in memory alone: its write was refused. */
  private unwritten = false

  /** `warn`: a write of touch() was refused; console.warn by default. */
  constructor(
    linkDir: string,
    private readonly warn: (message: string) => void = (message) => console.warn(message),
  ) {
    this.file = join(linkDir, 'linked.json')
    this.machines = readJsonFile(this.file, linkedFileSchema)?.machines ?? []
  }

  list(): LinkedMachineRecord[] {
    return this.machines.map((machine) => ({ ...machine }))
  }

  get(id: string): LinkedMachineRecord | undefined {
    const found = this.machines.find((machine) => machine.id === id)
    return found === undefined ? undefined : { ...found }
  }

  /** The Machine whose incoming token is `token`, compared by hash in constant time. */
  byToken(token: string): LinkedMachineRecord | undefined {
    const hash = Buffer.from(tokenHash(token), 'hex')
    const found = this.machines.find((machine) => timingSafeEqual(Buffer.from(machine.incomingTokenHash, 'hex'), hash))
    return found === undefined ? undefined : { ...found }
  }

  /** Adds a Machine or replaces the one with its id (linking again). */
  put(record: LinkedMachineRecord): void {
    this.save([...this.machines.filter((machine) => machine.id !== record.id), { ...record, ...namesOf(record.address) }])
  }

  /**
   * Updates the address, port, Machine name, `.local` name or platform the Machine was last seen with, or the time a
   * phone was; nothing when it is gone. The old address and the new one, when they are names, are kept as such.
   *
   * Never throws: where a Machine was last seen is no reason to refuse it. A write the disk refuses (it is full, or an
   * antivirus holds the file on Windows) is a line of the journal; the change counts in memory, and the next touch(), of
   * any Machine and with nothing new in it too, or the next put() or remove() writes it (worfy-polish ticket 523).
   */
  touch(id: string, change: Partial<Pick<LinkedMachineRecord, 'address' | 'port' | 'name' | 'localName' | 'tailnetName' | 'platform' | 'lastSeen'>>): void {
    const current = this.machines.find((machine) => machine.id === id)
    if (current === undefined) return
    const next = { ...current, ...namesOf(current.address), ...change }
    Object.assign(next, namesOf(next.address))
    const keys = ['address', 'port', 'name', 'localName', 'tailnetName', 'platform', 'lastSeen'] as const
    if (!this.unwritten && keys.every((key) => next[key] === current[key])) return
    const machines = this.machines.map((machine) => (machine.id === id ? next : machine))
    try {
      this.save(machines)
    } catch (error) {
      this.machines = machines
      this.unwritten = true
      this.warn(`[link] where Machine ${id} (${next.name}) was last seen could not be saved; it is kept in memory and written at the next connection: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Forgets Machine `id`; true when it was there. */
  remove(id: string): boolean {
    if (!this.machines.some((machine) => machine.id === id)) return false
    this.save(this.machines.filter((machine) => machine.id !== id))
    return true
  }

  private save(machines: LinkedMachineRecord[]): void {
    writeJsonFile(this.file, linkedFileSchema, { version: 1, machines })
    this.machines = machines
    this.unwritten = false
  }
}
