// The Integrations of this Machine (worfy-integrations ticket 03; ADR-0111). An Integration belongs to the Machine
// and a Project enables it (owner's answer Q2); which Project uses which is in the Project's settings.json
// (src/main/projects/settings.ts), not here.
//
// Two files in <WORFY_DATA_DIR>/integrations:
// - integrations.json — the list, with no secret in it, through json-file.ts: a write goes to a temporary file
//   and is renamed over the list, so a write cut short leaves the old list or the new one;
// - secrets.json — the tokens, the OAuth client and the secret variables of stdio servers, in a FileSecretStore of
//   its own (src/main/link/secrets.ts): 0600 in a 0700 folder, under `<id>:access`, `<id>:refresh`,
//   `<id>:client` and `<id>:env:<NAME>` (owner's answer Q3; not Electron's safeStorage, for the reason secrets.ts
//   gives). The folder is the one of the list, so the list sits in the 0700 folder too. The set of one Integration is
//   replaced in one write (replaceSecrets); the set of a refresh the disk refused is answered from memory until a write
//   goes through (replaceOrHoldSecrets; worfy-polish ticket 355).
// A label is unique on the Machine, compared without case and without the spaces around it.
// «On in» and «Accounts» of an Integration (worfy-mcp-accounts ticket 01) are kept in the list too; which Integrations a
// Session gets by them is src/main/integrations/session-set.ts.
// The server name of each Integration is kept there as well, given once (server-name.ts, worfy-polish ticket 329), with the
// names no longer anybody's (`retiredNames`); a list from before names gets them when it is first read.
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  integrationLabelSchema,
  integrationSchema,
  type Integration,
  type IntegrationAccounts,
  type IntegrationAuth,
  type IntegrationOnIn,
  type IntegrationSecretPart,
  type IntegrationSignIn,
  type IntegrationTransport,
} from '../../shared/integrations/types'
import type { VendorId } from '../../shared/vendors/vendor'
import { FileSecretStore, SECRET_DIR_MODE, type SecretStore } from '../link/secrets'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { dataRoot } from '../storage/paths'
import { freeServerName, nameWithId, serverNameSlug, withServerNames } from './server-name'
import { mainServiceEntry } from './service-entry'

export const INTEGRATIONS_FILE = 'integrations.json'
export const INTEGRATION_SECRETS_FILE = 'secrets.json'
/** How long after a refused write a held set is tried again, by a timer once and by reads from then on: every try blocks main. */
export const SECRETS_RETRY_MS = 1000

/** The time a store goes by: a clock that only goes forward, in milliseconds, and a timer; `after` answers how to clear it. */
export interface StoreClock {
  now(): number
  after(ms: number, run: () => void): () => void
}

const systemClock: StoreClock = {
  now: () => performance.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    // A write that waits does not keep worfy from quitting.
    timer.unref()
    return () => clearTimeout(timer)
  },
}

/** A set of secrets the disk refused: the change to write, the last try, and how to clear the timer of the next one. */
interface HeldSecrets {
  change: Readonly<Record<string, string | undefined>>
  triedAt: number
  clearTimer: () => void
}

const integrationsFileSchema = z.object({
  version: z.literal(1),
  integrations: z.array(integrationSchema),
  /**
   * Server names no Integration gets: of one removed or renamed since, and those that may have led to more than one
   * account before names were kept (server-name.ts). Absent: none.
   */
  retiredNames: z.array(z.string()).optional(),
  /** A list before this one was set aside as unreadable, so the names it gave are not known. Absent: none was. */
  earlierNamesUnknown: z.literal(true).optional(),
})

/** What the file of the list says: the Integrations with a name each, the names that go to nobody, `earlierNamesUnknown`. */
interface MachineList {
  integrations: (Integration & { serverName: string })[]
  retired: string[]
  unknown: boolean
}

/** The folder of the Machine's Integrations: <WORFY_DATA_DIR>/integrations. */
export function integrationsDir(root: string = dataRoot()): string {
  return join(root, 'integrations')
}

/** The key of a secret of Integration `id` in the secret store. */
export function secretKey(id: string, part: IntegrationSecretPart): string {
  return `${id}:${part}`
}

/** A label another Integration of the Machine already has. */
export class LabelTakenError extends Error {
  constructor(readonly label: string) {
    super(`an Integration named "${label}" is already on this Machine`)
  }
}

/** What Add integration gives: the service, the label and the way to sign in; the custom server also its transport. */
export interface NewIntegration {
  service: string
  label: string
  auth: IntegrationAuth
  /** Required for the custom server; a catalogue service takes its own address and refuses another. */
  transport?: IntegrationTransport
  /** The header the token goes in, for `header`. */
  headerName?: string
}

