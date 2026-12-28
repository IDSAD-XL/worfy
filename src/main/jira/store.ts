// The files of the Jira view (worfy-jira ticket 01; spec, the section on data): `<Project data folder>/jira/`, never the
// repository, in Full mode and in Silent mode alike.
//
//   settings.json               which Integration and site, the fields that are off; no text of the team
//   epics/<id>/link.json        the Jira link: its row in In work; of the team's text the title alone
//   epics/<id>/snapshot.json    what worfy last read (./snapshot.ts): the team's text
//   epics/<id>/base.json        the snapshot Triage, or the Research after it, was made of: the team's text
//   epics/<id>/scoping.json     the facts, quotes and answers of Triage and Research (scopingSchema), after Masking
//   epics/<id>/scoping.md       the same as a text (./scoping-text.ts), without what reads like an instruction to an agent
//   epics/<id>/answers.json     what the person decided on the Scoping screen (src/shared/jira/plan-state.ts), with the number
//                               of the write; their own words after Masking
//   epics/<id>/plans/<Epic>.json  an accepted plan: its stories as Jira had them then, the team's text. Read here; ticket 08 writes it
//   epics/<id>/placeholders.json  the table of placeholders with the real values: 0600 in a 0700 folder
//
// `<id>` is the id of the issue, digits, since a key changes when an issue moves. Each file has a `version`: one of a
// version this worfy does not know was written by a newer one, and is neither read, set aside nor overwritten. A write
// is atomic (writeJsonFile). Keys a newer worfy of the same version added stay (loose schemas). Later tickets add their
// files here with readVersioned and writeVersioned.
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { decisionsSchema, NO_DECISIONS, type Decisions } from '../../shared/jira/plan-state'
import { researchSchema } from '../../shared/jira/scoping'
import { suspiciousSchema, triageSchema } from '../../shared/jira/triage'
import { jiraIdSchema, jiraKeySchema, jiraRowSchema } from '../../shared/jira/types'
import { PlaceholderTable } from '../../shared/masking/placeholders'
import { saveFailure } from '../layout/save-retry'
import { FileSecretStore } from '../link/secrets'
import { readJsonFile, setAsidesOf, writeJsonFile } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { removeFile, removeTree } from '../storage/remove'
import { projectOf, type JiraChoices } from './context'
import { keysOf, movedKeys, withKeys } from './moved'
import { scopingText } from './scoping-text'
import { issueSchema, jiraSnapshotSchema, rowOf, type JiraSnapshot } from './snapshot'

/** The folder of the view in a Project's data folder: "Remove from list" deletes it (src/main/projects/store.ts). */
export const JIRA_DIR = 'jira'

const VERSION = 1

const settingsSchema = z.looseObject({
  version: z.literal(VERSION),
  integrationId: z.string().min(1),
  site: z.object({ id: z.string().min(1), url: z.string().min(1) }),
  /** The ids of the Integrations that were turned to «Read only» once (ticket 04). */
  readOnlyFor: z.array(z.string()).optional(),
  /** The ids of the team's own fields that are off, by the project of Jira: `example.atlassian.net/PROJ` (ticket 03). */
  fieldsOff: z.record(z.string(), z.array(z.string())).optional(),
  /** The hosts the site had before it was renamed: what was read then still names them (ticket 20). */
  formerHosts: z.array(z.string()).optional(),
})
export type JiraSettings = z.output<typeof settingsSchema>

const linkSchema = z.looseObject({
  version: z.literal(VERSION),
  ...jiraRowSchema.shape,
  startedAt: z.iso.datetime(),
  /** The link was made again from its snapshot: `startedAt` is the time of a read, and when the work began is not known. */
  startLost: z.literal(true).optional(),
  /** The person's decision «Not now», with the reason in their words. */
  notNow: z.object({ at: z.iso.datetime(), reason: z.string() }).optional(),
  /** The ids of the stories chosen for Scoping, of an epic with too many (ticket 03). */
  chosen: z.array(jiraIdSchema).optional(),
  /** The key of the epic in base.json whose fields that were off were carried to the project the epic is in now (carryFields). */
  fieldsFrom: jiraKeySchema.optional(),
})
export type JiraLink = z.output<typeof linkSchema>

