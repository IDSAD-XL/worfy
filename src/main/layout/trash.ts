// The trash of each Project (ticket 30): <Project data folder>/trash/<label>/, one folder per
// deleted Node, inside worfy's own data folder (ADR-0005). Nothing here reaches the Project's
// repository or the Claude home: every path is built from the Project's data folder, a Card id
// (CARD_ID_PATTERN) and a label (TRASH_LABEL_PATTERN), none of which can name another folder.
//
// An entry folder holds entry.json — the Node's Layout entry, when it was deleted, which Card it
// showed, the name a Session had on the Canvas — and, for a Card, `card/` (the Card's folder, moved) and `card-data.json` (its data,
// moved). entry.json is written first, so no file is ever in an entry the Trash cannot list (worfy-polish ticket 521): after a
// crash in the middle the next start puts the files back to the Node, which is still on the Canvas (purge). The Node leaves the Layout through the Layout store like any other operation (main is
// its only writer, ADR-0003), and comes back through it with the same id, place and fields.
//
// A Node of kind `image` (worfy-canvas ticket 23) takes its image file along the same way: the file
// `<Project data folder>/images/<id>.<ext>` (images.ts) moves into the entry folder under its own
// name, and comes back from there.
//
// A Card is moved only when no other Node shows it; otherwise only the deleted Node goes to the
// trash. The same holds for an image file. Entries older than TRASH_KEEP_MS are deleted by purge(), which the IPC module runs when
// the app starts.
//
// On Windows a call through a link to `\\host\share\…` makes the system contact that host with
// the user's credentials (remote-links.ts). So before a Card's folder or data file is looked at,
// the links on the way to it are read (worfy-windows ticket 20), and the look itself is lstat,
// which does not follow: a Card folder that is a link goes to the trash as the link it is, and
// comes back as one; its title is not read through it when it leads off the machine.
//
// The data folder of the Project and its `trash` folder are trusted (worfy-windows ticket 33): no
// link on the way to them is read before they are used. Both are worfy's own (ADR-0005), outside
// every repository; an agent is given the Cards folder alone, not the folders around it. A link to
// a share in place of either was put there by the user, who has then chosen that share for worfy's
// data. So put() makes `<data>\trash\<label>` before the Card is looked at, and restore() and
// purge() use the trash folder as they find it.
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import * as nativePath from 'node:path'
import { join } from 'node:path'
import { z } from 'zod'
import { CARD_ID_PATTERN } from '../../shared/ipc/cards'
import { TRASH_KEEP_MS, TRASH_LABEL_PATTERN, trashRefusal, type TrashEntry } from '../../shared/ipc/trash'
import { isArchived, layoutNodeSchema, type LayoutNode, type LayoutState } from '../../shared/layout/types'
import { IMAGE_FILE_PATTERN } from '../../shared/ipc/canvas-images'
import { SESSION_NODE_KIND } from '../../shared/ipc/sessions'
import { titleOf } from '../cards/store'
import { leadsToRemoteSync, type LinkFsSync, type PathRules } from '../remote-links'
import { lastSetAside, readJsonFile, writeJsonFile } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { removeTree } from '../storage/remove'
import { imageFileOf, imagesDirOf, SWEEP_GRACE_MS } from './images'
import { LAYOUT_FILE, sessionOfNode } from './store'

/** The folder of a Project's trash, inside its data folder. */
export const TRASH_DIR = 'trash'
const ENTRY_FILE = 'entry.json'
const CARD_FOLDER = 'card'
const CARD_DATA_FILE = 'card-data.json'

export const TITLE_LENGTH_LIMIT = 200