const sameLabel = (a: string, b: string): boolean => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()

/** Every secret of one Integration; a part left out or undefined is not kept. */
export type IntegrationSecrets = Readonly<Partial<Record<IntegrationSecretPart, string | undefined>>>

export class IntegrationStore {
  private readonly secrets: SecretStore
  /** By Integration id: what replaceOrHoldSecrets could not write, in memory only. */
  private readonly unwritten = new Map<string, HeldSecrets>()

  /** Does no I/O: the files are read on first use. */
  constructor(
    private readonly dir: string,
    secrets?: SecretStore,
    private readonly clock: StoreClock = systemClock,
  ) {
    this.secrets = secrets ?? new FileSecretStore(join(dir, INTEGRATION_SECRETS_FILE))
  }

  private get file(): string {
    return join(this.dir, INTEGRATIONS_FILE)
  }

  /** The Integrations of the Machine, in the order they were added. Read from the file on every call. */
  list(): Integration[] {
    return this.read().integrations
  }

  /**
   * The list with a server name each, and the names no longer anybody's. Names given here are written down at once; a
   * write that fails changes no name, since the same list gives the same ones.
   */
  private read(): MachineList {
    const file = readJsonFile(this.file, integrationsFileSchema)
    const { integrations, retired } = withServerNames(file?.integrations ?? [], file?.retiredNames)
    const unknown = file?.earlierNamesUnknown === true
    if (integrations.some((each, index) => each.serverName !== file?.integrations[index]?.serverName)) {
      try {
        this.write({ integrations, retired, unknown })
      } catch (error) {
        console.warn(`[integrations] the server names could not be kept: ${error instanceof Error ? error.name : 'an error'}`)
      }
    }
    return { integrations, retired, unknown }
  }

  /**
   * The Integrations of the Machine when the list is known whole: its file read as it is and none of it set aside as
   * unreadable (readJsonFile moves a damaged file or one of another version to `integrations.json.unreadable-…` and
   * reads as empty from then on). null otherwise: an empty list then is not the Machine's, and every Integration a
   * Project names would look removed (worfy-integrations ticket 08, Clean up).
   */
  wholeList(): Integration[] | null {
    const integrations = this.list()
    if (!existsSync(this.file)) return null
    return this.setAsideFile() === null ? integrations : null
  }

  /**
   * The name of a copy of the list set aside as unreadable (`integrations.json.unreadable-…`), the newest when there are
   * several; null when there is none. While one is there, Clean up waits (worfy-integrations ticket 09: Settings says so).
   */
  setAsideFile(): string | null {
    this.list()
    return this.asideFile()
  }

  /** setAsideFile without a read of the list first. */
  private asideFile(): string | null {
    if (!existsSync(this.dir)) return null
    const names = readdirSync(this.dir).filter((name) => name.startsWith(`${INTEGRATIONS_FILE}.unreadable-`)).sort()
    return names.at(-1) ?? null
  }

  get(id: string): Integration | undefined {
    return this.list().find((integration) => integration.id === id)
  }

  /** Keeps `integrations`; `retire` — a server name that is nobody's from now on. */
  private save(integrations: readonly Integration[], retire?: string): void {
    const { retired, unknown } = this.read()
    this.write({ integrations, retired: retire === undefined ? retired : [...retired, retire], unknown })
  }

  private write({ integrations, retired, unknown }: { integrations: readonly Integration[]; retired: readonly string[]; unknown: boolean }): void {
    // The folder holds secrets.json too: 0700 from the first write, whichever file comes first.
    mkdirSync(this.dir, { recursive: true, mode: SECRET_DIR_MODE })
    chmodSync(this.dir, SECRET_DIR_MODE)
    writeJsonFile(this.file, integrationsFileSchema, {
      version: 1,
      integrations: [...integrations],
      ...(retired.length === 0 ? {} : { retiredNames: [...retired] }),
      // Kept for good: the file set aside may be deleted by hand, and its names are as unknown after that.
      ...(unknown || this.asideFile() !== null ? { earlierNamesUnknown: true as const } : {}),
    })
  }

  private existing(id: string): Integration {
    const integration = this.get(id)
    if (integration === undefined) throw new Error(`no Integration ${id} on this Machine`)
    return integration
  }

  /**
   * A server name for `label` that no Integration of the Machine has or had. Once a list was set aside as unreadable the
   * names it gave are not known, and the slug may be one of them: the name then has a part of the id.
   */
  private freeName(label: string, id: string, { integrations, retired, unknown }: MachineList): string {
    const taken = new Set([...retired, ...integrations.map((each) => each.serverName)])
    return unknown || this.asideFile() !== null ? nameWithId(serverNameSlug(label), id, taken) : freeServerName(label, id, taken)
  }

