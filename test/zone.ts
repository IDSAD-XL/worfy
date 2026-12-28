// The time zone of the process for a part of a test: a window and a Machine in different zones, in any zone of the
// machine the tests run on. TZ, not a stub of Date: `new Date` and Intl follow it alike, on Windows too.

/** `run` with the process in the IANA zone `zone`; the zone of before comes back after it. */
export function inZone<T>(zone: string, run: () => T): T {
  const before = process.env.TZ
  const back = (): void => {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
  process.env.TZ = zone
  let result: T
  try {
    result = run()
  } catch (error) {
    back()
    throw error
  }
  if (result instanceof Promise) return result.finally(back) as T
  back()
  return result
}