const storedEntrySchema = z.object({
  trashedAt: z.number().int().nonnegative(),
  node: layoutNodeSchema,
  /** The Card the Node showed and what of it moves here right after this file is written; null for a Node of another kind. */
  card: z
    .object({
      cardId: z.string().regex(CARD_ID_PATTERN),
      files: z.boolean(),
      data: z.boolean(),
      title: z.string().nullable(),
    })
    .nullable(),
  /** The image file of an `image` Node, and whether it moves here; absent or null for a Node of another kind. */
  image: z
    .object({ file: z.string().regex(IMAGE_FILE_PATTERN), moved: z.boolean() })
    .nullable()
    .optional(),
  /** The name of a Session Node's Session as the screen that deleted it showed it: the Node does not hold it. Absent without one, and in an entry of an older worfy. */
  title: z.string().optional(),
  /**
   * The Nodes that showed the same Session when this one was deleted, by id: on the Canvas, hidden, in the Archive, and
   * those deleted before it while it was there. Absent for a Node without a Session, and in an entry of an older worfy.
   */
  beside: z.array(z.string()).optional(),
})
type StoredEntry = z.output<typeof storedEntrySchema>

/**
 * An entry as main has it. `sessionId`, which stays in main, is there when the title is the name of a Session: whose it
 * is, for the Masking of a Linked machine's answer; null when the Node does not say.
 */
export interface TrashedNode extends TrashEntry {
  sessionId?: string | null
}

/** The part of the Layout store the trash uses. */
export interface TrashLayout {
  get(projectId: string): LayoutState
  /** `screen`: the screen whose gesture or undo this is, handed on in `layout.changed`; null without one. */
  apply(projectId: string, op: { op: 'remove'; id: string; keep?: string[] } | { op: 'create'; node: LayoutNode }, screen: string | null, options?: { saveFirst?: boolean }): LayoutState
}

export interface TrashDeps {
  /** A Project's data folder; throws for a Project that is not in the list. */
  dataDirOf: (projectId: string) => string
  /**
   * Where a Card's folder and its data file are, as src/main/cards lays them out (CardStore.cardDir,
   * CardDataStore.file); throws for an invalid Card id or a Project that is not in the list.
   */
  cardPaths: (projectId: string, cardId: string) => { folder: string; data: string }
  layout: TrashLayout
  /**
   * The Nodes on the Project's Canvas for purge(), which runs as the app starts: savedNodes (store.ts), as a first read of the
   * Layout would start its archive; null when there is no Layout that reads. The Layout's own by default.
   */
  nodes?: (projectId: string) => readonly LayoutNode[] | null
  /** Why this Node may not be deleted now, beyond trashRefusal(): a Session running on it. */
  busy?: (projectId: string, node: LayoutNode) => string | null
  now?: () => number
  /** How the trash lists and removes its entry folders; on the disk by default, replaced in tests. */
  fs?: TrashFs
  /** How a Card's folder, its data and an image move into an entry and back: moveWhenFree by default, which waits out a busy file on Windows. */
  move?: (from: string, to: string) => void
}

/** The two calls the trash makes about its entry folders. */
export interface TrashFs {
  /** The names of the folders in a folder; throws with the code ENOENT when the folder is not there. */
  folders: (dir: string) => string[]
  /** Removes an entry folder with everything in it: removeTree of src/main/storage/remove.ts. */
  removeTree: (path: string) => void
}

/** The disk: what the trash uses unless a test gives another. */
export const diskTrashFs: TrashFs = {
  folders: (dir) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  removeTree: (path) => removeTree(path),
}

/**
 * What purge() did: the labels of the entries it deleted, of those whose files it put back to their Node (finishCut), and the
 * entries it had to leave, each with what its removal threw.
 */
export interface TrashPurge {
  removed: string[]
  putBack: string[]
  refused: { label: string; error: unknown }[]
}

/** The Card a Node of kind `card` shows: `data.cardId` when it is set, otherwise the Node's own id (as CardNode.tsx reads it). */
export function cardIdOf(node: LayoutNode): string | null {
  if (node.kind !== 'card') return null
  const fromData = node.data.cardId
  const cardId = typeof fromData === 'string' ? fromData : node.id
  return CARD_ID_PATTERN.test(cardId) ? cardId : null
}

function titleOfNode(node: LayoutNode): string | null {
  const text = node.data.text ?? node.data.title
  return typeof text === 'string' ? titleLine(text) : null
}