  /** Adds an Integration under a new random id; a label taken on the Machine throws LabelTakenError. */
  add(input: NewIntegration): Integration {
    // A row of worfy's list or one from Claude plugins (worfy-connector-catalogue ticket 02): the way to sign in the
    // server told is one of the row's `auth`.
    const entry = mainServiceEntry(input.service)
    if (entry === undefined) throw new Error(`the catalogue has no service "${input.service}"`)
    if (!entry.auth.includes(input.auth)) throw new Error(`${entry.name} does not sign in with ${input.auth}`)
    let transport: IntegrationTransport
    if (entry.server.kind === 'http') {
      if (input.transport !== undefined && (input.transport.kind !== 'http' || input.transport.url !== entry.server.url)) {
        throw new Error(`${entry.name} has its own address, ${entry.server.url}`)
      }
      transport = { kind: 'http', url: entry.server.url }
    } else {
      if (input.transport === undefined) throw new Error('a custom server needs an address or a command')
      transport = input.transport
    }
    if (input.auth === 'header' && input.headerName === undefined) throw new Error('sign-in with a header needs the header name')
    const label = integrationLabelSchema.parse(input.label)
    const list = this.read()
    const { integrations } = list
    if (integrations.some((other) => sameLabel(other.label, label))) throw new LabelTakenError(label)
    let id = randomBytes(8).toString('hex')
    while (integrations.some((other) => other.id === id)) id = randomBytes(8).toString('hex')
    const integration = integrationSchema.parse({
      id,
      service: entry.key,
      label,
      serverName: this.freeName(label, id, list),
      transport,
      auth: input.auth,
      headerName: input.auth === 'header' ? (input.headerName ?? null) : null,
      signIn: null,
    })
    this.save([...integrations, integration])
    return integration
  }

  /**
   * Gives Integration `id` another label; one taken by another Integration of the Machine throws LabelTakenError. A label of
   * another slug brings another server name, and the one before goes to nobody.
   */
  rename(id: string, label: string): Integration {
    const was = this.existing(id)
    const next = integrationLabelSchema.parse(label)
    const list = this.read()
    const { integrations } = list
    if (integrations.some((other) => other.id !== id && sameLabel(other.label, next))) throw new LabelTakenError(next)
    const moved = serverNameSlug(next) !== serverNameSlug(was.label)
    const serverName = moved ? this.freeName(next, id, list) : was.serverName
    this.save(
      integrations.map((integration) => (integration.id === id ? { ...integration, label: next, serverName } : integration)),
      moved ? was.serverName : undefined,
    )
    return this.existing(id)
  }

  /** Sets «On in» of Integration `id` (worfy-mcp-accounts ticket 01): the Projects that turned it on, or every Project. */
  setOnIn(id: string, onIn: IntegrationOnIn): Integration {
    this.existing(id)
    this.save(this.list().map((integration) => (integration.id === id ? { ...integration, onIn } : integration)))
    return this.existing(id)
  }

  /**
   * Sets «Accounts» of Integration `id` for `vendor` (worfy-mcp-accounts ticket 01): every Vendor account, or the ids
   * named. Whether those accounts exist is the caller's to check (src/main/ipc/integrations.ts); the other Vendors' stay.
   */
  setAccounts(id: string, vendor: VendorId, accounts: IntegrationAccounts): Integration {
    this.existing(id)
    const list = accounts === 'all' ? 'all' : [...new Set(accounts)]
    this.save(this.list().map((integration) => (integration.id === id ? { ...integration, accounts: { ...integration.accounts, [vendor]: list } } : integration)))
    return this.existing(id)
  }

  /** Records what the last sign-in showed (null — signed out). Ticket 04 and 05 call it. */
  setSignIn(id: string, signIn: IntegrationSignIn | null): Integration {
    this.existing(id)
    this.save(this.list().map((integration) => (integration.id === id ? { ...integration, signIn } : integration)))
    return this.existing(id)
  }

  /** The secret parts an Integration may have: its tokens, its OAuth client and its secret variables. */
  private parts(integration: Integration): IntegrationSecretPart[] {
    const env = integration.transport.kind === 'stdio' ? integration.transport.secretEnv.map((name): IntegrationSecretPart => `env:${name}`) : []
    return ['access', 'refresh', 'client', ...env]
  }

