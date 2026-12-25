// Where the list of Results gets its facts and its events (worfy-results ticket 03; ADR-0120, points 1, 3, 4 and 7).
// The rules that turn the facts into the list are src/shared/results/rules.ts; the hub that reads and sends it is
// hub.ts.
//
// - Cards: the Card store of the Project (src/main/cards/store.ts) lists them and watches their folders; when a Card's
//   files last changed is the newest modification time of the files in its folder, read without following a link. Its
//   last editor and its links come from its Node of the Canvas (`lastEditor`, `links`; src/main/mcp/canvas-server.ts).
// - Prototypes: the `.html` files right in the topic folders of the Project's Product Session folder
//   (src/shared/product/paths.ts). There is no watcher of them: the folder is listed every `topicsPollMs` while the list
//   is followed — names, sizes and times only — and a change of that listing is the event. A file is read only when
//   its size or time changed, for its <title>; and git hashes it then, as it would compare it with a commit, for the
//   blob id main's versions are matched against.
// - Screenshots, clips and Code story files: the workflow model the app's workflow hub keeps (src/main/workflow/watch.ts)
//   from the Project's main branch (ADR-0107). The list subscribes to it while it is followed; a change of the model
//   is an event, and so is a move of the main branch (onMainRefMoved). Read from the folder (Silent mode, a Tickets root
//   outside git), a file's time on disk is its time; the Tickets watch does not see `evidence/`, so the poll of the
//   topic folders also looks at the times of those files, and another time is an event (worfy-polish ticket 229): a
//   screenshot taken again under its name comes with its new time, and its tile asks a new address.
// - The times from the main branch's history: two `git log` processes (times.ts), run again only when the main branch
//   is at another commit than the last read's.
// - Stories made by the button: stories.json of the Project's data folder (src/main/stories/store.ts), read again only
//   after a story was kept there (onStorySaved).
//
// - The pictures of the Cards (worfy-results ticket 07, card-pictures.ts): the version each must show — its files and
//   its data — and the files kept of it. A Card's data written and a picture kept or given up are events. The pictures
//   of the prototypes (ticket 08) the same way: the version is when the file last changed, and a change of it is already
//   an event of the poll of the topic folders.
//
// Nothing here writes: files are listed and read, git only reads. The one exception is card-pictures.ts, asked for the
// pictures: those of a Card no longer in the list go with it, from worfy's own data folder (ADR-0005).
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import * as nativePath from 'node:path'
import type { CardInfo } from '../../shared/ipc/cards'
import { CARD_KIND, linkTargetSchema } from '../../shared/canvas/tools'
import type { LayoutNode } from '../../shared/layout/types'
import { isProductTopicName, PRODUCT_FULL_DIR, productFolder } from '../../shared/product/paths'
import type { Result } from '../../shared/results/result'
import { assembleResults, evidenceResultOf, isPrototypeFile, type CardFact, type PrototypeFact, type SavedStoryFact, type WorkflowFacts } from '../../shared/results/rules'
import type { WorkflowModel } from '../../shared/workflow/types'
import { titleOf } from '../cards/store'
import { linkRefusal, projectFolders } from '../product/topic'
import { cachedLinks, isInside, leadsToRemote, type LinkFs, type PathRules } from '../remote-links'
import { onStorySaved as appOnStorySaved, readSavedStories } from '../stories/store'
import type { ProjectLayout } from '../workflow/folder'
import { onMainRefMoved, resolveSource, runGit, type MainRef, type RefGitRunner } from '../workflow/main-ref'
import type { WorkflowSubscriber } from '../workflow/watch'
import { prototypeResultId, type CardPictures } from './card-pictures'
import type { ResultsSources } from './hub'
import { readCommitTimes, type CommitTimes } from './times'