/** The first line of `text` that says something, cut to TITLE_LENGTH_LIMIT; null when it has none. */
function titleLine(text: string): string | null {
  const line = text.split('\n').find((each) => each.trim() !== '')?.trim()
  return line === undefined ? null : line.slice(0, TITLE_LENGTH_LIMIT)
}

/** The two calls the trash makes about a Card's files; replaced in tests. */
export interface CardFilesFs {
  /** Whether something is at the path, by lstat: a link is there whatever it leads to. Throws when the system does not say. */
  there: (path: string) => boolean
  readText: (path: string) => string
}

const nodeCardFiles: CardFilesFs = {
  there: (path) => {
    try {
      lstatSync(path)
      return true
    } catch (error) {
      // Any other refusal says nothing of the file: taken for "nothing there", it could cost the only copy of a Card.
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
      throw error
    }
  },
  readText: (path) => readFileSync(path, 'utf8'),
}

export interface CardFilesOptions {
  /** The path rules of the platform; path.win32 in tests on any system. */
  paths?: PathRules
  links?: LinkFsSync
  fs?: CardFilesFs
}

/**
 * What is at a path the trash moves from or to. 'away': a link on the way to its folder leads off
 * the machine, or cannot be checked — the path is not looked at. Else whether something is there;
 * a link at the path itself is something, and is not followed.
 */
export function placeOf(path: string, dataDir: string, options: CardFilesOptions = {}): 'away' | 'taken' | 'free' {
  const paths = options.paths ?? nativePath
  if (leadsToRemoteSync(paths.dirname(path), [dataDir], { paths, links: options.links })) return 'away'
  return (options.fs ?? nodeCardFiles).there(path) ? 'taken' : 'free'
}

/**
 * What put() learns of a Card before it moves it: whether its folder and its data file are there,
 * and the title of its index.html. The title is read only when no link on the way to the file —
 * the Card folder itself, or index.html — leads off the machine.
 */
export function cardOnDisk(card: { folder: string; data: string }, dataDir: string, options: CardFilesOptions = {}): { folder: boolean; data: boolean; title: string | null } {
  const paths = options.paths ?? nativePath
  const fs = options.fs ?? nodeCardFiles
  const folder = placeOf(card.folder, dataDir, options) === 'taken'
  const data = placeOf(card.data, dataDir, options) === 'taken'
  const index = paths.join(card.folder, 'index.html')
  let title: string | null = null
  if (folder && !leadsToRemoteSync(index, [dataDir], { paths, links: options.links })) {
    try {
      title = titleOf(fs.readText(index).slice(0, 64 * 1024))
    } catch {
      title = null
    }
  }
  return { folder, data, title }
}

const summaryOf = (label: string, entry: StoredEntry): TrashedNode => ({
  label,
  trashedAt: entry.trashedAt,
  nodeId: entry.node.id,
  kind: entry.node.kind,
  title: entry.card ? entry.card.title : (entry.title ?? titleOfNode(entry.node)),
  hasFiles: (entry.card !== null && (entry.card.files || entry.card.data)) || entry.image?.moved === true,
  ...(entry.title === undefined ? {} : { sessionId: typeof entry.node.data.sessionId === 'string' ? entry.node.data.sessionId : null }),
})

/**
 * The Nodes in the trash of the Project whose data folder is `dataDir` whose image is not in their entry. The start-up
 * sweep of the images spares what they show: a crash in a restore can leave the only copy of an image back in its folder
 * while its Node is still here. An entry with its own copy spares nothing: the other file keeps it from being restored.
 */
export function trashedNodes(dataDir: string): LayoutNode[] {
  const trash = join(dataDir, TRASH_DIR)
  if (!existsSync(trash)) return []
  return diskTrashFs
    .folders(trash)
    .filter((name) => TRASH_LABEL_PATTERN.test(name))
    .flatMap((label) => {
      const entry = readJsonFile(join(trash, label, ENTRY_FILE), storedEntrySchema)
      return entry?.image && !nodeCardFiles.there(join(trash, label, entry.image.file)) ? [entry.node] : []
    })
}

/** Whether an entry folder has nothing of the person's, or is gone: a crash came before its entry.json, at most half of that is there. */
const holdsNothing = (dir: string): boolean => !existsSync(dir) || readdirSync(dir).every((name) => name.startsWith(`.${ENTRY_FILE}.`))