  /** Keeps a secret of Integration `id`; a secret variable its transport does not name throws. The value is never in a message. */
  setSecret(id: string, part: IntegrationSecretPart, value: string): void {
    const integration = this.existing(id)
    if (!this.parts(integration).includes(part)) throw new Error(`Integration ${id} has no secret ${part}`)
    // With what an earlier write left unwritten, so a later retry does not put an older value back.
    this.secrets.update({ ...this.unwritten.get(id)?.change, [secretKey(id, part)]: value })
    this.forget(id)
  }

  /** The change that makes `secrets` the whole set of `integration`: every other part it may have is removed. */
  private wholeSet(integration: Integration, secrets: IntegrationSecrets): Record<string, string | undefined> {
    return Object.fromEntries(this.parts(integration).map((part) => [secretKey(integration.id, part), secrets[part]]))
  }

  /**
   * Makes `secrets` the whole set of Integration `id` in one write: the file has the new set or the one before, never a
   * part of either. A refused write throws and changes nothing, in memory neither.
   */
  replaceSecrets(id: string, secrets: IntegrationSecrets): void {
    this.secrets.update(this.wholeSet(this.existing(id), secrets))
    this.forget(id)
  }

  /**
   * replaceSecrets for a refresh and what the service refused: a refused write (the file held by an antivirus, a full
   * disk) does not throw. A service that rotates the refresh token has ended the old one by then, so the new set is
   * answered from memory and written a second later, or, refused then too, on a later read of a secret of `id`
   * (worfy-polish ticket 355). It lives as long as this run of worfy.
   */
  replaceOrHoldSecrets(id: string, secrets: IntegrationSecrets): void {
    const change = this.wholeSet(this.existing(id), secrets)
    try {
      this.replaceSecrets(id, secrets)
    } catch (error) {
      this.forget(id)
      const held: HeldSecrets = { change, triedAt: this.clock.now(), clearTimer: () => undefined }
      held.clearTimer = this.clock.after(SECRETS_RETRY_MS, () => void this.writeHeld(id, held))
      this.unwritten.set(id, held)
      // The error of the secret store names the file and the code, never a value.
      console.warn(`[integrations] ${id}: its sign-in is kept in memory until it can be written: ${error instanceof Error ? error.message : 'the write failed'}`)
    }
  }

  /** Forgets the set of Integration `id` held in memory, and its timer with it. */
  private forget(id: string): void {
    this.unwritten.get(id)?.clearTimer()
    this.unwritten.delete(id)
  }

  /** Tries to write `held`, the set of Integration `id` in memory; false when the disk still refuses it. */
  private writeHeld(id: string, held: HeldSecrets): boolean {
    try {
      this.secrets.update(held.change)
    } catch {
      // replaceOrHoldSecrets has said so in the log.
      held.triedAt = this.clock.now()
      return false
    }
    this.forget(id)
    return true
  }

  /** Whether a secret of Integration `id` is kept; the value itself never leaves main through here. */
  hasSecret(id: string, part: IntegrationSecretPart): boolean {
    return this.secret(id, part) !== undefined
  }

  /** The secret itself, for the proxy and the sign-in in main (tickets 04–06); never for a channel. */
  secret(id: string, part: IntegrationSecretPart): string | undefined {
    const held = this.unwritten.get(id)
    if (held !== undefined && (this.clock.now() - held.triedAt < SECRETS_RETRY_MS || !this.writeHeld(id, held))) return held.change[secretKey(id, part)]
    return this.secrets.get(secretKey(id, part))
  }

  /** Whether anything of a sign-in of Integration `id` is kept — a secret or the sign-in itself: what Sign out erases. */
  keepsSignIn(id: string): boolean {
    const integration = this.existing(id)
    return integration.signIn !== null || this.parts(integration).some((part) => this.hasSecret(id, part))
  }

  /**
   * Removes every secret of Integration `id`, in one write, and keeps the Integration: Sign out (ticket 04). What only the
   * memory has goes first, whether or not the write is refused; a refused one throws.
   */
  deleteSecrets(id: string): void {
    const integration = this.existing(id)
    this.forget(id)
    this.secrets.update(this.wholeSet(integration, {}))
  }

  /**
   * Removes Integration `id` and every secret of it. The secrets go first: a remove cut short leaves an
   * Integration without its sign-in, never a secret without its Integration. Its server name goes to nobody after it: a
   * conversation and its «Always allow» may still know the account by it.
   */
  remove(id: string): void {
    const integration = this.get(id)
    if (integration === undefined) return
    this.deleteSecrets(id)
    this.save(this.list().filter((other) => other.id !== id), integration.serverName)
  }
}

let machineStore: IntegrationStore | undefined

/** The Integrations of this Machine, in worfy's data folder. */
export function integrationStore(): IntegrationStore {
  machineStore ??= new IntegrationStore(integrationsDir())
  return machineStore
}
