// The pictures of "Something is wrong" (worfy-guided-acceptance ticket 06): a Check copy takes its own window, and the person leaves
// "Attach this picture" ticked. They are private: `<Project data folder>/acceptance-pictures/<name>`, each for its user
// alone (0600), beside an index that says which item each is of (ADR-0005). The path of one goes to the agent in the message
// with the decision and nowhere else; a Ticket gets the name, and no channel answers a picture to a window, a Linked
// machine or a phone. No name and no path of one stands in a log.
//
// One goes when its answer becomes a Yes or a Skip, when a new answer of the copy has another picture or none, when its item has its Pass — a Pass of the rework
// Ticket is recorded on the item it reworks too (harness/skills/owner-check/record.cjs) — after PICTURE_DAYS, and with its Project.
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { WorkflowModel } from '../../shared/workflow/types'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { removeFile, removeTree } from '../storage/remove'
import { itemTextHash } from './sent-store'

export const ACCEPTANCE_PICTURES = 'acceptance-pictures'
const INDEX = 'index.json'
/** How long a picture is kept when its item gets no Pass. */
export const PICTURE_DAYS = 30
const KEPT_MS = PICTURE_DAYS * 24 * 60 * 60 * 1000

const pictureSchema = z.object({
  /** The name of the file; record.cjs of the skill owner-check takes names of this form only. */
  name: z.string().regex(/^[0-9a-f]+\.png$/u),
  epic: z.string().min(1),
  num: z.number().int().nonnegative(),
  /** The item by the hash of its text: its number may change. */
  textHash: z.string().min(1),
  at: z.iso.datetime(),
})
type Picture = z.infer<typeof pictureSchema>
const indexSchema = z.object({ version: z.literal(1), pictures: z.array(pictureSchema) })

export interface PictureOf {
  epic: string
  num: number
  /** The item's text as the person saw it. */
  text: string
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? 'an error'

export class AcceptancePictures {
  /** What the index of each Project says, once read. */
  private readonly known = new Map<string, Picture[]>()

  constructor(
    private readonly dataDir: (projectId: string) => string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Keeps a picture and answers its name. Throws, without a path, when the disk does not take it. */
  keep(projectId: string, { epic, num, text }: PictureOf, png: Buffer): string {
    const name = `${randomBytes(8).toString('hex')}.png`
    const folder = this.folder(projectId)
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      writeFileSync(join(folder, name), png, { mode: 0o600, flag: 'wx' })
      this.write(projectId, [...this.read(projectId), { name, epic, num, textHash: itemTextHash(text), at: new Date(this.now()).toISOString() }])
    } catch (error) {
      this.remove(projectId, name)
      throw new Error(`The picture could not be kept on this computer (${codeOf(error)}): try again, or leave it out`, { cause: error })
    }
    return name
  }

  /** The file of a picture, for the message to the agent; null when it is there no more. */
  path(projectId: string, name: string): string | null {
    return this.safely(projectId, () => this.read(projectId).some((each) => each.name === name)) === true ? join(this.folder(projectId), name) : null
  }

  drop(projectId: string, name: string): void {
    this.safely(projectId, () => this.leave(projectId, (each) => each.name !== name))
  }

  /** The Project left the list, and its pictures go with it. Throws, without a path, when the disk holds one. */
  forget(projectId: string): void {
    this.known.delete(projectId)
    try {
      removeTree(this.folder(projectId))
    } catch (error) {
      throw new Error(codeOf(error), { cause: error })
    }
  }

  /** Removes the pictures that are due. `model`: the Tickets of the Project as last read well; null while they are not. */
  tidy(projectId: string, model: Pick<WorkflowModel, 'tickets'> | null): void {
    this.safely(projectId, () => {
      const first = !this.known.has(projectId)
      const due = ({ epic, num, textHash, at }: Picture): boolean => {
        if (this.now() - Date.parse(at) >= KEPT_MS) return true
        const items = model?.tickets.find((each) => each.epic === epic && each.num === num)?.evidence ?? []
        const own = items.filter(({ text }) => itemTextHash(text) === textHash)
        // Of several items with one text every one has its Pass.
        return own.length > 0 && own.every(({ checked, state }) => checked || state === 'verified')
      }
      this.leave(projectId, (each) => !due(each))
      // Once a start: a file worfy could not delete, or was writing as it ended.
      if (first) this.strays(projectId)
    })
  }

  private folder(projectId: string): string {
    return join(this.dataDir(projectId), ACCEPTANCE_PICTURES)
  }

  private read(projectId: string): Picture[] {
    let pictures = this.known.get(projectId)
    if (pictures === undefined) {
      pictures = readJsonFile(join(this.folder(projectId), INDEX), indexSchema)?.pictures ?? []
      this.known.set(projectId, pictures)
    }
    return pictures
  }

  private write(projectId: string, pictures: Picture[]): void {
    if (pictures.length === 0) removeTree(this.folder(projectId))
    else writeJsonFile(join(this.folder(projectId), INDEX), indexSchema, { version: 1, pictures }, { mode: 0o600 })
    this.known.set(projectId, pictures)
  }

  private leave(projectId: string, stays: (picture: Picture) => boolean): void {
    const before = this.read(projectId)
    const after = before.filter(stays)
    if (after.length === before.length) return
    // The files first: one the index names no more would lie there until the next start.
    for (const { name } of before) if (!after.some((each) => each.name === name)) removeFile(join(this.folder(projectId), name))
    this.write(projectId, after)
  }

  private strays(projectId: string): void {
    const names = new Set([INDEX, ...this.read(projectId).map(({ name }) => name)])
    let files: string[]
    try {
      files = readdirSync(this.folder(projectId))
    } catch {
      return
    }
    for (const file of files) if (!names.has(file)) removeFile(join(this.folder(projectId), file))
  }

  private remove(projectId: string, name: string): void {
    this.safely(projectId, () => removeFile(join(this.folder(projectId), name)))
  }

  /** A disk that refuses is asked again at the next look; the queue and the answers go on without it. */
  private safely<T>(projectId: string, task: () => T): T | undefined {
    try {
      return task()
    } catch (error) {
      console.warn(`[acceptance] ${projectId}: the pictures of the checks could not be looked after (${codeOf(error)}); tried again later`)
      return undefined
    }
  }
}
