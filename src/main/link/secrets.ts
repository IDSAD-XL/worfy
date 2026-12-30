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
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { moveWhenFree } from '../storage/move'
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
 * parser's error, and V8's JSON errors quote the text, which here is a secret. Of a file that cannot
 * be read as secrets it gives the text, `damaged`, and leaves it where it is.
 */
function readSecrets(file: string, owner: string): { secrets: Record<string, string> } | { damaged: string } {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { secrets: {} }
    throw new Error(`could not read the ${owner} secrets file ${file}: ${error instanceof Error && 'code' in error ? String(error.code) : 'read failed'}`, { cause: error })
  }
  let parsed: z.output<typeof secretsSchema> | undefined
  try {
    const result = secretsSchema.safeParse(JSON.parse(text))
    if (result.success) parsed = result.data
  } catch {
    parsed = undefined
  }
  return parsed === undefined ? { damaged: text } : { secrets: { ...parsed.secrets } }
}

/** A name for `file` set aside, not taken yet: `<name>.unreadable-<time>`. */
function asideName(file: string): string {
  const base = `${file}.unreadable-${new Date().toISOString().replace(/[:.]/g, '-')}`
  let target = base
  for (let n = 1; existsSync(target); n++) target = `${base}-${n}`
  return target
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
      this.cache = 'damaged' in read ? this.startAfter(read.damaged) : read.secrets
    }
    return this.cache
  }

  /**
   * Sets the damaged file aside, and gives what the store starts with. What AfterSetAside makes is written over the file,
   * once a copy of it lies beside: its place is never empty, where a new start of worfy would take it that nothing was
   * lost. When that cannot be done the damaged file is still there: the read throws, and the next one tries again.
   */
  private startAfter(damaged: string): Record<string, string> {
    const target = asideName(this.file)
    const secrets = this.afterSetAside(damaged, basename(target))
    if (Object.keys(secrets).length === 0) moveWhenFree(this.file, target)
    else {
      copyFileSync(this.file, target, constants.COPYFILE_EXCL)
      try {
        this.write(secrets)
      } catch (error) {
        removeFile(target)
        throw error
      }
    }
    console.warn(`[${this.owner}] ${this.file} could not be read and was moved to ${basename(target)}; the ${this.owner} secrets start empty`)
    this.setAsideAs = basename(target)
    return secrets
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
      moveWhenFree(temporary, this.file)
    } catch (error) {
      removeFile(temporary)
      throw new Error(`could not write the ${this.owner} secrets file ${this.file}: ${error instanceof Error && 'code' in error ? String(error.code) : 'write failed'}`, { cause: error })
    }
  }
}
