// The insights server (worfy-insights ticket 04): takes the Reports and the Diagnoses of worfy. It is an open
// address, so everything that comes in is a stranger's until the token and the schema say otherwise. A schedule
// looks for causes (ticket 09, ./diagnose.ts) and makes issues of the errors that come again (ticket 07, ./queue.ts); no request
// waits for that.
//
// Nothing is read out through it but the sums of a week, with the key of the owner (ticket 08, ./digest.ts): a sender gets the
// answer to its own Report and no more. It never logs a request, a token, an address or a text of the database,
// and it answers a refusal with the name of a field, never with a value.
import { answerSchema, diagnosisSchema, registerAnswerSchema, REPORT_BYTES_MAX, reportSchema, type RegisterAnswer } from '../../src/shared/insights/schema'
import { mondayOf, weekSchema } from '../../src/shared/insights/week'
import { findCause } from './diagnose'
import { countWeeks, weekFrom } from './digest'
import { readPromises } from './promises'
import { workOff } from './queue'
import type { SourceIndex } from './sources'
import { addDiagnosis, addInstall, addReport, answerTo, askToRead, clean, countRegistration, countRequest, dayBefore, installByTokenHash, whatWaits, type Database } from './store'

export interface Env {
  DB: Database
  /** Secrets of the Worker (README.md); undefined until the owner has set them. The repository is `<owner>/<name>`. */
  GITHUB_TOKEN?: string
  GITHUB_REPO?: string
  /** The key of Anthropic, a secret as well. */
  ANTHROPIC_API_KEY?: string
  /** What the owner reads the numbers of a week with, a secret too. */
  OWNER_KEY?: string
  /** Which files of worfy an error points at: ./worker.ts puts it here. */
  SOURCES?: SourceIndex
}

/** The schedules of the two queues and of the week in cloudflare.config.ts; every other one is the night's. */
const QUEUE_CRON = '*/10 * * * *'
const WEEK_CRON = '7 6 * * MON'

/** A shorter key counts as none: nothing here slows down a guess. */
const OWNER_KEY_MIN = 32

/** The one body that is not in the shared schema; its fields are those of a Report. */
const registerSchema = reportSchema.pick({ v: true }).extend({ platform: reportSchema.shape.app.shape.platform })

/** The days a Report may be about, before and after today by UTC. The rows are deleted by this day, so a day far ahead would never go. */
const DAYS_BACK = 30
const DAYS_AHEAD = 1

/** A refusal: its status, and for a 400 the field. */
class Refusal extends Error {
  constructor(
    readonly status: 400 | 401 | 413 | 429,
    readonly field?: string,
  ) {
    super(`refused with ${status}`)
  }
}

/** The body, read up to the limit: Content-Length may be missing or wrong. */
async function readBody(request: Request): Promise<Uint8Array> {
  if (Number(request.headers.get('content-length')) > REPORT_BYTES_MAX) throw new Refusal(413)
  const body = new Uint8Array(REPORT_BYTES_MAX)
  let size = 0
  if (!request.body) return body.subarray(0, 0)
  const reader = (request.body as ReadableStream<Uint8Array>).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return body.subarray(0, size)
    if (size + value.length > REPORT_BYTES_MAX) {
      await reader.cancel()
      throw new Refusal(413)
    }
    body.set(value, size)
    size += value.length
  }
}

interface Issue {
  path: PropertyKey[]
}

/** The body by a schema. A 400 names the place of the first issue. For a field that is not in the schema this is the object it stands in: its name is the sender's text. */
function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: Issue[] } } }, body: Uint8Array): T {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    throw new Refusal(400, 'body')
  }
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new Refusal(400, parsed.error.issues[0]?.path.join('.') || 'body')
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const sha256 = async (text: string): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))

/** Of the Workers runtime, not of the Web Crypto standard: the types of Node do not know it. */
type WorkersSubtle = typeof crypto.subtle & { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }

/** Whether two hashes are the same, in a time that says nothing of where they differ. */
const same = (a: string, b: string): boolean => (crypto.subtle as WorkersSubtle).timingSafeEqual(new TextEncoder().encode(a), new TextEncoder().encode(b))

/** The id of the installation the token belongs to. */
async function installOf(request: Request, db: Database): Promise<string> {
  // The form first: a header that cannot be a token costs no read of the database.
  const token = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) throw new Refusal(401)
  const tokenHash = await sha256(token.toLowerCase())
  const install = await installByTokenHash(db, tokenHash)
  if (!install || !same(install.tokenHash, tokenHash)) throw new Refusal(401)
  return install.id
}