/** A fact of the Reader (./reader.ts), in its own words. */
export const jiraFactSchema = z.object({
  kind: z.enum(['rule', 'example', 'question', 'dependency']),
  /** The issue it is about; null when the Reader named one worfy does not know. */
  story: jiraKeySchema.nullable(),
  /** Of a dependency: what it waits for, when that is an issue of the epic. */
  on: jiraKeySchema.nullable(),
  text: z.string().min(1),
})
export type JiraFact = z.output<typeof jiraFactSchema>

/** What `scoping.json` holds. Its texts are the models' and quotes of the team's, all after Masking. */
const scopingFields = z.object({
  madeAt: z.iso.datetime(),
  /** The hash of the Reader's requests: while they are the same, Research does not ask them again. Absent in a file from before ticket 05. */
  read: z.string().optional(),
  /** What the Reader found: `goal` and `facts` are what the model that reads the code got. */
  goal: z.string(),
  facts: z.array(jiraFactSchema),
  /** For the person alone: no model that reads the code gets them. */
  quotes: z.array(z.object({ story: jiraKeySchema.nullable(), quote: z.string().min(1) })),
  suspicious: z.array(suspiciousSchema),
  triage: triageSchema,
  /** What Research found; the parts above are then of the text it was made of. */
  research: researchSchema.optional(),
})
export type JiraScoping = z.output<typeof scopingFields>
const scopingSchema = z.looseObject({ version: z.literal(VERSION), ...scopingFields.shape })

const answersSchema = z.looseObject({ version: z.literal(VERSION), ...decisionsSchema.shape })

/** An accepted plan of the epic; it has several when its stories were taken in parts. The file has the name of the Epic. */
export const jiraPlanSchema = z.looseObject({
  version: z.literal(VERSION),
  /** The Epic in the Project the stories went to. */
  epic: z.string().min(1),
  /** The stories of the plan as they were read: what changed in Jira since is told by these, and Research never touches them. */
  stories: z.array(issueSchema),
})

/** A file of a newer worfy: left as it is. */
export class NewerJiraFile extends Error {
  constructor() {
    super('A newer worfy wrote what is kept here of Jira. Update worfy on this machine to use it.')
  }
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? ''
const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(error))