/** The time a label was made at (its first part). */
const labelTime = (label: string): number => Number(label.slice(0, label.indexOf('-')))

/** A refusal names a Node, a Card or an entry by its id, for the log; the window puts the name the person sees in its place (trashReason, src/renderer/canvas/history.ts). */
export class TrashStore {
  private readonly now: () => number
  private readonly fs: TrashFs
  private readonly move: (from: string, to: string) => void

  /** Does no I/O. */
  constructor(private readonly deps: TrashDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.fs = deps.fs ?? diskTrashFs
    this.move = deps.move ?? ((from, to) => moveWhenFree(from, to))
  }

  /** The folder of a Project's trash. Throws for a Project that is not in the list. */
  trashDir(projectId: string): string {
    return join(this.deps.dataDirOf(projectId), TRASH_DIR)
  }

  private entryDir(projectId: string, label: string): string {
    if (!TRASH_LABEL_PATTERN.test(label)) throw new Error(`${label} is not a trash label`)
    return join(this.trashDir(projectId), label)
  }

  /** The files `entry` names, each with its place in the entry folder `dir` and its place on the Canvas's side. */
  private filesOf(projectId: string, dir: string, { card, image }: StoredEntry): { from: string; to: string }[] {
    const paths = card === null ? null : this.deps.cardPaths(projectId, card.cardId)
    return [
      ...(paths !== null && card?.files === true ? [{ from: join(dir, CARD_FOLDER), to: paths.folder }] : []),
      ...(paths !== null && card?.data === true ? [{ from: join(dir, CARD_DATA_FILE), to: paths.data }] : []),
      ...(image?.moved === true ? [{ from: join(dir, image.file), to: join(imagesDirOf(this.deps.dataDirOf(projectId)), image.file) }] : []),
    ]
  }

  /**
   * Moves a Node to the trash: for a Card that no other Node shows, its folder and its data too;
   * then removes the Node from the Layout. Throws, having moved nothing, for a Node the user may
   * not delete. `screen` is the screen that asked, carried by the Layout change. `keep`: the
   * Browsers its Session opened that stay with the user (keepBrowsersSchema of the Layout's `remove`).
   * `title`: the name its Session shows on that screen; a Node of another kind is called by its own data.
   */
  put(projectId: string, nodeId: string, screen: string | null = null, keep?: readonly string[], title?: string): TrashedNode {
    const { layout } = this.deps.layout.get(projectId)
    const node = layout.nodes.find((each) => each.id === nodeId)
    if (!node) throw new Error(`Node ${nodeId} is no longer on the Canvas: there is nothing to delete`)
    const refusal = trashRefusal(node) ?? this.deps.busy?.(projectId, node) ?? null
    if (refusal !== null) throw new Error(refusal)

    const trashedAt = this.now()
    const label = `${trashedAt}-${randomBytes(4).toString('hex')}`
    const dir = this.entryDir(projectId, label)
    mkdirSync(dir, { recursive: true })

    const cardId = cardIdOf(node)
    const shared = cardId !== null && layout.nodes.some((each) => each.id !== nodeId && cardIdOf(each) === cardId)
    const moved: { from: string; to: string }[] = []
    let card: StoredEntry['card'] = null
    try {
      if (cardId !== null) {
        const found = cardOnDisk(this.deps.cardPaths(projectId, cardId), this.deps.dataDirOf(projectId))
        card = { cardId, files: !shared && found.folder, data: !shared && found.data, title: found.title }
      }
      const imageFile = imageFileOf(node)
      let image: StoredEntry['image'] = null
      if (imageFile !== null) {
        const dataDir = this.deps.dataDirOf(projectId)
        const from = join(imagesDirOf(dataDir), imageFile)
        const sharedImage = layout.nodes.some((each) => each.id !== nodeId && imageFileOf(each) === imageFile)
        image = { file: imageFile, moved: !sharedImage && placeOf(from, dataDir) === 'taken' }
      }
      const name = title === undefined || node.kind !== SESSION_NODE_KIND ? null : titleLine(title)
      const beside = this.besideOf(projectId, node, layout.nodes)
      const entry: StoredEntry = { trashedAt, node, card, image, ...(name === null ? {} : { title: name }), ...(beside === null ? {} : { beside }) }
      // Before the files: an entry without it is in no list, so a crash after the first move would hide them.
      writeJsonFile(join(dir, ENTRY_FILE), storedEntrySchema, entry)
      for (const { from: here, to: place } of this.filesOf(projectId, dir, entry)) {
        this.move(place, here)
        moved.push({ from: place, to: here })
      }
      this.deps.layout.apply(projectId, keep === undefined ? { op: 'remove', id: nodeId } : { op: 'remove', id: nodeId, keep: [...keep] }, screen)
      return summaryOf(label, entry)
    } catch (error) {
      // Put back what moved, newest first, and drop the half-made entry.
      for (const { from, to } of moved.reverse()) this.move(to, from)
      this.fs.removeTree(dir)
      throw error
    }
  }

