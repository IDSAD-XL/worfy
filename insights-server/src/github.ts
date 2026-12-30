// The requests to GitHub (worfy-insights ticket 07): the issues of one private repository. The token and the name of the
// repository are secrets of the Worker, so neither is in an error, in the log or in the database.
import { z } from 'zod'

const API = 'https://api.github.com'
const TIMEOUT_MS = 30_000
export const LABELS = ['bug', 'from-worfy']
/** The label the issues are found by. */
const OURS = 'from-worfy'

/**
 * Why there is no result:
 * - `token`: GitHub does not take the token or does not know the repository. Every request would end so.
 * - `rights`: the token may not do this, a token for reading only, say. Every request that writes would end so.
 * - `limit`: too many requests. The same.
 * - `other`: this request was refused.
 * - `lost`: no answer, or one of a broken server. What was asked may have happened.
 */
export class GitHubError extends Error {
  constructor(
    readonly reason: 'token' | 'rights' | 'limit' | 'other' | 'lost',
    readonly status?: number,
  ) {
    super(`GitHub: ${reason}${status === undefined ? '' : ` ${status}`}`)
  }
}

const issueSchema = z.object({
  number: z.int().positive(),
  title: z.string(),
  body: z.string().nullable(),
  updated_at: z.iso.datetime(),
  /** GitHub may give a label as its name alone. */
  labels: z.array(z.union([z.string(), z.object({ name: z.string().nullish() }).transform(({ name }) => name ?? '')])).default([]),
})
export type Issue = z.infer<typeof issueSchema>
const commentSchema = z.object({ body: z.string().nullable() })

async function reasonOf(response: Response): Promise<GitHubError['reason']> {
  const { status, headers } = response
  if (status >= 500) return 'lost'
  if (status === 429) return 'limit'
  if (status === 403) {
    const said = await response.text().catch(() => '')
    if (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(said)) return 'limit'
    if (/not accessible by personal access token/i.test(said)) return 'rights'
  }
  // 410: the issues of the repository are switched off, or this one was deleted.
  return [401, 403, 404, 410].includes(status) ? 'token' : 'other'
}

export class GitHub {
  private readonly address: string
  private readonly token: string
  /** Whether it was asked and has answered. */
  answered = false

  constructor(token = '', repo = '') {
    this.token = token.trim()
    this.address = `${API}/repos/${repo.trim()}/issues`
    // Not set yet, or pasted wrong. A header with a wrong character would throw an error that quotes the token.
    if (!/^[!-~]+$/.test(this.token) || !/^[\w.-]+\/[\w.-]+$/.test(repo.trim())) throw new GitHubError('token')
  }

  private async call<T>(schema: { safeParse(value: unknown): { success: boolean; data?: T } }, method: string, path: string, body?: unknown): Promise<T> {
    let response: Response
    try {
      response = await fetch(this.address + path, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${this.token}`,
          'user-agent': 'worfy-insights',
          'x-github-api-version': '2026-03-10',
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new GitHubError('lost')
    }
    const { status } = response
    if (!response.ok) throw new GitHubError(await reasonOf(response), status)
    const parsed = schema.safeParse(await response.json().catch(() => undefined))
    if (!parsed.success || parsed.data === undefined) throw new GitHubError('lost', status)
    this.answered = true
    return parsed.data
  }

  private list(query: string): Promise<Issue[]> {
    return this.call(z.array(issueSchema), 'GET', `?labels=${OURS}&state=all&${query}`)
  }

  async create(issue: { title: string; body: string }): Promise<number> {
    return (await this.call(issueSchema, 'POST', '', { ...issue, labels: LABELS })).number
  }

  get(number: number): Promise<Issue> {
    return this.call(issueSchema, 'GET', `/${number}`)
  }

  async update(number: number, change: { title?: string; body?: string; state?: 'open' }): Promise<void> {
    await this.call(issueSchema, 'PATCH', `/${number}`, change)
  }

  /** The newest 100. */
  newest(): Promise<Issue[]> {
    return this.list('per_page=100')
  }

  /** Those changed at `since` or later, the oldest change first. A pull request is an issue here too: its number is never that of an issue. */
  changed(since: string | undefined, most: number): Promise<Issue[]> {
    return this.list(`sort=updated&direction=asc&per_page=${most}${since === undefined ? '' : `&since=${encodeURIComponent(since)}`}`)
  }

  /** Whether the repository answers at all: tells an issue that is gone from a token that is. */
  async answers(): Promise<void> {
    await this.list('per_page=1')
  }

  /** Writes a comment, once: not again when one since `since` has the same key, which stands in it unseen, or without a key the same text. */
  async comment(number: number, text: string, since: string, key?: string): Promise<void> {
    const mark = key === undefined ? text : `<!-- worfy:${key} -->`
    const comments = await this.call(z.array(commentSchema), 'GET', `/${number}/comments?per_page=100&since=${encodeURIComponent(since)}`)
    if (comments.some(({ body }) => body?.includes(mark))) return
    await this.call(commentSchema, 'POST', `/${number}/comments`, { body: key === undefined ? text : `${text}\n\n${mark}` })
  }
}