/** Throws NewerJiraFile when `file` holds a version this worfy does not know. */
function checkVersion(file: string): void {
  let version: unknown
  try {
    version = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown } | null)?.version
  } catch (error) {
    // Not there, or not JSON: readJsonFile sets a damaged file aside. A folder in its place is nothing a newer worfy wrote.
    if (error instanceof SyntaxError || isMissing(error) || codeOf(error) === 'EISDIR') return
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

type Move = (from: string, to: string) => void

function write<S extends z.ZodType>(file: string, schema: S, value: z.input<S>, move: Move = moveWhenFree): void {
  writeJsonFile(file, schema, value, { compact: true, rename: move })
}

/** Writes a text file whole, through a file beside it. */
function writeText(file: string, text: string, move: Move = moveWhenFree): void {
  const temporary = `${file}.${process.pid}.tmp`
  try {
    writeFileSync(temporary, text)
    move(temporary, file)
  } catch (error) {
    removeFile(temporary)
    throw error
  }
}

/**
 * Writes several files as one: `writes` puts each beside its place by the move it is given, and only then all go there. When
 * one cannot, those before it get back what they held, so none is of another result than the rest. That holds for a failure,
 * not for worfy or the machine going down between two moves: then the first files are new and the last ones old, and nothing
 * tells. Who compares with `base.json` has to allow for it; the next result writes all of them.
 */
function writeTogether(writes: (move: Move) => void): void {
  const staged: { from: string; to: string }[] = []
  const undo: (() => void)[] = []
  try {
    writes((from, to) => void staged.push({ from, to }))
    for (const { from, to } of staged) {
      const before = bytesOf(to)
      moveWhenFree(from, to)
      undo.push(() => {
        if (before === undefined) return removeFile(to)
        writeFileSync(from, before)
        moveWhenFree(from, to)
      })
    }
  } catch (error) {
    for (const back of undo.toReversed()) {
      try {
        back()
      } catch (again) {
        console.warn(`[jira] a file of a result that could not be kept stays: ${codeOf(again) || 'unknown error'}`)
      }
    }
    for (const { from } of staged) removeFile(from)
    throw error
  }
}

/** What `read` gives; undefined when it cannot be read, or a newer worfy wrote it. */
function quietly<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** What stands in `file`; undefined when it is not there, or is no file: then nothing goes to its place either. */
function bytesOf(file: string): Buffer | undefined {
  try {
    return readFileSync(file)
  } catch (error) {
    if (isMissing(error) || codeOf(error) === 'EISDIR') return undefined
    throw error
  }
}

/** The one entry of placeholders.json, and what stands there instead once the file was damaged. */
const TABLE = 'table'
const TABLE_LOST = 'lost'
const tableSchema = z.object({
  values: z.record(z.string(), z.string()),
  foreign: z.array(z.string()),
  rests: z.record(z.string(), z.array(z.string())).optional(),
  sought: z.array(z.string()).optional(),
  byHand: z.array(z.string()).optional(),
})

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

  /** A file of Jira link `id`. What the system says is told in words: its own text has a code and a path. */
  private read<S extends z.ZodType>(id: string, name: string, schema: S): z.output<S> | undefined {
    const file = join(this.epicDir(id), name)
    try {
      return readVersioned(file, schema)
    } catch (error) {
      if (codeOf(error) === '') throw error
      throw new Error('worfy cannot read what it keeps of this epic on this machine. Try again. If it keeps failing, unlink the epic and start work on it again.', { cause: error })
    }
  }

  settings(): JiraSettings | undefined {
    return readVersioned(join(this.dir, 'settings.json'), settingsSchema)
  }

  private keepSettings(settings: JiraSettings): void {
    writeVersioned(join(this.dir, 'settings.json'), settingsSchema, settings)
  }

  /** Changes settings.json; what else it holds stays, but for the former hosts of another site. */
  setSource(integrationId: string, site: JiraSettings['site']): void {
    this.knowSite(site)
    const before = this.settings()
    const formerHosts = before?.site.id === site.id ? before.formerHosts : undefined
    this.keepSettings({ ...before, version: VERSION, integrationId, site: { id: site.id, url: site.url }, formerHosts })
  }

  /** Keeps the address `site` has now, when it is the site of the Project and was renamed: the fields that are off go by its host. */
  knowSite(site: JiraSettings['site']): void {
    const settings = this.settings()
    if (settings === undefined || settings.site.id !== site.id || settings.site.url === site.url) return
    const [before, now] = [new URL(settings.site.url).host, new URL(site.url).host]
    const fieldsOff: Record<string, string[]> = {}
    for (const [project, off] of Object.entries(settings.fieldsOff ?? {})) {
      const renamed = project.startsWith(`${before}/`) ? `${now}${project.slice(before.length)}` : project
      fieldsOff[renamed] = [...new Set([...(fieldsOff[renamed] ?? []), ...off])]
    }
    const formerHosts = [...new Set([...(settings.formerHosts ?? []), before])].filter((host) => host !== now)
    this.keepSettings({ ...settings, site: { id: site.id, url: site.url }, fieldsOff, formerHosts })
  }

  /** The hosts an epic In work has or had: that of `site`, where it was read, and those of the Project's site. Its texts may name each. */
  hostsOf(site: string): string[] {
    const settings = this.settings()
    return [...new Set([new URL(site).host, ...(settings === undefined ? [] : [new URL(settings.site.url).host, ...(settings.formerHosts ?? [])])])]
  }

  /**
   * The projects of Jira whose fields that are off hold for `of`: its own one, first, by the host its site has now, and those it
   * was in while its fields were not carried from there: by the key of its link, by that of base.json, which a move an earlier
   * worfy had read still has, and by the one it had when it was `opened`. The site of an epic In work is that of the Project.
   */
  private projectsOf(settings: JiraSettings, { epic, site }: Pick<JiraSnapshot, 'epic' | 'site'>, opened?: string): string[] {
    const link = this.link(epic.id)
    const base = link === undefined ? undefined : this.baseKey(link.id)
    const own = link !== undefined || settings.formerHosts?.includes(new URL(site).host) === true
    const keys = [epic.key, link?.key, base === link?.fieldsFrom ? undefined : base, opened]
    return [...new Set(keys.flatMap((key) => (key === undefined ? [] : [projectOf({ epic: { key }, site: own ? settings.site.url : site })])))]
  }

  /** The key the epic has in base.json; undefined also when that cannot be read. */
  private baseKey(id: string): string | undefined {
    return quietly(() => this.read(id, 'base.json', jiraSnapshotSchema))?.epic.key
  }

  /**
   * What the person chose about the epic of `of`, whose link may be there or not. The fields that were off in a project it was in
   * before are off too: a page only such a field links is not even read. `opened`: the key it had when it was opened last.
   */
  choices(of: Pick<JiraSnapshot, 'epic' | 'site'>, opened?: string): JiraChoices {
    const settings = this.settings()
    const projects = settings === undefined ? [] : this.projectsOf(settings, of, opened)
    return { off: [...new Set(projects.flatMap((project) => settings?.fieldsOff?.[project] ?? []))], chosen: this.link(of.epic.id)?.chosen ?? [] }
  }

  /** Turns a field of the Jira project of that epic on or off, for each of its epics. Needs settings.json (setSource). */
  setField(of: Pick<JiraSnapshot, 'epic' | 'site'>, field: string, on: boolean): void {
    const settings = this.settings()
    if (settings === undefined) throw new Error('worfy does not know which Jira site this Project works with. Open the epic by its key first.')
    // Those of before first: otherwise they would hold still, and the field could not be turned on.
    const link = this.link(of.epic.id)
    const fieldsFrom = this.carryFields(of)
    if (link !== undefined && link.fieldsFrom !== fieldsFrom) writeVersioned(join(this.epicDir(link.id), 'link.json'), linkSchema, { ...link, fieldsFrom })
    const { fieldsOff = {} } = this.settings() ?? settings
    const [project = ''] = this.projectsOf(settings, of)
    const off = (fieldsOff[project] ?? []).filter((each) => each !== field)
    this.keepSettings({ ...settings, fieldsOff: { ...fieldsOff, [project]: on ? off : [...off, field] } })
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
        if (error instanceof NewerJiraFile) {
          newer += 1
          continue
        }
        // This one alone cannot be read: the others are listed, and it is too when its snapshot can be.
        console.warn(`[jira] link.json of ${entry.name} cannot be read: ${codeOf((error as Error).cause) || 'unknown error'}`)
        const link = this.linkOfSnapshot(entry.name)
        if (link !== undefined) links.push(link)
      }
    }
    return { links: links.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt) || a.key.localeCompare(b.key)), newer }
  }

  /** The link; one whose file is damaged is made again from its snapshot, so the team's text never lies here without a row to unlink it by. */
  link(id: string): JiraLink | undefined {
    const link = this.read(id, 'link.json', linkSchema)
    if (link !== undefined) return link.id === id ? link : undefined
    return this.madeOfSnapshot(id)
  }

  private madeOfSnapshot(id: string): JiraLink | undefined {
    const snapshot = this.snapshot(id)
    return snapshot?.epic.id === id ? { version: VERSION, startedAt: snapshot.readAt, startLost: true, ...rowOf(snapshot.epic) } : undefined
  }

  /** The row of a link whose own file the system does not let worfy read; undefined when the snapshot cannot be read either. */
  private linkOfSnapshot(id: string): JiraLink | undefined {
    try {
      return this.madeOfSnapshot(id)
    } catch {
      return undefined
    }
  }

  snapshot(id: string): JiraSnapshot | undefined {
    return this.read(id, 'snapshot.json', jiraSnapshotSchema)
  }

  /**
   * Keeps the link and its snapshot. The link goes first: a folder with the team's text and no link would be on the
   * disk with nothing in the view to delete it by. Both versions are checked before either write; of a new link both
   * files are kept, or neither. What names an issue by a key it had before follows first (moved.ts). `opened`: as in choices.
   */
  save(link: JiraLink, snapshot: JiraSnapshot, opened?: string): void {
    const dir = this.epicDir(link.id)
    const isNew = !existsSync(dir)
    checkVersion(join(dir, 'link.json'))
    checkVersion(join(dir, 'snapshot.json'))
    const fieldsFrom = this.carryFields(snapshot, opened)
    if (!isNew) this.carryKeys(link.id, snapshot)
    try {
      write(join(dir, 'link.json'), linkSchema, { ...link, fieldsFrom })
      write(join(dir, 'snapshot.json'), jiraSnapshotSchema, snapshot)
    } catch (error) {
      if (isNew) removeTree(dir)
      throw error
    }
  }

  /**
   * An epic that went to another project of Jira: the fields that were off for it are off there too, beside those that are off
   * there already. Returns the `fieldsFrom` its link has to keep: from base.json they are carried once, so one the person turned
   * on since stays on.
   */
  carryFields(now: Pick<JiraSnapshot, 'epic' | 'site'>, opened?: string): string | undefined {
    const settings = this.settings()
    if (settings !== undefined) {
      const [to = '', ...from] = this.projectsOf(settings, now, opened)
      const { fieldsOff = {} } = settings
      const off = from.flatMap((project) => fieldsOff[project] ?? [])
      if (off.length > 0) this.keepSettings({ ...settings, fieldsOff: { ...fieldsOff, [to]: [...new Set([...(fieldsOff[to] ?? []), ...off])] } })
    }
    const link = this.link(now.epic.id)
    return link === undefined ? undefined : (this.baseKey(link.id) ?? link.fieldsFrom)
  }

  /**
   * Turns the keys in the result and in the answers into those of `now`. `base.json` and the accepted plans keep the keys of
   * then, with the ids to tell the issues by; so a time this could not be done, or was not yet known to worfy, is made up for
   * by the next one. Files of a newer worfy, and those that cannot be read, stay as they are.
   */
  private carryKeys(id: string, now: JiraSnapshot): void {
    const dir = this.epicDir(id)
    const kept = quietly(() => ({ scoping: this.read(id, 'scoping.json', scopingSchema), answers: this.read(id, 'answers.json', answersSchema) }))
    if (kept?.scoping === undefined && kept?.answers === undefined) return
    const { scoping, answers } = kept
    const moved = movedKeys([quietly(() => this.read(id, 'base.json', jiraSnapshotSchema)), quietly(() => this.snapshot(id))], now)
    if (moved.size === 0) return
    const [nextScoping, nextAnswers] = [withKeys(scoping, moved), withKeys(answers, moved)]
    const differs = (one: unknown, other: unknown): boolean => JSON.stringify(one) !== JSON.stringify(other)
    // The text names the epic by its key too, which stands nowhere in scoping.json.
    const text = nextScoping === undefined ? undefined : scopingText(now.epic, nextScoping)
    const file = join(dir, 'scoping.md')
    this.keepResult((move) => {
      if (text !== undefined && text !== quietly(() => readFileSync(file, 'utf8'))) writeText(file, text, move)
      if (nextAnswers !== undefined && differs(nextAnswers, answers)) write(join(dir, 'answers.json'), answersSchema, { ...nextAnswers, revision: nextAnswers.revision + 1 }, move)
      if (nextScoping !== undefined && differs(nextScoping, scoping)) write(join(dir, 'scoping.json'), scopingSchema, nextScoping, move)
    })
  }

  /** Writes files of the result together; a failure is told in words. */
  private keepResult(writes: (move: Move) => void): void {
    try {
      writeTogether(writes)
    } catch (error) {
      if (codeOf(error) === '') throw error
      throw new Error(`worfy could not keep the result: ${saveFailure(error)}.`, { cause: error })
    }
  }

  /** Keeps the decision «Not now»; null takes it back. */
  setNotNow(id: string, notNow: JiraLink['notNow'] | null): void {
    const link = this.linkOrThrow(id)
    writeVersioned(join(this.epicDir(id), 'link.json'), linkSchema, { ...link, notNow: notNow ?? undefined })
  }

  /** Keeps the stories the person chose for Scoping. */
  setChosen(id: string, chosen: readonly string[]): void {
    const link = this.linkOrThrow(id)
    writeVersioned(join(this.epicDir(id), 'link.json'), linkSchema, { ...link, chosen: [...chosen] })
  }

  scoping(id: string): JiraScoping | undefined {
    return this.read(id, 'scoping.json', scopingSchema)
  }

  /**
   * Keeps what Triage or Research found, with the snapshot it was made of: all the files, or none. `scoping.json` goes last: with it the work is done.
   * `decisions`: the person's answers, when a Research made again changed them (withAnswers of src/shared/jira/plan-state.ts).
   */
  saveScoping(id: string, base: JiraSnapshot, scoping: JiraScoping, text: string, decisions?: Decisions): void {
    this.linkOrThrow(id)
    const dir = this.epicDir(id)
    checkVersion(join(dir, 'base.json'))
    checkVersion(join(dir, 'scoping.json'))
    const answers = decisions === undefined ? undefined : { ...this.read(id, 'answers.json', answersSchema), ...decisions, version: VERSION as typeof VERSION }
    this.keepResult((move) => {
      write(join(dir, 'base.json'), jiraSnapshotSchema, base, move)
      writeText(join(dir, 'scoping.md'), text, move)
      if (answers !== undefined) write(join(dir, 'answers.json'), answersSchema, answers, move)
      write(join(dir, 'scoping.json'), scopingSchema, { ...scoping, version: VERSION }, move)
    })
  }

  /** What the person decided about the plan; NO_DECISIONS before the first time. */
  decisions(id: string): Decisions {
    const kept = this.read(id, 'answers.json', answersSchema)
    return kept === undefined ? NO_DECISIONS : { revision: kept.revision, answers: kept.answers, out: kept.out }
  }

  /** Whether `answers.json` was damaged and lies set aside, with none in its place yet. Asked after `decisions`, which reads it. */
  decisionsLost(id: string): boolean {
    const file = join(this.epicDir(id), 'answers.json')
    return !existsSync(file) && setAsidesOf(file).length > 0
  }

  saveDecisions(id: string, decisions: Decisions): void {
    this.linkOrThrow(id)
    const before = this.read(id, 'answers.json', answersSchema)
    try {
      writeVersioned(join(this.epicDir(id), 'answers.json'), answersSchema, { ...before, ...decisions, version: VERSION })
    } catch (error) {
      if (codeOf(error) === '') throw error
      throw new Error(`worfy could not keep your answer: ${saveFailure(error)}.`, { cause: error })
    }
  }

  /** The stories the accepted plans of the epic took, by their keys of now, each with the Epic it went to. */
  taken(id: string): { story: string; epic: string }[] {
    let names: string[] = []
    try {
      names = readdirSync(join(this.epicDir(id), 'plans')).filter((name) => name.endsWith('.json'))
    } catch (error) {
      if (!isMissing(error)) throw error
    }
    const snapshot = names.length === 0 ? undefined : this.snapshot(id)
    const now = snapshot === undefined ? new Map<string, string>() : keysOf(snapshot)
    return names.toSorted().flatMap((name) => {
      const plan = this.read(id, join('plans', name), jiraPlanSchema)
      return plan === undefined ? [] : plan.stories.map((story) => ({ story: now.get(story.id) ?? story.key, epic: plan.epic }))
    })
  }

  /**
   * The table of placeholders of the link: a number once given means the same value until Unlink. So a table that was
   * damaged is not begun anew: this throws from then on.
   */
  table(id: string): PlaceholderTable {
    const saved = this.secrets(id)
    const text = saved.get(TABLE)
    if (text === undefined && saved.get(TABLE_LOST) === undefined) return new PlaceholderTable()
    let table: z.output<typeof tableSchema> | undefined
    try {
      table = tableSchema.parse(JSON.parse(text ?? ''))
    } catch {
      // The error itself is not passed on: it quotes the text, which holds the real values.
    }
    if (table === undefined) throw new Error('The table of placeholders of this epic was damaged, so worfy cannot tell what its placeholders mean. Unlink the epic and start work again.')
    return PlaceholderTable.restore(table)
  }

  saveTable(id: string, table: PlaceholderTable): void {
    this.linkOrThrow(id)
    this.secrets(id).set(TABLE, JSON.stringify(table.snapshot()))
  }

  /** placeholders.json, 0600 and written as the keys of the link to other Machines are (src/main/link/secrets.ts). */
  private secrets(id: string): FileSecretStore {
    const file = join(this.epicDir(id), 'placeholders.json')
    checkVersion(file)
    return new FileSecretStore(file, 'jira', () => ({ [TABLE_LOST]: 'yes' }))
  }

  private linkOrThrow(id: string): JiraLink {
    const link = this.link(id)
    if (link === undefined) throw new Error('This epic is not In work any more.')
    return link
  }

  /**
   * Deletes the folder of the link. `link.json` goes last: while Windows holds another file open this throws, the epic
   * stays In work, and Unlink can be pressed again. A link of a newer worfy is not deleted.
   */
  remove(id: string): void {
    const dir = this.epicDir(id)
    try {
      checkVersion(join(dir, 'link.json'))
    } catch (error) {
      // One the system does not let worfy read says nothing of its version, and the person wants it gone.
      if (error instanceof NewerJiraFile) throw error
    }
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