  /** The Nodes of the Session of `node` that are there as it is deleted (`beside` of its entry); null when it has no Session. */
  private besideOf(projectId: string, node: LayoutNode, nodes: readonly LayoutNode[]): string[] | null {
    const session = sessionOfNode(node)
    if (session === null) return null
    const here = nodes.filter((each) => each.id !== node.id && sessionOfNode(each) === session)
    // One in the trash counts when this one was there as it was deleted: undone in any order, both come back.
    const gone = this.entries(projectId).filter(({ entry }) => sessionOfNode(entry.node) === session && entry.beside?.includes(node.id) === true)
    return [...new Set([...here.map((each) => each.id), ...gone.map(({ entry }) => entry.node.id)])]
  }

  /**
   * Puts an entry back: the Card's folder and data, then the Node with its old id and fields; the
   * entry folder is deleted once the Layout with the Node is on the disk, so a crash at any moment
   * leaves the Node in one of the two. Throws, having changed nothing, when the Node id is in the
   * Layout again, a Card with the same id was written meanwhile, or the Layout cannot be written.
   * `screen` as for put(). An entry a crash left behind after its restore — the Node on the Canvas,
   * its files no longer in the entry — is deleted, and the throw says that the Node is restored already.
   */
  restore(projectId: string, label: string, screen: string | null = null): TrashedNode {
    const dir = this.entryDir(projectId, label)
    const entry = readJsonFile(join(dir, ENTRY_FILE), storedEntrySchema)
    if (!entry) {
      throw new Error(
        existsSync(dir)
          ? `What the Trash knew of entry ${label} cannot be read, so it cannot be restored; its files stay in worfy's data folder, in ${TRASH_DIR}/${label}`
          : `The Trash no longer has entry ${label}: it was restored, or deleted after 3 days`,
      )
    }
    const { node, card, image } = entry
    if (this.deps.layout.get(projectId).layout.nodes.some((each) => each.id === node.id)) {
      const files = this.filesOf(projectId, dir, entry)
      if (files.length > 0 && !files.some(({ from }) => nodeCardFiles.there(from))) {
        this.fs.removeTree(dir)
        throw new Error(`Node ${node.id} is restored already and is on the Canvas; its old entry has left the Trash`)
      }
      throw new Error(`Node ${node.id} is on the Canvas again; delete it, then restore this one from the Trash`)
    }
    // Continued or shown again meanwhile, on a Node of its own: with both, one Session is on the Canvas twice. A Node that
    // was there beside this one already is no reason: the restore brings back what the person had.
    const session = sessionOfNode(node)
    const { beside } = entry
    const other = session === null || beside === undefined ? undefined : this.deps.layout.get(projectId).layout.nodes.find((each) => sessionOfNode(each) === session && !beside.includes(each.id))
    if (other !== undefined) throw new Error(`This Session has another Node ${isArchived(other) ? 'in the Archive: restore that one' : other.hidden ? 'that is hidden: show that one' : 'on the Canvas already'}`)

    const back: { from: string; to: string }[] = []
    /** Adds a move back; none when a restore cut short by a crash has made it: gone from the entry, and in its place. Throws for a file that is in neither. */
    const bring = (name: string, to: string): 'away' | 'taken' | 'free' => {
      const place = placeOf(to, this.deps.dataDirOf(projectId))
      const from = join(dir, name)
      if (placeOf(from, this.deps.dataDirOf(projectId)) === 'free') {
        if (place === 'taken') return 'free'
        if (place === 'free') throw new Error(`"${name}" of entry ${label} is neither in the Trash nor in its place, so the entry cannot be restored; what is left of it stays in worfy's data folder, in ${TRASH_DIR}/${label}, until 3 days after the deletion`)
      }
      back.push({ from, to })
      return place
    }
    if (card !== null) {
      const paths = this.deps.cardPaths(projectId, card.cardId)
      const places = [...(card.files ? [bring(CARD_FOLDER, paths.folder)] : []), ...(card.data ? [bring(CARD_DATA_FILE, paths.data)] : [])]
      if (places.includes('away')) throw new Error(`The folder of Card ${card.cardId} leads off this machine, or cannot be checked; the Card is not put back`)
      if (places.includes('taken')) throw new Error(`A Card with id ${card.cardId} exists again; delete it before restoring`)
    }
    if (image?.moved === true) {
      const place = bring(image.file, join(imagesDirOf(this.deps.dataDirOf(projectId)), image.file))
      if (place === 'away') throw new Error(`The images folder leads off this machine, or cannot be checked; the image is not put back`)
      // The person cannot tell one file from another: the start-up sweep (sweepImages) takes away the one no Node shows,
      // once it is SWEEP_GRACE_MS old; trashedNodes() does not spare it, as this entry has its own copy.
      if (place === 'taken')
        throw new Error(`The picture of this image is in worfy's data folder again; restart worfy in ${SWEEP_GRACE_MS / 60_000} minutes or later, which deletes a picture no Node shows, then restore the image from the Trash`)
    }

    const done: { from: string; to: string }[] = []
    try {
      for (const move of back) {
        mkdirSync(join(move.to, '..'), { recursive: true })
        this.move(move.from, move.to)
        done.push(move)
      }
      this.deps.layout.apply(projectId, { op: 'create', node }, screen, { saveFirst: true })
    } catch (error) {
      for (const { from, to } of done.reverse()) this.move(to, from)
      throw error
    }
    this.fs.removeTree(dir)
    return summaryOf(label, entry)
  }

