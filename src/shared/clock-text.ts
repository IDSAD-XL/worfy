const pad = (value: number): string => String(value).padStart(2, '0')

/** `at` in the time zone of this process: `14:20` on the day of `now`, `2026-11-09 14:20` on another day. */
export function clockText(at: number, now: number): string {
  const date = new Date(at)
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.toDateString() === new Date(now).toDateString()) return time
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`
}
