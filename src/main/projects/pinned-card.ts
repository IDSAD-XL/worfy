// The Pinned Card of a Project (worfy-results ticket 09; ADR-0120, point 7; Amendment of ADR-0005 from 2026-12-04):
// `<Project data folder>/pinned-card.json`, next to settings.json and asks.json, in worfy's own data folder. One Card
// per Project; unpinning writes `cardId: null`. Only main writes it, on Pin or Unpin from a window of this Machine
// (src/main/ipc/pinned-card.ts). Nothing goes into the Project's repository, and the Layout is not touched: the Card's
// Nodes on the Canvas stay as they are.
import { join } from 'node:path'
import { z } from 'zod'
import { CARD_ID_PATTERN } from '../../shared/ipc/cards'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

export const PINNED_CARD_FILE = 'pinned-card.json'

const pinnedCardFileSchema = z.object({ cardId: z.string().regex(CARD_ID_PATTERN).nullable() })

export const pinnedCardPath = (projectDataDir: string): string => join(projectDataDir, PINNED_CARD_FILE)

/** The Card the Project pins; null when there is no file yet or it pins none (an unreadable file is set aside by readJsonFile). */
export function readPinnedCard(projectDataDir: string): string | null {
  return readJsonFile(pinnedCardPath(projectDataDir), pinnedCardFileSchema)?.cardId ?? null
}

/** Pins `cardId` in place of the Card pinned before; null unpins. */
export function writePinnedCard(projectDataDir: string, cardId: string | null): void {
  writeJsonFile(pinnedCardPath(projectDataDir), pinnedCardFileSchema, { cardId })
}