  /** The Project's entries, newest first. An entry whose entry.json cannot be read is left out. */
  list(projectId: string): TrashedNode[] {
    return this.entries(projectId)
      .map(({ label, entry }) => summaryOf(label, entry))
      .sort((a, b) => b.trashedAt - a.trashedAt || b.label.localeCompare(a.label))
  }

  private entries(projectId: string): { label: string; entry: StoredEntry }[] {
    return this.labels(projectId).flatMap((label) => {
      const entry = readJsonFile(join(this.trashDir(projectId), label, ENTRY_FILE), storedEntrySchema)
      return entry ? [{ label, entry }] : []
    })
  }

  /**
   * Puts the files of a deletion a crash cut back to their Node (finishCut), then deletes the entries made more than
   * TRASH_KEEP_MS ago, but for one the Trash could not list, as its entry.json is missing or does not read: nobody saw that
   * it was there. It is named in `refused`, unless nothing is in it. So is one with files made before the Layout was lost:
   * nobody can tell whether its Node was still on the Canvas. So is one whose Restore a crash cut before its Node was on
   * the Canvas: restoring it once more ends that. An entry that cannot be removed does not
   * end it (worfy-windows ticket 44): the entry is named in `refused` with what its removal threw,
   * and the entries after it are still deleted — on every system, Windows too. The next purge
   * finds the entry again.
   *
   * What is left of a refused entry is what removeTree left. Off Windows an entry with a volume
   * mounted in its Card folder — put() moves a mount point along with one rename — or with a part
   * that cannot be looked at is refused before anything of it is removed: it is whole, and can
   * still be restored. An entry that fs.rmSync itself could not finish (a folder nothing may be
   * removed from) is as that call left it, as before. On Windows an entry the walk could not
   * finish is half removed, or whole when its own folder is busy (the walk asks a folder to go
   * before it lists it); and every such entry spends up to the five waits of its own removal —
   * half a second of the main process each, at every start, where the first one used to end the
   * loop — when the answer is "busy" (EBUSY, EPERM, ENOTEMPTY, EACCES). Any other answer ends its
   * removal at once.
   */
  purge(projectId: string): TrashPurge {
    const oldest = this.now() - TRASH_KEEP_MS
    const done: TrashPurge = { removed: [], putBack: [], refused: [] }
    let nodes: readonly LayoutNode[] | null | undefined
    const onCanvas = (): readonly LayoutNode[] | null => (nodes === undefined ? (nodes = (this.deps.nodes ?? ((id: string) => this.deps.layout.get(id).layout.nodes))(projectId)) : nodes)
    /** When the Layout was last lost: the Nodes of before are in the file set aside, not on the Canvas. */
    const lostAt = lastSetAside(join(this.deps.dataDirOf(projectId), LAYOUT_FILE))
    for (const label of this.labels(projectId)) {
      const dir = this.entryDir(projectId, label)
      try {
        const entry = readJsonFile(join(dir, ENTRY_FILE), storedEntrySchema)
        if (entry !== undefined && this.finishCut(projectId, dir, entry, onCanvas)) {
          done.putBack.push(label)
          continue
        }
        if (labelTime(label) >= oldest) continue
        if (entry === undefined && !holdsNothing(dir)) throw new Error(`its ${ENTRY_FILE} is missing or cannot be read, so the Trash never showed it`)
        if (entry !== undefined && this.filesOf(projectId, dir, entry).some(({ from }) => nodeCardFiles.there(from)) && (labelTime(label) <= lostAt || onCanvas() === null))
          throw new Error(`${LAYOUT_FILE} cannot be read, or was set aside after this deletion: whether a crash cut it short is not known, and its files may be the only copy`)
        // Its Node is in no Layout yet: the entry alone knows it, and has the files that did not move.
        if (entry !== undefined && this.filesOf(projectId, dir, entry).some(({ from, to }) => !nodeCardFiles.there(from) && placeOf(to, this.deps.dataDirOf(projectId)) === 'taken'))
          throw new Error('a crash cut its Restore short: some of its files are back in their place, its Node is not; restore it from the Trash once more')
        this.fs.removeTree(dir)
        done.removed.push(label)
      } catch (error) {
        done.refused.push({ label, error })
      }
    }
    return done
  }

