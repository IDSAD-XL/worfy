// The one request of the weekly analytics (worfy-insights ticket 12): `GET /v1/week` of the developer's server, with their key.
// Nothing goes with it but the name of the week. No error is thrown or logged here: its message may quote a header.
import { weekSchema, type Week } from '../../../shared/insights/week'
import type { WeekProblem } from '../../../shared/ipc/insights-week'
import { endpoint } from '../address'

export const WEEK_TIMEOUT_MS = 15_000

export interface Asking {
  address: URL
  key: string
  /** The build version, for `User-Agent`: Cloudflare refuses a request that names nobody. */
  version: string
  fetch?: typeof fetch | undefined
  timeoutMs?: number | undefined
}

/** The numbers of `week`, or of the last one that has ended; else why there are none. */
export async function askWeek({ address, key, version, fetch: doFetch = fetch, timeoutMs = WEEK_TIMEOUT_MS }: Asking, week: string | null): Promise<Week | WeekProblem> {
  let status: number
  let text: string
  try {
    const response = await doFetch(endpoint(address, `/v1/week${week === null ? '' : `?week=${encodeURIComponent(week)}`}`), {
      redirect: 'error',
      headers: { 'user-agent': `worfy/${version}`, authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
    status = response.status
    text = await response.text()
  } catch {
    return { kind: 'offline' }
  }
  if (status === 401) return { kind: 'refused' }
  if (status === 404 || status === 400) return { kind: 'no-week' }
  if (status !== 200) return { kind: 'answer', status }
  try {
    return weekSchema.parse(JSON.parse(text))
  } catch {
    return { kind: 'answer', status: null }
  }
}
