// The file of the cards of the chat, `<data folder>/assistant/change-cards.json` (worfy-polish ticket 557, ADR-0005).
import { join } from 'node:path'
import { copyAside, readJsonFile, writeJsonFile } from '../../storage/json-file'
import { changeCardsFileSchema, changeCardsPartsSchema, readableParts, type ChangeCardsStore } from './cards'

/** The file under worfy's data root. */
export const changeCardsPath = (root: string): string => join(root, 'assistant', 'change-cards.json')

/**
 * The cards in `file`. One that cannot be read (another build wrote it) is left out, with a copy of the file set aside, and
 * the others stay; they are written at once, so the next start finds nothing to set aside again. A file that is no list of
 * cards at all readJsonFile sets aside, and the cards start afresh.
 */
export const changeCardsFile = (file: string): ChangeCardsStore => ({
  read: () => {
    const parts = readJsonFile(file, changeCardsPartsSchema)
    if (parts === undefined) return { cards: [], untold: [] }
    const { state, lost } = readableParts(parts)
    if (lost > 0) {
      copyAside(file)
      console.warn(`[assistant] ${lost} of the cards of the chat cannot be read and are left out; a copy of their file is kept beside it`)
      try {
        writeJsonFile(file, changeCardsFileSchema, state)
      } catch (error) {
        console.warn('[assistant] the readable cards of the chat were not written', error)
      }
    }
    return state
  },
  write: (state) => writeJsonFile(file, changeCardsFileSchema, state),
})