  /**
   * An entry whose Node is on the Canvas still, showing the Card or the image the entry names: a crash cut its deletion, or
   * the last step of its Restore. What the entry has of the files goes back to its place, and the entry goes; answers whether
   * it did. Not when something else has such a place: the Card was made anew, and the entry holds the one before it.
   */
  private finishCut(projectId: string, dir: string, entry: StoredEntry, onCanvas: () => readonly LayoutNode[] | null): boolean {
    const files = this.filesOf(projectId, dir, entry)
    if (files.length === 0) return false
    const node = onCanvas()?.find((each) => each.id === entry.node.id)
    if (node === undefined || cardIdOf(node) !== cardIdOf(entry.node) || imageFileOf(node) !== imageFileOf(entry.node)) return false
    const here = files.filter(({ from }) => nodeCardFiles.there(from))
    if (here.some(({ to }) => placeOf(to, this.deps.dataDirOf(projectId)) !== 'free')) return false
    try {
      for (const { from, to } of here) {
        mkdirSync(join(to, '..'), { recursive: true })
        this.move(from, to)
      }
    } catch (error) {
      throw new Error('its deletion was cut short, and its files could not be put back', { cause: error })
    }
    this.fs.removeTree(dir)
    return true
  }

  /** The entry folders of the Project's trash; anything else in it is not ours to read or delete. */
  private labels(projectId: string): string[] {
    try {
      return this.fs.folders(this.trashDir(projectId)).filter((name) => TRASH_LABEL_PATTERN.test(name))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }
}
