// The Claude home of the Limits ledger's reader tests (Epic worfy-limits-ledger, ticket 05), shared by the contract
// tests of the readers of Work track and Flight Recorder and of the pass over the other folders. Synthetic, under
// test/fixtures/limits-ledger/claude-home/:
//
// - Session S1 of the Project `/work/acme/shop`: a response written as two lines with one id (the cache write split
//   5m/1h, fast mode), an Agent call, a compaction summary and the response after it, a refusal of the Limits
//   (`<synthetic>`), another `<synthetic>` response that is no refusal, a response with no usage, and a last one; its
//   Subagent u1 answers twice in its own file, from the worktree 05.
// - Session S5 of the same Project, started in its worktree 05 (a folder of its own).
// - Session S2 of another Project (`/work/other/place`) with a Subagent o9, Session S3 of it from February, and
//   Session S4 of `/work/acme/shop-old`, whose folder name starts like the Project's.
//
// Every line of text holds SECRET: a test looks for it in what a reader hands on.
import { cp, readdir, readFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import type { UsageRecord } from '../../src/shared/usage/response.mjs'

export const LEDGER_FIXTURE = join(__dirname, '..', 'fixtures', 'limits-ledger', 'claude-home')
export const LEDGER_ROOT = '/work/acme/shop'
export const S1 = 'aaaa0001-0000-4000-8000-000000000001'
export const S2 = 'bbbb0002-0000-4000-8000-000000000002'
export const S3 = 'cccc0003-0000-4000-8000-000000000003'
export const S4 = 'dddd0004-0000-4000-8000-000000000004'
export const S5 = 'eeee0005-0000-4000-8000-000000000005'

/** A copy of the fixture's home under `base`, each file dated by its last record, as Claude Code leaves it. */
export async function ledgerHome(base: string, name: string): Promise<string> {
  const path = join(base, name)
  await cp(LEDGER_FIXTURE, path, { recursive: true })
  const entries = await readdir(path, { recursive: true, withFileTypes: true })
  for (const entry of entries.filter((each) => each.isFile())) {
    const file = join(entry.parentPath, entry.name)
    const last = (await readFile(file, 'utf8')).trim().split('\n').at(-1) ?? '{}'
    const at = new Date(String((JSON.parse(last) as { timestamp?: string }).timestamp))
    await utimes(file, at, at)
  }
  return path
}

/** A record of the fixture: no tokens and no marks but those given. */
const record = (session: string, subagent: string | null, id: string, at: string, model: string, counts: Partial<UsageRecord> = {}): UsageRecord => ({
  session,
  subagent,
  id,
  ts: Date.parse(at),
  model,
  fast: false,
  input: 0,
  output: 0,
  cacheRead: 0,
  write5m: 0,
  write1h: 0,
  compacted: false,
  limitsRefused: false,
  ...counts,
})

/** The responses of the Project's Session S1 and its Subagent u1, in time order. */
export const S1_RESPONSES: UsageRecord[] = [
  // Two lines of one id: the largest output of the two, the earlier time; the write split 5m/1h; fast mode.
  record(S1, null, 'msg_01', '2026-03-03T09:00:10.000Z', 'claude-opus-5-5', { fast: true, input: 10, output: 40, cacheRead: 100, write5m: 100, write1h: 200 }),
  record(S1, 'u1', 'msg_u1', '2026-03-03T09:05:00.000Z', 'claude-opus-5-5', { input: 20, output: 30, cacheRead: 500, write1h: 1000 }),
  // The first response after the compaction summary; a write with no split is a 5-minute one.
  record(S1, null, 'msg_02', '2026-03-03T09:30:05.000Z', 'claude-sonnet-5-5', { input: 5, output: 7, write5m: 2000, compacted: true }),
  // The refusal of the Limits: no tokens, its text gone.
  record(S1, null, 'syn-0001', '2026-03-03T09:39:01.000Z', '<synthetic>', { limitsRefused: true }),
  record(S1, 'u1', 'msg_u2', '2026-03-03T09:49:00.000Z', 'claude-opus-5-5', { input: 1, output: 2, cacheRead: 1500 }),
  record(S1, null, 'msg_04', '2026-03-03T09:50:05.000Z', 'claude-opus-5-5', { input: 3, output: 2, cacheRead: 2400 }),
]

/** The response of the Project's Session S5, in its worktree's folder. */
export const S5_RESPONSES: UsageRecord[] = [record(S5, null, 'msg_w1', '2026-03-04T15:00:05.000Z', 'claude-opus-5-5', { input: 7, output: 8 })]

/** The responses of the other Projects since March: S2 and its Subagent o9, and S4; no refusal, no marks. */
export const OTHER_RESPONSES: UsageRecord[] = [
  record(S2, null, 'msg_o1', '2026-03-04T08:00:05.000Z', 'claude-haiku-5-5', { input: 50, output: 90, cacheRead: 70, write5m: 80 }),
  record(S2, 'o9', 'msg_o9', '2026-03-04T08:10:00.000Z', 'claude-opus-5-5', { input: 4, output: 6, cacheRead: 8, write5m: 10 }),
  record(S4, null, 'msg_x1', '2026-03-05T07:00:05.000Z', 'claude-sonnet-5-5', { input: 9, output: 9, cacheRead: 9, write5m: 9 }),
]
