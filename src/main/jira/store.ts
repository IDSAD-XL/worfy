// The files of the Jira view (worfy-jira ticket 01; spec, the section on data): `<Project data folder>/jira/`, never the
// repository, in Full mode and in Silent mode alike.
//
//   settings.json               which Integration and site; no text of the team
//   epics/<id>/link.json        the Jira link: its row in In work; of the team's text the title alone
//   epics/<id>/snapshot.json    what worfy last read (./snapshot.ts): the team's text
//
// `<id>` is the id of the issue, digits, since a key changes when an issue moves. Each file has a `version`: one of a
// version this worfy does not know was written by a newer one, and is neither read, set aside nor overwritten. A write
// is atomic (writeJsonFile). Keys a newer worfy of the same version added stay (loose schemas). Later tickets add their
// files here with readVersioned and writeVersioned.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { jiraIdSchema, jiraRowSchema } from '../../shared/jira/types'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { removeTree } from '../storage/remove'
import { jiraSnapshotSchema, rowOf, type JiraSnapshot } from './snapshot'

/** The folder of the view in a Project's data folder: "Remove from list" deletes it (src/main/projects/store.ts). */
export const JIRA_DIR = 'jira'

const VERSION = 1

const settingsSchema = z.looseObject({
  version: z.literal(VERSION),
  integrationId: z.string().min(1),
  site: z.object({ id: z.string().min(1), url: z.string().min(1) }),
  /** The ids of the Integrations that were turned to «Read only» once (ticket 04). */
  readOnlyFor: z.array(z.string()).optional(),
})
export type JiraSettings = z.output<typeof settingsSchema>

const linkSchema = z.looseObject({ version: z.literal(VERSION), ...jiraRowSchema.shape, startedAt: z.iso.datetime() })
export type JiraLink = z.output<typeof linkSchema>

/** A file of a newer worfy: left as it is. */
export class NewerJiraFile extends Error {
  constructor() {
    super('A newer worfy wrote what is kept here of Jira. Update worfy on this machine to use it.')
  }
}

const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException | null)?.code ?? '')

/** Throws NewerJiraFile when `file` holds a version this worfy does not know. */
function checkVersion(file: string): void {
  let version: unknown
  try {
    version = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown } | null)?.version
  } catch (error) {
    // Not there, or not JSON: readJsonFile sets a damaged file aside.
    if (error instanceof SyntaxError || isMissing(error)) return
    throw error
  }
  if (version !== undefined && version !== VERSION) throw new NewerJiraFile()
}

const NEWER = Symbol('a file of a newer worfy')
const newerSchema = z.looseObject({ version: z.unknown().refine((version) => version !== undefined && version !== VERSION) }).transform((): typeof NEWER => NEWER)

/** The file by `schema`; undefined when it is not there or was damaged (set aside then). It is read and parsed once: a snapshot is megabytes. */
export function readVersioned<S extends z.ZodType>(file: string, schema: S): z.output<S> | undefined {
  const read = readJsonFile(file, z.union([newerSchema, schema]))
  if (read === NEWER) throw new NewerJiraFile()
  return read as z.output<S> | undefined
}

/** Writes the file whole, unless a newer worfy wrote the one there. */
export function writeVersioned<S extends z.ZodType>(file: string, schema: S, value: z.input<S>): void {
  checkVersion(file)
  write(file, schema, value)
}

function write<S extends z.ZodType>(file: string, schema: S, value: z.input<S>): void {
  writeJsonFile(file, schema, value, { compact: true, rename: moveWhenFree })
}

/** The files of one Project's Jira view, in its data folder `dataDir`. */
export class JiraStore {
  private readonly dir: string

  constructor(dataDir: string) {
    this.dir = join(dataDir, JIRA_DIR)
  }

  /** The folder of a Jira link; an id that is not digits, and a link to another folder, throw, so no id leads out of `epics/`. */
  private epicDir(id: string): string {
    const dir = join(this.dir, 'epics', jiraIdSchema.parse(id))
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink() === true) throw new Error('The folder worfy keeps this epic in is a link to another place. worfy does not follow it.')
    return dir
  }

  settings(): JiraSettings | undefined {
    return readVersioned(join(this.dir, 'settings.json'), settingsSchema)
  }

  /** Changes settings.json; what else it holds stays. */
  setSource(integrationId: string, site: JiraSettings['site']): void {
    writeVersioned(join(this.dir, 'settings.json'), settingsSchema, { ...this.settings(), version: VERSION, integrationId, site: { id: site.id, url: site.url } })
  }

  /** Every Jira link, the last started first, and how many a newer worfy wrote. */
  links(): { links: JiraLink[]; newer: number } {
    let entries: { name: string; isDirectory(): boolean }[]
    try {
      entries = readdirSync(join(this.dir, 'epics'), { withFileTypes: true })
    } catch (error) {
      if (isMissing(error)) return { links: [], newer: 0 }
      throw error
    }
    const links: JiraLink[] = []
    let newer = 0
    for (const entry of entries) {
      if (!entry.isDirectory() || !jiraIdSchema.safeParse(entry.name).success) continue
      try {
        const link = this.link(entry.name)
        if (link !== undefined) links.push(link)
      } catch (error) {
        if (!(error instanceof NewerJiraFile)) throw error
        newer += 1
      }
    }
    return { links: links.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt) || a.key.localeCompare(b.key)), newer }
  }

  /** The link; one whose file is damaged is made again from its snapshot, so the team's text never lies here without a row to unlink it by. */
  link(id: string): JiraLink | undefined {
    const link = readVersioned(join(this.epicDir(id), 'link.json'), linkSchema)
    if (link !== undefined) return link.id === id ? link : undefined
    const snapshot = this.snapshot(id)
    return snapshot?.epic.id === id ? { version: VERSION, startedAt: snapshot.readAt, ...rowOf(snapshot.epic) } : undefined
  }

  snapshot(id: string): JiraSnapshot | undefined {
    return readVersioned(join(this.epicDir(id), 'snapshot.json'), jiraSnapshotSchema)
  }

  /**
   * Keeps the link and its snapshot. The link goes first: a folder with the team's text and no link would be on the
   * disk with nothing in the view to delete it by. Both versions are checked before either write; of a new link both
   * files are kept, or neither.
   */
  save(link: JiraLink, snapshot: JiraSnapshot): void {
    const dir = this.epicDir(link.id)
    const isNew = !existsSync(dir)
    checkVersion(join(dir, 'link.json'))
    checkVersion(join(dir, 'snapshot.json'))
    try {
      write(join(dir, 'link.json'), linkSchema, link)
      write(join(dir, 'snapshot.json'), jiraSnapshotSchema, snapshot)
    } catch (error) {
      if (isNew) removeTree(dir)
      throw error
    }
  }

  /**
   * Deletes the folder of the link. `link.json` goes last: while Windows holds another file open this throws, the epic
   * stays In work, and Unlink can be pressed again. A link of a newer worfy is not deleted.
   */
  remove(id: string): void {
    const dir = this.epicDir(id)
    checkVersion(join(dir, 'link.json'))
    let names: string[] = []
    try {
      names = readdirSync(dir)
    } catch (error) {
      if (!isMissing(error)) throw error
    }
    for (const name of names) if (name !== 'link.json') removeTree(join(dir, name))
    removeTree(dir)
  }
}
