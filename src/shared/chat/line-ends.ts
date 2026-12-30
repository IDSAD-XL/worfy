/**
 * `text` with its Windows line ends (`\r\n`) and lone `\r` as `\n`, the way a textarea has it: a place in the field, which
 * the textarea counts, is then the same place in the draft (worfy-polish ticket 524).
 */
export const lineFeeds = (text: string): string => text.replace(/\r\n?/g, '\n')