/** How often the topic folders of a followed Project are listed. */
export const TOPICS_POLL_MS = 2000
/** A prototype larger than this is not read: its time is its time on disk. */
export const PROTOTYPE_READ_LIMIT = 8 * 1024 * 1024
/** How deep into a Card's folder its files are looked at, and how many entries at most. */
const CARD_DEPTH = 4
const CARD_ENTRIES = 1000
/** How many prototype files one `git hash-object` names: a command line stays far below Windows' 32 767 characters. */
const HASH_BATCH = 100
/** A blob id as git prints it: SHA-1, or SHA-256 in a repository made with it. */
const BLOB_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u

export interface ResultsProject {
  id: string
  root: string
  dataDir: string
}

/** The part of the app's workflow hub the list uses. */
export interface ResultsWorkflow {
  open(root: string, subscriber: WorkflowSubscriber): Promise<unknown>
  close(root: string, subscriberId: number | string): Promise<boolean>
  model(root: string): Promise<WorkflowModel | null>
}

export interface ResultsParts {
  /** The Project of an id; throws for one that is not in the list. */
  project: (projectId: string) => ResultsProject
  layout: (root: string) => Promise<ProjectLayout>
  cards: {
    list(projectId: string): Promise<CardInfo[]>
    cardDir(projectId: string, cardId: string): string
    onChange(listener: (info: CardInfo) => void): () => void
    /** Starts watching the Project's Cards, also when it has none yet. */
    watch(projectId: string): void
  }
  /** The Nodes of the Project's Canvas. */
  nodes: (projectId: string) => readonly LayoutNode[]
  workflow: ResultsWorkflow
  git?: RefGitRunner
  topicsPollMs?: number
  onMainMoved?: (listener: (root: string) => void) => () => void
  onStorySaved?: (listener: (projectDataDir: string) => void) => () => void
  /** The pictures of the Cards and the prototypes (card-pictures.ts); without it their tiles stay drawn. */
  pictures?: Pick<CardPictures, 'images' | 'dataChangedAt' | 'onChange'>
  /** Each Card's data written (onCardDataSet of src/main/cards/data.ts): its picture is taken again. */
  onCardDataSet?: (listener: (projectId: string, cardId: string) => void) => () => void
  paths?: PathRules
  links?: LinkFs
}

/** What was read of a prototype file at the size and time `stamp` names; `blob` is undefined until git hashed it. */
interface PrototypeRead {
  stamp: string
  title: string | null
  blob?: string
}

/** A prototype file as listed. */
interface Listed {
  topic: string
  file: string
  path: string
  size: number
  mtimeMs: number
}

/** The newest modification time of the files in `dir` and its folders, not following a link; the folder's own when it holds none. */
export async function newestChange(dir: string, paths: PathRules = nativePath): Promise<number | null> {
  let newest: number | null = null
  let seen = 0
  const walk = async (folder: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await readdir(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (++seen > CARD_ENTRIES) return
      const path = paths.join(folder, entry.name)
      if (entry.isDirectory()) {
        if (depth < CARD_DEPTH) await walk(path, depth + 1)
      } else if (entry.isFile()) {
        const stats = await lstat(path).catch(() => null)
        if (stats !== null && (newest === null || stats.mtimeMs > newest)) newest = stats.mtimeMs
      }
    }
  }
  await walk(dir, 1)
  if (newest !== null) return newest
  return (await lstat(dir).catch(() => null))?.mtimeMs ?? null
}

/** The facts of a Card from its Node: the Session that edited it last and its first link. */
function cardNodeFacts(nodes: readonly LayoutNode[], cardId: string): Pick<CardFact, 'session' | 'link'> {
  const node = nodes.find((each) => each.id === cardId && each.kind === CARD_KIND)
  const editor = node?.data.lastEditor
  const links = linkTargetSchema.array().catch([]).parse(node?.data.links)
  return { session: typeof editor === 'string' && editor !== '' ? editor : null, link: links[0] ?? null }
}

