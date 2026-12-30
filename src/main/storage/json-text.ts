// The JSON files a person may edit: Claude Code's settings.json, a Profile, worfy's own settings.

/** `text` without the byte order mark at its start: Notepad and Windows PowerShell 5 save UTF-8 with one, and JSON.parse refuses it. */
export const withoutBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

/** The value of the JSON `text` of a file, saved with a byte order mark or without; throws as JSON.parse does. */
export const parseJsonText = (text: string): unknown => JSON.parse(withoutBom(text))
