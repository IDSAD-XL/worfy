// What Terminal AI says when the Limits refuse a Command request or a Fix. main writes it by the clock of the Machine the
// Terminal runs on, for its shell, and gives the moment beside it: a window, which may be on a Linked machine in another
// time zone, writes it again by its own clock (worfy-polish ticket 610).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `14:20` today, `Oct 16, 14:20` on another day; the time of this Machine. */
function clockText(at: number, now: number): string {
  const date = new Date(at)
  const today = new Date(now)
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  return sameDay ? time : `${MONTHS[date.getMonth()] ?? ''} ${date.getDate()}, ${time}`
}

/** The refusal of the Limits, which last until `until` (ms); null: worfy does not know until when. */
export const limitsNote = (until: number | null, now: number): string => (until === null ? 'Limits reached' : `Limits reached until ${clockText(until, now)}`)

/**
 * The words of a refusal as this window shows them; `until`: the Limits refused, until then. A main that does not know the
 * field gives only the words. `over`: when the window takes them away (ms; worfy-polish ticket 615). None when that moment
 * has passed by this clock already, which may be ahead of the other Machine's: the words are the only answer to the press.
 */
export function refusalHere({ message, until }: { message: string; until?: number | undefined }): { words: string; over?: number } {
  if (until === undefined) return { words: message }
  const now = Date.now()
  return { words: limitsNote(until, now), ...(until > now ? { over: until } : {}) }
}