/** The facts of the stories made by the button. */
function savedFacts(dataDir: string): SavedStoryFact[] {
  return Object.entries(readSavedStories(dataDir)).map(([key, saved]): SavedStoryFact => {
    const story = saved.story
    if (story.kind === 'epic') return { key, savedAt: saved.savedAt, kind: 'epic', title: story.header.epic, epic: story.header.epic, ticket: null, pr: null }
    const { title, epic, ticket, pr } = story.header
    return { key, savedAt: saved.savedAt, kind: 'pr', title, epic, ticket: ticket === null ? null : Number(ticket), pr }
  })
}

/** The files below the Tickets root that the model's Results name: Evidence files and story files. */
function filesOf(model: WorkflowModel): string[] {
  const files = new Set<string>()
  for (const ticket of model.tickets) {
    for (const line of (ticket.evidence ?? []).flatMap((item) => item.evidence)) {
      const found = evidenceResultOf(ticket.epic, line)
      if (found !== null) files.add(found.path)
    }
  }
  for (const epic of model.epics) for (const story of epic.stories ?? []) files.add(story.path)
  return [...files]
}

export class ResultSources implements ResultsSources {
  private readonly paths: PathRules
  private readonly git: RefGitRunner
  /** The times of each followed Project, by the commit and folders they were read for. */
  private readonly times = new Map<string, { key: string; times: Promise<CommitTimes> }>()
  /** What was read of each prototype file, by its path and the size and time it had. */
  private readonly prototypes = new Map<string, PrototypeRead>()
  /**
   * The stories made by the button, by the data folder of each followed Project, until one is kept there; null — not read
   * yet. A read that ends when nobody follows the Project keeps nothing: no event would drop what it kept.
   */
  private readonly saved = new Map<string, SavedStoryFact[] | null>()
  /** The listing of each followed Project's topic folders, as last seen. */
  private readonly listings = new Map<string, string>()
  private readonly polling = new Set<string>()
  /** The Evidence and story files of each Project read from the folder, by real path, with the time the last read took. */
  private readonly folderFiles = new Map<string, Map<string, number>>()

  constructor(private readonly parts: ResultsParts) {
    this.paths = parts.paths ?? nativePath
    this.git = parts.git ?? runGit
  }

  async read(projectId: string): Promise<Result[]> {
    const project = this.parts.project(projectId)
    const layout = await this.parts.layout(project.root)
    const source = layout.failed ? null : await resolveSource(project.root, layout, { git: this.git, details: false, paths: this.paths as typeof nativePath })
    const ref = source?.kind === 'ref' ? source : null
    const productRel = ref === null || layout.mode !== 'full' ? null : [ref.rootRel, ...PRODUCT_FULL_DIR].filter((part) => part !== '').join('/')
    const times = ref === null ? null : await this.commitTimes(projectId, ref, productRel)
    const [cards, prototypes, workflow] = await Promise.all([this.cards(projectId), this.prototypeFacts(projectId, layout, ref === null || productRel === null || times === null ? null : { top: ref.top, productRel, times }), this.workflow(projectId, project.root, layout, ref, times)])
    const pictured = await this.withPictures(projectId, cards, prototypes)
    return assembleResults({ ...pictured, workflow, saved: this.savedOf(project.dataDir) })
  }

  /**
   * The Cards and the prototypes with their pictures (card-pictures.ts): the version each must show — a Card's files and
   * data, a prototype's file — and the files kept of it. One call for both: it deletes the pictures of what is in neither.
   */
  private async withPictures(projectId: string, cards: CardFact[], prototypes: PrototypeFact[]): Promise<{ cards: CardFact[]; prototypes: PrototypeFact[] }> {
    const pictures = this.parts.pictures
    if (pictures === undefined) return { cards, prototypes }
    const versions = await Promise.all(cards.map(async (fact) => ({ cardId: fact.cardId, changedAt: fact.changedAt, dataChangedAt: await pictures.dataChangedAt(projectId, fact.cardId) })))
    const images = await pictures.images(
      projectId,
      versions,
      prototypes.map((fact) => ({ topic: fact.topic, file: fact.file, mtimeMs: fact.mtimeMs })),
    )
    const withPicture = <T>(fact: T, id: string): T => {
      const picture = images.get(id)
      return picture === undefined ? fact : { ...fact, picture }
    }
    return {
      cards: cards.map((fact) => withPicture(fact, fact.cardId)),
      prototypes: prototypes.map((fact) => withPicture(fact, prototypeResultId(fact.topic, fact.file))),
    }
  }