/** Lets the owner in. A key that is wrong, missing or not set yet is one and the same 401. */
async function checkOwner(request: Request, ownerKey = ''): Promise<void> {
  const given = /^Bearer ([!-~]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  const key = ownerKey.trim()
  // The hashes have one length, whatever was sent.
  if (!same(await sha256(given), await sha256(key)) || key.length < OWNER_KEY_MIN) throw new Refusal(401)
}

async function register(request: Request, db: Database, today: string): Promise<Response> {
  const { platform } = parse(registerSchema, await readBody(request))
  // After the schema, not before it as below: the limit is of new installations, and a broken request makes none.
  if (!(await countRegistration(db, today))) throw new Refusal(429)
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  const id = crypto.randomUUID()
  await addInstall(db, { id, tokenHash: await sha256(token), platform, day: today })
  return Response.json(registerAnswerSchema.parse({ id, token } satisfies RegisterAnswer))
}

/** The body of a request with a token. The order is the ticket's: size, token, limit, schema, installation. */
async function readSigned<T extends { install: string }>(schema: Parameters<typeof parse<T>>[0], request: Request, db: Database, today: string): Promise<T> {
  const body = await readBody(request)
  const install = await installOf(request, db)
  if (!(await countRequest(db, install, today, body.length))) throw new Refusal(429)
  const data = parse(schema, body)
  if (data.install !== install) throw new Refusal(400, 'install')
  return data
}

async function report(request: Request, db: Database, today: string): Promise<Response> {
  const data = await readSigned(reportSchema, request, db, today)
  if (data.day < dayBefore(today, DAYS_BACK) || data.day > dayBefore(today, -DAYS_AHEAD)) throw new Refusal(400, 'day')
  await addReport(db, data, today)
  return Response.json(answerSchema.parse(await answerTo(db, data, today)))
}

async function diagnosis(request: Request, db: Database, today: string): Promise<Response> {
  await addDiagnosis(db, await readSigned(diagnosisSchema, request, db, today), today)
  return new Response(null, { status: 204 })
}

/** Says also that no issue can be made, no model can be asked, or nothing can be stored: the owner sees it here without the dashboard. D1 refuses every query over the limit of the day. */
async function health(_request: Request, db: Database): Promise<Response> {
  try {
    return new Response(['ok', ...(await whatWaits(db)).map((what) => `${what} wait`)].join(', '))
  } catch {
    return new Response('the database does not answer', { status: 503 })
  }
}

/** The numbers of a week for the owner, with the repository their issues are in: nobody else is told its name. */
async function week(request: Request, db: Database, _today: string, env: Env): Promise<Response> {
  await checkOwner(request, env.OWNER_KEY)
  const asked = new URL(request.url).searchParams.get('week')
  const monday = asked === null ? undefined : mondayOf(asked)
  if (asked !== null && monday === undefined) throw new Refusal(400, 'week')
  const numbers = await weekFrom(db, monday, Date.now())
  if (!numbers) return new Response(null, { status: 404 })
  return Response.json(weekSchema.parse({ ...numbers, repo: env.GITHUB_REPO?.trim() }), { headers: { 'cache-control': 'no-store' } })
}

const ROUTES = new Map<string, (request: Request, db: Database, today: string, env: Env) => Response | Promise<Response>>([
  ['GET /v1/health', health],
  ['GET /v1/week', week],
  ['POST /v1/register', register],
  ['POST /v1/report', report],
  ['POST /v1/diagnosis', diagnosis],
])

const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10)

/** What of an error may be logged: its class and the code of SQLite. The message of D1 may quote a value. */
const nameOf = (error: unknown): string => (error instanceof Error ? [error.name, /SQLITE_[A-Z_]+|D1_[A-Z_]+/.exec(error.message)?.[0]].filter(Boolean).join(' ') : 'not an Error')

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const name = `${request.method} ${new URL(request.url).pathname}`
    const route = ROUTES.get(name)
    if (!route) return new Response(null, { status: 404 })
    try {
      return await route(request, env.DB, dayOf(Date.now()), env)
    } catch (error) {
      if (error instanceof Refusal) return error.field ? Response.json({ field: error.field }, { status: error.status }) : new Response(null, { status: error.status })
      console.error(`[insights] ${name} failed: ${nameOf(error)}`)
      return new Response(null, { status: 500 })
    }
  },

  async scheduled(controller: { scheduledTime: number; cron: string }, env: Env): Promise<void> {
    const night = async (): Promise<void> => {
      await askToRead(env.DB)
      await clean(env.DB, dayOf(controller.scheduledTime))
      await readPromises(env.DB)
    }
    // A run asks a model or does a job of the issues. The model comes first: that is at most 20 of the 144 runs of a day (CALLS_PER_DAY).
    const work = async (): Promise<void> => {
      if (!(await findCause(env, controller.scheduledTime))) await workOff(env, controller.scheduledTime)
    }
    // Thrown on, so that Cloudflare shows the run as failed; the error of D1 itself would go to the log with its text.
    const [name, run] =
      controller.cron === QUEUE_CRON ? ['the queue', work] : controller.cron === WEEK_CRON ? ['the week', () => countWeeks(env.DB, controller.scheduledTime)] : ['the cleaning', night]
    const failure = await run().then(() => undefined, nameOf)
    if (failure !== undefined) throw new Error(`${name} failed: ${failure}`)
  },
}
