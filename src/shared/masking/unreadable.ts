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

/** What the person can do about a lost `part` of the settings. A Project that left the list has no settings to open. */
export const saveAgain = (part: 'Masking' | 'Own words', listed: boolean): string =>
  listed ? `Check ${part} in Project settings and press Save` : `The Project is not in the list any more: send the message as is, or add the Project again and save ${part} in its settings`

/** Why the own word list of a Project is not known, until it is saved again. */
export class OwnWordsLost extends Error {
  /** The message without what to do (saveAgain). */
  readonly reason: string

  /** `setAside`: the name the damaged store file is kept under; null: the entry alone is broken. */
  constructor(setAside: string | null) {
    const reason = setAside === null ? 'the own words in masking/store.json could not be read' : `masking/store.json, which keeps the own words, was damaged and is kept as ${setAside}`
    super(`${reason}. ${saveAgain('Own words', true)}`)
    this.name = 'OwnWordsLost'
    this.reason = reason
  }
}

/**
 * `error`, a refusal of the system to open masking/store.json, with why that stops a text and what the person can do. The
 * placeholders of a Session lie there beside the own words, so settings that hide no own words need the file as well.
 */
export const storeRefused = (error: unknown): Error =>
  new Error(
    `${error instanceof Error ? error.message : String(error)}. Masking keeps its placeholders there too, so it needs the file on Detect only and with Own words off. See that worfy can read and write it and send again, or send the message as is`,
    { cause: error },
  )

/** Why a Session is not resumed: its placeholders lie in masking/store.json, which cannot be read. */
export const notResumed = (error: unknown): Error =>
  new Error(
    `The Session was not resumed: worfy could not read its Masking table. ${error instanceof Error ? error.message : String(error)}. See that worfy can read and write the file and try again`,
    { cause: error },
  )

/** How the refusal starts, before the reason. */
export const NOT_MASKED = 'Not sent: worfy could not read the Masking settings of the Project'

/** What a Linked machine is told of that refusal: the reason names a file of the other Machine, and so does the way out. */
export const NOT_MASKED_THERE = `${NOT_MASKED}. In worfy on the Machine of the Project it can be sent as is, or Masking saved again`

/** Whether `error`, the reason a message was not sent, is that refusal. */
export const isNotMasked = (error: string): boolean => error.includes(NOT_MASKED)