  follow(projectId: string, changed: () => void): () => void {
    let project: ResultsProject
    try {
      project = this.parts.project(projectId)
    } catch {
      // Not in the list: the read says so to the window.
      return () => undefined
    }
    const same = (a: string, b: string): boolean => this.paths.resolve(a) === this.paths.resolve(b)
    const subscriber: WorkflowSubscriber = { id: `results:${projectId}`, send: () => changed() }
    const opened = this.parts.workflow.open(project.root, subscriber).then(
      () => true,
      (error: unknown) => {
        console.warn(`[results] the workflow of ${projectId} could not be followed`, error)
        return false
      },
    )
    const timer = setInterval(() => void this.pollTopics(projectId, changed), this.parts.topicsPollMs ?? TOPICS_POLL_MS)
    timer.unref?.()
    // The Card store watches a Project from the first Card it reads: one with no Card yet is watched from here, or its
    // first Card would be no event.
    try {
      this.parts.cards.watch(projectId)
    } catch (error) {
      console.warn(`[results] the Cards of ${projectId} could not be watched`, error)
    }
    this.saved.set(project.dataDir, null)
    const stops = [
      this.parts.cards.onChange((info) => {
        if (info.projectId === projectId) changed()
      }),
      (this.parts.onMainMoved ?? onMainRefMoved)((root) => {
        if (same(root, project.root)) changed()
      }),
      (this.parts.onStorySaved ?? appOnStorySaved)((dataDir) => {
        if (!same(dataDir, project.dataDir)) return
        this.saved.set(project.dataDir, null)
        changed()
      }),
      this.parts.pictures?.onChange((pictured) => {
        if (pictured === projectId) changed()
      }) ?? (() => undefined),
      this.parts.onCardDataSet?.((dataOf) => {
        if (dataOf === projectId) changed()
      }) ?? (() => undefined),
      () => clearInterval(timer),
      () => void opened.then((open) => (open ? this.parts.workflow.close(project.root, subscriber.id) : false)).catch(() => undefined),
    ]
    return () => {
      for (const stop of stops) stop()
      this.listings.delete(projectId)
      this.folderFiles.delete(projectId)
      this.times.delete(projectId)
      this.saved.delete(project.dataDir)
    }
  }

  private commitTimes(projectId: string, ref: MainRef, productRel: string | null): Promise<CommitTimes> {
    const key = `${ref.sha}\n${ref.top}\n${ref.ticketsRel}\n${productRel ?? ''}`
    const kept = this.times.get(projectId)
    if (kept !== undefined && kept.key === key) return kept.times
    const times = readCommitTimes(ref, productRel, this.git)
    this.times.set(projectId, { key, times })
    return times
  }

  private async cards(projectId: string): Promise<CardFact[]> {
    const infos = (await this.parts.cards.list(projectId)).filter((info) => info.exists)
    const nodes = this.parts.nodes(projectId)
    const facts = (
      await Promise.all(
        infos.map(async (info): Promise<CardFact | null> => {
          const changedAt = await newestChange(this.parts.cards.cardDir(projectId, info.cardId), this.paths)
          return changedAt === null ? null : { cardId: info.cardId, title: info.title, changedAt, ...cardNodeFacts(nodes, info.cardId) }
        }),
      )
    ).filter((fact) => fact !== null)
    return facts
  }

  /** The Product Session folder of the layout and the folders a walk to it may start from; null when there is none to read. */
  private async productPlace(layout: ProjectLayout): Promise<{ folder: string; allowed: string[] } | null> {
    if (layout.failed) return null
    const folder = productFolder(layout)
    const allowed = await projectFolders(layout.mode === 'full' ? layout.root : layout.workflowFolder, { paths: this.paths, fs: { realpath: (path) => realpath(path) } })
    if (allowed === null || (await linkRefusal(folder, allowed, { paths: this.paths, links: this.parts.links })) !== null) return null
    return { folder, allowed }
  }

