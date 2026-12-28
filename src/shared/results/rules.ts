// The rules that make the list of Results (ADR-0120, points 1, 3 and 4; worfy-results ticket 03): what counts as a
// Result, when it came, where it comes from, the order of the list, and the tiles of Results and Library — the
// screenshots of one Ticket in one tile with "+N", the light and the dark shot of one screen as one screenshot.
// main gathers the facts (src/main/results/sources.ts) and calls assembleResults; the window calls resultTiles on the
// list main sent. Pure: no Node, no DOM.
import { evidenceFileOf, VIDEO_EXTENSIONS } from '../workflow/evidence'
import type { Epic, Ticket } from '../workflow/types'
import type { Result, ResultImage, ResultOrigin } from './result'

/** The pictures a `screenshot` Evidence line shows: the image files the Evidence store serves and the window draws. */
const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp)$/iu

/** A prototype: an `.html` file right in a topic's folder, not a hidden one. */
export function isPrototypeFile(name: string): boolean {
  return !name.startsWith('.') && /\.html?$/iu.test(name)
}

/**
 * What an Evidence line of Epic `epic` shows as a Result: a screenshot (a `screenshot` line naming an image file) or a
 * clip (a `video` line naming a .webm or .mp4), with the file below the Tickets root; null for any other line, a line
 * that failed, and a ref that is no file of the Epic's `evidence/` folder.
 */
export function evidenceResultOf(epic: string, line: { kind: string; verdict: string; ref: string }): { kind: 'screenshot' | 'clip'; path: string } | null {
  if (line.verdict !== 'pass') return null
  const path = evidenceFileOf(epic, line.ref)
  if (path === null) return null
  const lower = path.toLowerCase()
  if (line.kind === 'screenshot' && IMAGE_FILE.test(lower)) return { kind: 'screenshot', path }
  if (line.kind === 'video' && VIDEO_EXTENSIONS.some((extension) => lower.endsWith(extension))) return { kind: 'clip', path }
  return null
}

/** `<name>-light.<ext>` and `<name>-dark.<ext>`: the two themes of one screen, as the e2e helpers name them. */
const THEMED = /^(.*)-(light|dark)(\.[^./]+)$/u

/** The screen a file shows and its theme; null for a file that names no theme. */
export function themeOf(path: string): { screen: string; theme: 'light' | 'dark' } | null {
  const match = THEMED.exec(path)
  return match ? { screen: `${match[1]!}${match[3]!}`, theme: match[2] as 'light' | 'dark' } : null
}

/**
 * When a prototype came (ADR-0120, point 3): the commit that brought this version of the file to the main branch when
 * the main branch ever had it (`versions`: each blob the file had there, with the time of the newest commit that made
 * it so); otherwise — the file differs from every version of main, or there is no main branch to ask (Silent mode) —
 * its time on disk.
 */
export function prototypeTime(file: { blob: string | null; mtimeMs: number; versions: ReadonlyMap<string, number> | null }): { at: number; from: 'commit' | 'disk' } {
  const committed = file.blob === null ? undefined : file.versions?.get(file.blob)
  return committed === undefined ? { at: file.mtimeMs, from: 'disk' } : { at: committed, from: 'commit' }
}

/**
 * When a file of the Tickets — an Evidence file, a story file — came (ADR-0120, point 3): the commit that added it to the
 * main branch (`added`). Read from the main branch, a file whose addition git cannot tell takes the time of the commit
 * read (`fallback`); read from the folder (Silent mode, a Tickets root outside git), `added` holds the files' times on
 * disk and a file not on disk has none: null, and it is no Result.
 */
export function fileTime(path: string, times: { added: ReadonlyMap<string, number>; fallback: number | null }): number | null {
  return times.added.get(path) ?? times.fallback
}

/** A Card: its id, the <title> of its index.html, when its files last changed, its last editor and its first link. */
export interface CardFact {
  cardId: string
  title: string | null
  /** The newest modification time of the Card's files, ms. */
  changedAt: number
  session: string | null
  link: { epic: string; num: number | null } | null
  /** Its picture (worfy-results ticket 07): the version to show and the files kept of it; absent — not taken here. */
  picture?: Extract<ResultImage, { status: 'picture' }>
}

