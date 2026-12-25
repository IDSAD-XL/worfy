// The secrets of the link (ADR-0052, point 4): the private key of this Machine and the outgoing
// tokens, those this Machine presents to its Linked machines. Both are needed as they are, so they
// cannot be stored as hashes; the incoming tokens, those this Machine issued, are kept in store.ts
// as SHA-256 hashes only.
//
// Where: a JSON file in worfy's data folder, link/secrets.json, readable by the owner only (0600, in
// a 0700 folder) — the way ssh keeps its keys. Not Electron's safeStorage: on macOS it keeps its key
// in the Keychain under the app's code signature, and worfy's ad-hoc signature (electron-builder.yml)
// changes with every build, so the Keychain would ask for access after each update of the stable
// copy; tests and CI have no safeStorage at all. The choice sits behind SecretStore, so a store over
// safeStorage (or DPAPI on Windows) replaces this one without touching the rest of the link.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { removeFile } from '../storage/remove'

/** A key-value store of secret strings. Keys name what the secret is (`machine-key`, `outgoing:<id>`). */
export interface SecretStore {
  get(key: string): string | undefined
  set(key: string, value: string): void
  delete(key: string): void
  /** Keeps every value of `changes` and removes every key given as undefined, in one write: all of it, or none. */
  update(changes: Readonly<Record<string, string | undefined>>): void
  /** The file the stored secrets were set aside as, unreadable; null or absent when they read. */
  readonly setAside?: string | null
}

/** A SecretStore that also lists its keys: the Masking store walks its Session tables (worfy-prompt-privacy ticket 04). */
export interface ListedSecretStore extends SecretStore {
  keys(): string[]
}

const secretsSchema = z.object({ version: z.literal(1), secrets: z.record(z.string(), z.string()) })

/** File mode of the secrets file and of its folder. */
export const SECRET_FILE_MODE = 0o600
export const SECRET_DIR_MODE = 0o700

let temporaryCounter = 0

/**
 * Reads the secrets file. Not through json-file.ts: its message on an unreadable file quotes the
 * parser's error, and V8's JSON errors quote the text, which here is a secret. A file that cannot
 * be read as secrets is set aside under `<name>.unreadable-<time>` with a message that names the
 * file only, and the store starts empty; `setAside` is the name of the file it was set aside as, `damaged` its text.
 */
function readSecrets(file: string, owner: string): { secrets: Record<string, string>; setAside: string | null; damaged?: string } {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { secrets: {}, setAside: null }
    throw new Error(`could not read the ${owner} secrets file ${file}: ${error instanceof Error && 'code' in error ? String(error.code) : 'read failed'}`, { cause: error })
  }
  let parsed: z.output<typeof secretsSchema> | undefined
  try {
    const result = secretsSchema.safeParse(JSON.parse(text))
    if (result.success) parsed = result.data
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) return { secrets: { ...parsed.secrets }, setAside: null }
  const base = `${file}.unreadable-${new Date().toISOString().replace(/[:.]/g, '-')}`
  let target = base
  for (let n = 1; existsSync(target); n++) target = `${base}-${n}`
  renameSync(file, target)
  console.warn(`[${owner}] ${file} could not be read and was moved to ${basename(target)}; the ${owner} secrets start empty`)
  return { secrets: {}, setAside: basename(target), damaged: text }
}

/** What a store starts with in place of a file set aside: made of the damaged text and the name it is kept under. */
export type AfterSetAside = (damaged: string, setAside: string) => Record<string, string>

/** The secrets file in `file`, 0600; read once, then kept in memory and written whole on each change. */
export class FileSecretStore implements ListedSecretStore {
  private cache: Record<string, string> | undefined
  private setAsideAs: string | null = null

  /** `owner` names the secrets in the log line and the errors: `link` by default, `masking` for the Masking store. */
  constructor(
    private readonly file: string,
    private readonly owner: string = 'link',
    private readonly afterSetAside: AfterSetAside = () => ({}),
  ) {}

  /**
   * The name of the file the secrets file was set aside as when it could not be read; null before the
   * first read and after one that read. The Linked machine row of Health check names it (worfy-auth-check ticket 08).
   */
  get setAside(): string | null {
    return this.setAsideAs
  }

  private load(): Record<string, string> {
    if (this.cache === undefined) {
      const read = readSecrets(this.file, this.owner)
      if (read.setAside !== null && read.damaged !== undefined) this.startAfter(read.damaged, read.setAside, read.secrets)
      this.cache = read.secrets
      this.setAsideAs = read.setAside
    }
    return this.cache
  }

  /**
   * Puts what AfterSetAside makes into `secrets` and on the disk at once: a new start of worfy finds no damaged file at its
   * place, and would not know. When it cannot be written the damaged file goes back there: the read throws, and the next one
   * tries again.
   */
  private startAfter(damaged: string, setAside: string, secrets: Record<string, string>): void {
    try {
      Object.assign(secrets, this.afterSetAside(damaged, setAside))
      if (Object.keys(secrets).length > 0) this.write(secrets)
    } catch (error) {
      renameSync(join(dirname(this.file), setAside), this.file)
      throw error
    }
  }

  get(key: string): string | undefined {
    return this.load()[key]
  }

  keys(): string[] {
    return Object.keys(this.load())
  }

  set(key: string, value: string): void {
    this.update({ [key]: value })
  }

  delete(key: string): void {
    this.update({ [key]: undefined })
  }

  update(changes: Readonly<Record<string, string | undefined>>): void {
    const current = this.load()
    const next = { ...current }
    let changed = false
    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined) next[key] = value
      else if (key in current) delete next[key]
      else continue
      changed = true
    }
    // Only keys that are not there to remove: nothing to write.
    if (!changed) return
    this.write(next)
    this.cache = next
  }

  /** Atomic write, like json-file.ts, but the temporary file is created 0600, so no moment exposes it. */
  private write(secrets: Record<string, string>): void {
    const directory = dirname(this.file)
    mkdirSync(directory, { recursive: true, mode: SECRET_DIR_MODE })
    chmodSync(directory, SECRET_DIR_MODE)
    const temporary = join(directory, `.${basename(this.file)}.${process.pid}.${temporaryCounter++}.tmp`)
    try {
      writeFileSync(temporary, `${JSON.stringify({ version: 1, secrets }, null, 2)}\n`, { mode: SECRET_FILE_MODE })
      chmodSync(temporary, SECRET_FILE_MODE)
      renameSync(temporary, this.file)
    } catch (error) {
      removeFile(temporary)
      throw new Error(`could not write the ${this.owner} secrets file ${this.file}: ${error instanceof Error && 'code' in error ? String(error.code) : 'write failed'}`, { cause: error })
    }
  }
}
