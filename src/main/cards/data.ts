// A Card's own data (ticket 26): one JSON value per Card, at most CARD_DATA_LIMIT_BYTES, in
// <Project data folder>/card-data/<card id>.json — worfy's own state, never the Project's
// repository (ADR-0005). The Card reaches it only through window.worfy.data (the Card API); the
// file is written atomically as compact JSON, the form the limit counts (src/main/storage/json-file.ts).
// A write is held to CARD_DATA_LIMIT_LEVELS too; a file is read whatever its depth, so data an older
// build saved is never set aside for it (worfy-polish ticket 267).
// A write needs the Card's folder: a page still open for a moment after its Card went to the trash
// must not leave new data behind, or the Card could not be restored (worfy-polish ticket 393).
import { lstatSync, readFileSync } from 'node:fs'
import * as nativePath from 'node:path'
import { join } from 'node:path'
import { cardDataSchema, jsonByteLength, newCardDataSchema, type CardData } from '../../shared/cards/bridge'
import { CARD_ID_PATTERN } from '../../shared/ipc/cards'
import { projectStore } from '../projects/store'
import { leadsToRemoteSync, type RemoteLinkSyncOptions } from '../remote-links'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

/** The folder of the Cards' data, inside a Project's data folder. */
export const CARD_DATA_DIR = 'card-data'

/** The folder of a Project's Cards, inside its data folder. */
export const CARDS_DIR = 'cards'

/**
 * Whether the Card's folder is there, by lstat: a folder that is a link counts, and is not followed. Behind a link that
 * leads off the machine the Card is missing and the folder is not looked at, as in src/main/cards/store.ts and the trash.
 * `links` and `there` are replaced in tests.
 */
export function cardThere(
  dataDir: string,
  cardId: string,
  links: RemoteLinkSyncOptions = { paths: nativePath },
  there = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined,
): boolean {
  const cards = links.paths.join(dataDir, CARDS_DIR)
  return !leadsToRemoteSync(cards, [dataDir], links) && there(links.paths.join(cards, cardId))
}

/** The text of a data file, that of null when there is none; undefined when it cannot be read. */
function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'null\n' : undefined
  }
}

export class CardDataStore {
  /** `dataDirOf` throws for a Project that is not in the list. Does no I/O. */
  constructor(private readonly dataDirOf: (projectId: string) => string) {}

  /** The file of one Card's data. Throws for an invalid Card id or an unknown Project. */
  file(projectId: string, cardId: string): string {
    if (!CARD_ID_PATTERN.test(cardId)) throw new Error(`${cardId} is not a valid Card id`)
    return join(this.dataDirOf(projectId), CARD_DATA_DIR, `${cardId}.json`)
  }

  /** The Card's data; null when it has stored none (or its file could not be read and was set aside). */
  get(projectId: string, cardId: string): CardData {
    return readJsonFile(this.file(projectId, cardId), cardDataSchema) ?? null
  }

  /**
   * Replaces the Card's data. A value over a limit or not JSON, and a Card whose folder is gone, throw before anything is
   * written. Returns the value's size, and whether it differs from the data there was: no data counts as null.
   */
  set(projectId: string, cardId: string, value: CardData): { bytes: number; changed: boolean } {
    const file = this.file(projectId, cardId)
    if (!cardThere(this.dataDirOf(projectId), cardId)) throw new Error(`Card ${cardId} was deleted: its data is not saved`)
    const before = textOf(file)
    writeJsonFile(file, newCardDataSchema, value, { compact: true })
    for (const listener of [...dataListeners]) {
      try {
        listener(projectId, cardId)
      } catch (error) {
        console.error('[cards] a listener of Card data failed', error)
      }
    }
    return { bytes: jsonByteLength(value), changed: before !== `${JSON.stringify(value)}\n` }
  }
}

const dataListeners = new Set<(projectId: string, cardId: string) => void>()

/**
 * Tells `listener` of each Card's data written through a store (worfy-results ticket 07: the Card's picture is taken
 * again when its data changes). Answers the function that stops.
 */
export function onCardDataSet(listener: (projectId: string, cardId: string) => void): () => void {
  dataListeners.add(listener)
  return () => dataListeners.delete(listener)
}

let shared: CardDataStore | undefined

/** The store of the running app, over the Projects' data folders. */
export function cardDataStore(): CardDataStore {
  shared ??= new CardDataStore((projectId) => {
    const projects = projectStore()
    return projects.dataDir(projects.get(projectId).id)
  })
  return shared
}
