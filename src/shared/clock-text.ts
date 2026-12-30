const pad = (value: number): string => String(value).padStart(2, '0')

/** `at` in the time zone of this process: `14:20` on the day of `now`, `2026-11-09 14:20` on another day. */
export function clockText(at: number, now: number): string {
  const date = new Date(at)
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.toDateString() === new Date(now).toDateString()) return time
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`
}

/** A time a text names, which another Machine may have written: the moment (ms), and the words for it in the text. */
export interface NamedTime {
  at: number
  words: string
}

/** The time `at` for a text written at `now`: it holds the `words`. */
export const namedTime = (at: number, now: number): NamedTime => ({ at, words: clockText(at, now) })

/** `text`, written at `now`, with the last words of its `time` by the clock of this process; one that lost them stays as it is. */
export function byClockHere(text: string, time: NamedTime, now: number): string {
  const from = text.lastIndexOf(time.words)
  return from <= 0 ? text : text.slice(0, from) + clockText(time.at, now) + text.slice(from + time.words.length)
}
