// Text of another side (an agent, a Vendor, a file system) shown so that nothing in it hides (worfy-polish ticket 284):
// a character that is drawn as nothing, or that reorders or breaks the text after it, is spelled out as \uXXXX.

/** Control, format (bidi among them) and line-separator characters. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
/** The same but a tab and a line break (`\n`, `\r\n`), which a text of several lines shows as what they are. */
const HIDDEN_IN_LINES = /(?![\t\n]|\r\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

const spelled = (character: string): string => `\\u${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`

/** `text` on one line, with every hidden character spelled out: a name, a path, a host. */
export const visible = (text: string): string => text.replace(HIDDEN, spelled)

/** `text` of several lines (a command, indented JSON), with every hidden character but its tabs and line breaks spelled out. */
export const visibleLines = (text: string): string => text.replace(HIDDEN_IN_LINES, spelled)