/** A prototype file of a topic, as it lies on disk now. */
export interface PrototypeFact {
  topic: string
  file: string
  /** Its path as `shell.openInEditor` takes it. */
  open: string
  title: string | null
  mtimeMs: number
  /** The git blob id of its bytes; null when it was not read (too large, unreadable). */
  blob: string | null
  /** Each blob the file had on the main branch with the time of the commit that made it so; null without a main branch. */
  versions: ReadonlyMap<string, number> | null
  /** Its picture (worfy-results ticket 08): the version of its file to show and the files kept of it; absent — not taken here. */
  picture?: Extract<ResultImage, { status: 'picture' }>
}

/** A Code story made by the button (src/main/stories/store.ts), by its key. */
export interface SavedStoryFact {
  key: string
  savedAt: string
  kind: 'pr' | 'epic'
  title: string
  epic: string | null
  ticket: number | null
  pr: number | null
}

/** The workflow model of the Project and the times of its files. */
export interface WorkflowFacts {
  epics: readonly Pick<Epic, 'epic' | 'title' | 'stories'>[]
  tickets: readonly Pick<Ticket, 'epic' | 'num' | 'title' | 'pr' | 'evidence'>[]
  /** The main branch commit the model was read from; null when it was read from the folder. */
  commit: string | null
  /** When each file below the Tickets root came, by path (fileTime). */
  added: ReadonlyMap<string, number>
  fallback: number | null
}

export interface ResultFacts {
  cards: readonly CardFact[]
  prototypes: readonly PrototypeFact[]
  workflow: WorkflowFacts | null
  saved: readonly SavedStoryFact[]
}

const NO_ORIGIN: ResultOrigin = { session: null, epic: null, ticket: null, pr: null, topic: null }
const iso = (ms: number): string => new Date(ms).toISOString()
const noImage = (reason: Extract<ResultImage, { status: 'none' }>['reason']): ResultImage => ({ status: 'none', reason })

/** Newest first; Results of the same time by id, so one list always comes in one order. */
export function orderResults(results: readonly Result[]): Result[] {
  return [...results].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at < b.at ? 1 : -1))
}

type EvidenceResult = Result & { image: Extract<ResultImage, { status: 'evidence' }> }

/** The light and the dark shot of one screen as one screenshot: `first`, the one named first, with both files and the newer time. */
function pairOf(light: EvidenceResult, dark: EvidenceResult, first: EvidenceResult): EvidenceResult {
  const path = light.image.path
  return {
    ...first,
    id: `${light.kind}:${path}`,
    at: light.at > dark.at ? light.at : dark.at,
    image: { ...first.image, path, darkPath: dark.image.path },
    open: { kind: 'evidence', path },
  }
}

/**
 * The screenshots and clips of the Tickets: one Result per file, the two themes of one screen as one screenshot:
 * `<name>-light` with `<name>-dark`, else a `<name>` with no theme beside a lone `<name>-dark`. A `<name>` beside a
 * `<name>-light` is a shot of its own.
 */
function evidenceResults(workflow: WorkflowFacts): Result[] {
  const byPath = new Map<string, EvidenceResult>()
  for (const ticket of workflow.tickets) {
    for (const line of (ticket.evidence ?? []).flatMap((item) => item.evidence)) {
      const found = evidenceResultOf(ticket.epic, line)
      if (found === null) continue
      const at = fileTime(found.path, workflow)
      if (at === null) continue
      if (byPath.has(found.path)) continue
      byPath.set(found.path, {
        id: `${found.kind}:${found.path}`,
        kind: found.kind,
        title: ticket.title.trim() || `${ticket.epic} ${String(ticket.num).padStart(2, '0')}`,
        at: iso(at),
        origin: { ...NO_ORIGIN, epic: ticket.epic, ticket: ticket.num, pr: ticket.pr ?? null },
        image: { status: 'evidence', path: found.path, darkPath: null, commit: workflow.commit },
        open: { kind: 'evidence', path: found.path },
      })
    }
  }
  const place = new Map([...byPath.values()].map((result, index) => [result, index]))
  const results = new Set(byPath.values())
  for (const result of byPath.values()) {
    const themed = result.kind === 'screenshot' ? themeOf(result.image.path) : null
    if (themed?.theme !== 'dark') continue
    const light = byPath.get(themed.screen.replace(/(\.[^./]+)$/u, '-light$1')) ?? byPath.get(themed.screen)
    if (light === undefined) continue
    results.delete(light)
    results.delete(result)
    results.add(pairOf(light, result, place.get(light)! < place.get(result)! ? light : result))
  }
  return [...results]
}

