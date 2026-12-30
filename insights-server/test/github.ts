// A stand-in for the issues of one GitHub repository, a server on 127.0.0.1. It takes the token and the headers GitHub asks for, keeps
// issues and comments, and answers as a test says. `connect` sends what the Worker asks of api.github.com to it and nothing else.
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface LocalIssue {
  number: number
  title: string
  body: string | null
  labels: string[]
  state: 'open' | 'closed'
  updated_at: string
  comments: string[]
  /** When each comment was written. */
  commented: string[]
}
interface Asked {
  method: string
  path: string
  headers: IncomingHttpHeaders
  body: string
}

export class LocalGitHub {
  static readonly repo = 'someone/private-errors'
  /** The token it takes. */
  token = 'github_pat_right'
  issues: LocalIssue[] = []
  asked: Asked[] = []
  /** What it does in place of its answer: `lost` does what was asked and then hangs up. */
  instead: (asked: Asked) => { status: number; headers?: Record<string, string>; body?: string } | 'lost' | undefined = () => undefined
  private readonly server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => this.answer({ method: request.method!, path: request.url!, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') }, response))
  })

  /** Returns a `fetch` for the Worker. */
  async connect(): Promise<typeof fetch> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    const { port } = this.server.address() as AddressInfo
    const real = globalThis.fetch
    return (input, init) => {
      const { origin, href } = new URL(input as string)
      if (origin !== 'https://api.github.com') throw new Error(`the Worker asked ${origin}`)
      return real(href.replace(origin, `http://127.0.0.1:${port}`), init)
    }
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  /** The issue as a person sees it. */
  issue(number: number): LocalIssue {
    const found = this.issues.find((issue) => issue.number === number)
    if (!found) throw new Error(`there is no issue ${number}`)
    return found
  }

  /** A person changes an issue on the web: the text comes back with the line ends of a form. */
  edit(number: number, change: (body: string) => string): void {
    const issue = this.issue(number)
    issue.body = change(issue.body ?? '').replace(/\r?\n/g, '\r\n')
    this.touch(issue)
  }

  /** A person puts these labels on an issue, and takes every other one of the cause away. */
  label(number: number, ...labels: string[]): void {
    const issue = this.issue(number)
    issue.labels = ['bug', 'from-worfy', ...labels]
    this.touch(issue)
  }

  /** What was asked with a method, `POST /issues` and the like, without the repository and the query. */
  calls(method: string): string[] {
    return this.asked.filter((asked) => asked.method === method).map(({ path }) => path.replace(`/repos/${LocalGitHub.repo}`, '').replace(/\?.*/, ''))
  }

  private touch(issue: LocalIssue): void {
    issue.updated_at = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  }

  private answer(asked: Asked, response: ServerResponse): void {
    this.asked.push(asked)
    const instead = this.instead(asked)
    if (instead !== undefined && instead !== 'lost') {
      response.writeHead(instead.status, instead.headers).end(instead.body ?? '{"message":"no"}')
      return
    }
    const [status, value] = this.result(asked)
    const shown = (issue: unknown): unknown => (issue instanceof Object && 'labels' in issue ? { ...issue, labels: (issue.labels as string[]).map((name) => ({ name })) } : issue)
    if (instead === 'lost') response.destroy()
    else response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(value) ? value.map(shown) : shown(value)))
  }

  private result({ method, path, headers, body }: Asked): [number, unknown] {
    if (!headers['user-agent'] || headers['x-github-api-version'] === undefined) return [403, { message: 'headers' }]
    if (headers.authorization !== `Bearer ${this.token}`) return [401, { message: 'Bad credentials' }]
    const url = new URL(path, 'http://127.0.0.1')
    const [, rest] = url.pathname.split(`/repos/${LocalGitHub.repo}/issues`)
    if (rest === undefined) return [404, { message: 'Not Found' }]
    const query = url.searchParams
    const page = Number(query.get('per_page') ?? 30)
    const since = query.get('since') ?? ''
    const given = (body === '' ? {} : JSON.parse(body)) as Partial<LocalIssue>
    if (rest === '' && method === 'POST') {
      const made: LocalIssue = { number: this.issues.length + 1, title: given.title!, body: given.body!, labels: given.labels!, state: 'open', updated_at: '', comments: [], commented: [] }
      this.touch(made)
      this.issues.push(made)
      return [201, made]
    }
    if (rest === '') {
      const found = this.issues.filter(({ labels, updated_at, state }) => labels.includes(query.get('labels')!) && updated_at >= since && (query.get('state') === 'all' || state === 'open'))
      const byChange = query.get('sort') === 'updated'
      found.sort((a, b) => (byChange ? a.updated_at.localeCompare(b.updated_at) || a.number - b.number : b.number - a.number))
      return [200, found.slice(0, page)]
    }
    const issue = this.issues.find(({ number }) => number === Number(rest.split('/')[1]))
    if (!issue) return [404, { message: 'Not Found' }]
    if (rest.endsWith('/comments')) {
      if (method === 'GET') return [200, issue.comments.map((text) => ({ body: text })).filter((_, index) => issue.commented[index]! >= since)]
      issue.comments.push(given.body!)
      this.touch(issue)
      issue.commented.push(issue.updated_at)
      return [201, { body: given.body }]
    }
    if (method === 'PATCH') {
      Object.assign(issue, given)
      this.touch(issue)
    }
    return [200, issue]
  }
}
