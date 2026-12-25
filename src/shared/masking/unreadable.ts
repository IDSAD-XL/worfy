// A text whose Masking settings cannot be read does not go to the agent (owner's decision, worfy-polish ticket 427): nothing
// says what to hide in it. In shared code, as the input field knows the refusal by its words and offers «Send as is».

import type { MaskingSettings } from './engine'

/**
 * The Masking settings as main reads them. `ownWordsLost`: why the own words are not known, though the rest is
 * (worfy-polish ticket 437): settings that hide own words are then as good as unreadable, others hold.
 */
export interface ReadMaskingSettings extends MaskingSettings {
  ownWordsLost?: string
}

/** Why the own word list of a Project is not known, until it is saved again. */
export class OwnWordsLost extends Error {
  /** `setAside`: the name the damaged store file is kept under; null: the entry alone is broken. */
  constructor(setAside: string | null) {
    super(`${setAside === null ? 'the own words in masking/store.json could not be read' : `masking/store.json, which keeps the own words, was damaged and is kept as ${setAside}`}. Check Own words in Project settings and press Save`)
    this.name = 'OwnWordsLost'
  }
}

/** How the refusal starts, before the reason. */
export const NOT_MASKED = 'Not sent: worfy could not read the Masking settings of the Project'

/** Whether `error`, the reason a message was not sent, is that refusal. */
export const isNotMasked = (error: string): boolean => error.includes(NOT_MASKED)