/** The Code stories committed with the Tickets: an Epic's `story.md` and its PR stories. */
function storyFileResults(workflow: WorkflowFacts): Result[] {
  const results: Result[] = []
  for (const epic of workflow.epics) {
    for (const story of epic.stories ?? []) {
      const at = fileTime(story.path, workflow)
      if (at === null) continue
      const num = story.ticket === null ? null : Number(story.ticket)
      const ticket = num === null ? undefined : workflow.tickets.find((each) => each.epic === epic.epic && each.num === num)
      const file = story.path.split('/').at(-1)!.replace(/\.md$/u, '')
      const title = story.kind === 'epic' ? epic.title?.trim() || epic.epic : ticket?.title.trim() || file
      results.push({
        id: `story:${story.path}`,
        kind: 'story',
        title,
        at: iso(at),
        origin: { ...NO_ORIGIN, epic: epic.epic, ticket: num, pr: ticket?.pr ?? null },
        image: noImage('story'),
        open: { kind: 'story', path: story.path },
      })
    }
  }
  return results
}

/** Every Result of the facts, newest first (ADR-0120, points 1, 3 and 4). Writes nothing, reads nothing. */
export function assembleResults(facts: ResultFacts): Result[] {
  const results: Result[] = []
  for (const card of facts.cards) {
    results.push({
      id: `card:${card.cardId}`,
      kind: 'card',
      title: card.title?.trim() || card.cardId,
      at: iso(card.changedAt),
      origin: { ...NO_ORIGIN, session: card.session, epic: card.link?.epic ?? null, ticket: card.link?.num ?? null },
      image: card.picture ?? noImage('not-taken'),
      open: { kind: 'card', cardId: card.cardId },
    })
  }
  for (const prototype of facts.prototypes) {
    results.push({
      id: prototypeResultId(prototype.topic, prototype.file),
      kind: 'prototype',
      title: prototype.title?.trim() || prototype.file.replace(/\.html?$/iu, ''),
      at: iso(prototypeTime(prototype).at),
      origin: { ...NO_ORIGIN, topic: prototype.topic },
      image: prototype.picture ?? noImage('not-taken'),
      open: { kind: 'file', path: prototype.open },
    })
  }
  if (facts.workflow !== null) results.push(...evidenceResults(facts.workflow), ...storyFileResults(facts.workflow))
  for (const story of facts.saved) {
    results.push({
      id: `saved-story:${story.key}`,
      kind: 'story',
      title: story.title.trim() || story.key,
      at: new Date(story.savedAt).toISOString(),
      origin: { ...NO_ORIGIN, epic: story.epic, ticket: story.ticket, pr: story.pr },
      image: noImage('story'),
      open: { kind: 'saved-story', key: story.key },
    })
  }
  return orderResults(results)
}

/** The id of the Result of prototype `file` of `topic`: what prototypeOf reads back, and `results.file` asks for. */
export const prototypeResultId = (topic: string, file: string): string => `prototype:${topic}/${file}`

/**
 * The topic and the file of a prototype Result, read off its id `prototype:<topic>/<file>` (a topic name holds no `/`):
 * what the window asks the prototype's picture by (worfy-results ticket 08). Null for any other Result.
 */
export function prototypeOf(result: Pick<Result, 'id' | 'kind' | 'origin'>): { topic: string; file: string } | null {
  const topic = result.origin.topic
  const prefix = `prototype:${topic ?? ''}/`
  if (result.kind !== 'prototype' || topic === null || !result.id.startsWith(prefix) || result.id.length === prefix.length) return null
  return { topic, file: result.id.slice(prefix.length) }
}

/** One tile of Results or Library: a Result with a picture, and how many more screenshots of its Ticket it stands for. */
export interface ResultTile {
  result: Result
  /** The other screenshots of the same Ticket ("+N"); 0 for any other tile. */
  more: number
}

/**
 * The tiles of an ordered list (ADR-0120, point 2): every Result but a Code story, which is never a tile; the
 * screenshots of one Ticket as one tile — its newest screenshot — with the number of the others.
 */
export function resultTiles(results: readonly Result[]): ResultTile[] {
  const tiles: ResultTile[] = []
  const ofTicket = new Map<string, ResultTile>()
  for (const result of results) {
    if (result.kind === 'story') continue
    if (result.kind !== 'screenshot' || result.origin.epic === null || result.origin.ticket === null) {
      tiles.push({ result, more: 0 })
      continue
    }
    const key = `${result.origin.epic}/${String(result.origin.ticket)}`
    const tile = ofTicket.get(key)
    if (tile !== undefined) {
      tile.more += 1
      continue
    }
    const fresh = { result, more: 0 }
    ofTicket.set(key, fresh)
    tiles.push(fresh)
  }
  return tiles
}
