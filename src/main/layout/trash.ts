// The trash of each Project (ticket 30): <Project data folder>/trash/<label>/, one folder per
// deleted Node, inside worfy's own data folder (ADR-0005). Nothing here reaches the Project's
// repository or the Claude home: every path is built from the Project's data folder, a Card id
// (CARD_ID_PATTERN) and a label (TRASH_LABEL_PATTERN), none of which can name another folder.
//
// An entry folder holds entry.json — the Node's Layout entry, when it was deleted, which Card it
// showed, the name a Session had on the Canvas — and, for a Card, `card/` (the Card's folder, moved) and `card-data.json` (its data,
// moved). The Node leaves the Layout through the Layout store like any other operation (main is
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
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { removeTree } from '../storage/remove'
import { imageFileOf, imagesDirOf, SWEEP_GRACE_MS } from './images'
import { sessionOfNode } from './store'

/** The folder of a Project's trash, inside its data folder. */
export const TRASH_DIR = 'trash'
const ENTRY_FILE = 'entry.json'
const CARD_FOLDER = 'card'
const CARD_DATA_FILE = 'card-data.json'

export const TITLE_LENGTH_LIMIT = 200

const storedEntrySchema = z.object({
  trashedAt: z.number().int().nonnegative(),
  node: layoutNodeSchema,
  /** The Card the Node showed and what of it moved here; null for a Node of another kind. */
  card: z
    .object({
      cardId: z.string().regex(CARD_ID_PATTERN),
      files: z.boolean(),
      data: z.boolean(),
      title: z.string().nullable(),
    })
    .nullable(),
  /** The image file of an `image` Node, and whether it moved here; absent or null for a Node of another kind. */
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

/** What purge() did: the labels of the entries it deleted, and the entries it had to leave, each with what its removal threw. */
export interface TrashPurge {
  removed: string[]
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
  /** Whether something is at the path, by lstat: a link is there whatever it leads to. */
  there: (path: string) => boolean
  readText: (path: string) => string
}

const nodeCardFiles: CardFilesFs = {
  there: (path) => {
    try {
      lstatSync(path)
      return true
    } catch {
      return false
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
        const paths = this.deps.cardPaths(projectId, cardId)
        const found = cardOnDisk(paths, this.deps.dataDirOf(projectId))
        const move = (there: boolean, from: string, to: string): boolean => {
          if (shared || !there) return false
          this.move(from, to)
          moved.push({ from, to })
          return true
        }
        const files = move(found.folder, paths.folder, join(dir, CARD_FOLDER))
        const data = move(found.data, paths.data, join(dir, CARD_DATA_FILE))
        card = { cardId, files, data, title: found.title }
      }
      const imageFile = imageFileOf(node)
      let image: StoredEntry['image'] = null
      if (imageFile !== null) {
        const dataDir = this.deps.dataDirOf(projectId)
        const from = join(imagesDirOf(dataDir), imageFile)
        const sharedImage = layout.nodes.some((each) => each.id !== nodeId && imageFileOf(each) === imageFile)
        const there = placeOf(from, dataDir) === 'taken'
        const imageMoved = !sharedImage && there
        if (imageMoved) {
          const to = join(dir, imageFile)
          this.move(from, to)
          moved.push({ from, to })
        }
        image = { file: imageFile, moved: imageMoved }
      }
      const name = title === undefined || node.kind !== SESSION_NODE_KIND ? null : titleLine(title)
      const beside = this.besideOf(projectId, node, layout.nodes)
      const entry: StoredEntry = { trashedAt, node, card, image, ...(name === null ? {} : { title: name }), ...(beside === null ? {} : { beside }) }
      writeJsonFile(join(dir, ENTRY_FILE), storedEntrySchema, entry)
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
    if (!entry) throw new Error(`The Trash no longer has entry ${label}: it was restored, or deleted after 3 days`)
    const { node, card, image } = entry
    if (this.deps.layout.get(projectId).layout.nodes.some((each) => each.id === node.id)) {
      const files = [...(card?.files === true ? [CARD_FOLDER] : []), ...(card?.data === true ? [CARD_DATA_FILE] : []), ...(image?.moved === true ? [image.file] : [])]
      if (files.length > 0 && !files.some((name) => nodeCardFiles.there(join(dir, name)))) {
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
    /** Adds a move back; none when a restore cut short by a crash has made it: gone from the entry, and in its place. */
    const bring = (name: string, to: string): 'away' | 'taken' | 'free' => {
      const place = placeOf(to, this.deps.dataDirOf(projectId))
      const from = join(dir, name)
      if (place === 'taken' && placeOf(from, this.deps.dataDirOf(projectId)) === 'free') return 'free'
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
   * Deletes the entries made more than TRASH_KEEP_MS ago. An entry that cannot be removed does not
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
    const done: TrashPurge = { removed: [], refused: [] }
    for (const label of this.labels(projectId)) {
      if (labelTime(label) >= oldest) continue
      try {
        this.fs.removeTree(this.entryDir(projectId, label))
        done.removed.push(label)
      } catch (error) {
        done.refused.push({ label, error })
      }
    }
    return done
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