  /** The prototype files of the topics, as the folder holds them now: names, sizes and times. */
  private async listPrototypes(layout: ProjectLayout): Promise<Listed[]> {
    const place = await this.productPlace(layout)
    if (place === null) return []
    let topics
    try {
      topics = await readdir(place.folder, { withFileTypes: true })
    } catch {
      return []
    }
    const listed: Listed[] = []
    for (const topic of topics.filter((entry) => entry.isDirectory() && isProductTopicName(entry.name)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const dir = this.paths.join(place.folder, topic.name)
      const files = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const file of files.filter((entry) => entry.isFile() && isPrototypeFile(entry.name)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const path = this.paths.join(dir, file.name)
        const stats = await lstat(path).catch(() => null)
        if (stats?.isFile()) listed.push({ topic: topic.name, file: file.name, path, size: stats.size, mtimeMs: stats.mtimeMs })
      }
    }
    return listed
  }

  /**
   * The prototypes of the topics. `main` is where the main branch's versions of them are: the top of the repository,
   * the Product Session folder below it, and the times read there; null when they are not compared with main.
   */
  private async prototypeFacts(projectId: string, layout: ProjectLayout, main: { top: string; productRel: string; times: CommitTimes } | null): Promise<PrototypeFact[]> {
    const listed = await this.listPrototypes(layout)
    this.listings.set(projectId, JSON.stringify(listed))
    const reads = await Promise.all(listed.map((file) => this.prototypeRead(file)))
    if (main !== null) await this.hashPrototypes(main.top, main.productRel, listed, reads)
    return listed.map((file, n): PrototypeFact => {
      const read = reads[n]!
      const open = layout.mode === 'full' ? [...PRODUCT_FULL_DIR, file.topic, file.file].join('/') : file.path
      const versions = main === null ? null : (main.times.versions.get(`${file.topic}/${file.file}`) ?? new Map<string, number>())
      return { topic: file.topic, file: file.file, open, title: read.title, mtimeMs: file.mtimeMs, blob: read.blob ?? null, versions }
    })
  }

  /** The <title> of a prototype file, read again only when its size or time changed; with its blob id once git gave it. */
  private async prototypeRead(file: Listed): Promise<PrototypeRead> {
    const stamp = `${String(file.size)}:${String(file.mtimeMs)}`
    const kept = this.prototypes.get(file.path)
    if (kept !== undefined && kept.stamp === stamp) return kept
    let title: string | null = null
    if (file.size <= PROTOTYPE_READ_LIMIT) {
      const bytes = await readFile(file.path).catch(() => null)
      if (bytes !== null) title = titleOf(bytes.subarray(0, 64 * 1024).toString('utf8'))
    }
    const read: PrototypeRead = { stamp, title }
    this.prototypes.set(file.path, read)
    return read
  }

  /**
   * The blob ids of the prototype files that have none yet, from `git hash-object` (a process of its own, no object
   * written): git converts the line endings as its settings and attributes say before it hashes, as it does when it
   * compares the file with a commit, so a file with CRLF on disk under `core.autocrlf` is still main's version. A batch
   * git does not answer stays without: its prototypes take their time on disk, and are asked again at the next read.
   */
  private async hashPrototypes(top: string, productRel: string, listed: readonly Listed[], reads: readonly PrototypeRead[]): Promise<void> {
    const wanted = listed.flatMap((file, n) => (reads[n]!.blob === undefined && file.size <= PROTOTYPE_READ_LIMIT ? [{ rel: `${productRel}/${file.topic}/${file.file}`, read: reads[n]! }] : []))
    for (let at = 0; at < wanted.length; at += HASH_BATCH) {
      const batch = wanted.slice(at, at + HASH_BATCH)
      const ids = await this.git(top, ['hash-object', '--', ...batch.map((each) => each.rel)]).then(
        (out) => out.trim().split(/\r?\n/u),
        (error: unknown) => {
          console.warn('[results] git could not hash the prototypes', error)
          return []
        },
      )
      if (ids.length === batch.length && ids.every((id) => BLOB_ID.test(id))) batch.forEach((each, n) => (each.read.blob = ids[n]))
    }
  }

  /** The workflow model of the Project and the times of its files; null while the workflow hub has no model of it. */
  private async workflow(projectId: string, root: string, layout: ProjectLayout, ref: MainRef | null, times: CommitTimes | null): Promise<WorkflowFacts | null> {
    const model = await this.parts.workflow.model(root)
    if (model === null || model.error !== null) return null
    const commit = model.source?.ref != null ? model.source.sha : null
    if (commit !== null && ref !== null && times !== null) {
      this.folderFiles.delete(projectId)
      return { epics: model.epics, tickets: model.tickets, commit, added: times.added, fallback: ref.committedAt }
    }
    // Read from the folder: the time of each file on disk; a file the folder does not hold, or holds only through a
    // link to another place, is no Result. The real paths and times are kept for the poll (filesMoved).
    const added = new Map<string, number>()
    const seen = new Map<string, number>()
    const links = cachedLinks(this.parts.links)
    const allowed = [layout.root, layout.ticketsRoot]
    const top = await realpath(layout.ticketsRoot).catch(() => null)
    if (top !== null) {
      await Promise.all(
        filesOf(model).map(async (file) => {
          const path = this.paths.join(layout.ticketsRoot, ...file.split('/'))
          if (await leadsToRemote(path, allowed, { paths: this.paths, links })) return
          const real = await realpath(path).catch(() => null)
          if (real === null || !isInside(top, real, this.paths)) return
          const stats = await lstat(real).catch(() => null)
          if (!stats?.isFile()) return
          added.set(file, stats.mtimeMs)
          seen.set(real, stats.mtimeMs)
        }),
      )
    }
    this.folderFiles.set(projectId, seen)
    return { epics: model.epics, tickets: model.tickets, commit: null, added, fallback: null }
  }

  /**
   * Whether a file of the folder the last read took a time from has another time now, or is gone (worfy-polish ticket
   * 229): a screenshot taken again under its name changes no Ticket, so the workflow model sends no event for it. The
   * new times are kept at once, so one change is one event.
   */
  private async filesMoved(projectId: string): Promise<boolean> {
    const kept = this.folderFiles.get(projectId)
    if (kept === undefined || kept.size === 0) return false
    const now = await Promise.all([...kept.keys()].map(async (real) => [real, (await lstat(real).catch(() => null))?.mtimeMs ?? -1] as const))
    let moved = false
    for (const [real, mtimeMs] of now) {
      if (kept.get(real) === mtimeMs) continue
      kept.set(real, mtimeMs)
      moved = true
    }
    return moved
  }

  private savedOf(dataDir: string): SavedStoryFact[] {
    const kept = this.saved.get(dataDir)
    if (kept != null) return kept
    const facts = savedFacts(dataDir)
    if (kept === null) this.saved.set(dataDir, facts)
    return facts
  }

  /**
   * Lists the topic folders of a followed Project, and looks at the times of the files read from the folder; a listing
   * other than the last one, or a file with another time (filesMoved), is an event.
   */
  private async pollTopics(projectId: string, changed: () => void): Promise<void> {
    if (this.polling.has(projectId)) return
    this.polling.add(projectId)
    try {
      const project = this.parts.project(projectId)
      const listing = JSON.stringify(await this.listPrototypes(await this.parts.layout(project.root)))
      const last = this.listings.get(projectId)
      this.listings.set(projectId, listing)
      const moved = await this.filesMoved(projectId)
      if ((last !== undefined && last !== listing) || moved) changed()
    } catch (error) {
      console.warn(`[results] the topics of ${projectId} could not be listed`, error)
    } finally {
      this.polling.delete(projectId)
    }
  }
}
