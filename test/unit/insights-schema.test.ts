// The schema of a Report and of what the server answers (src/shared/insights/schema.ts, worfy-insights ticket 02): an
// unknown field is refused at every level, and so is one past its limit.
import { describe, expect, it } from 'vitest'
import { answerSchema, diagnosisSchema, FEATURE_IDS, outboxReportSchema, registerAnswerSchema, REPORT_BYTES_MAX, reportSchema, type Answer, type Diagnosis, type ErrorGroup, type Report } from '../../src/shared/insights/schema'

const ID = '3b241101-e2bb-4255-8caf-4136c566a962'
const GROUP: ErrorGroup = { fingerprint: '0123456789abcdef', rules: 1, kind: 'log', label: 'update', template: 'failed', functions: ['A.b'], count: 1, firstBuild: 3522, lastBuild: null, examples: ['failed'], context: ['x'] }
const REPORT: Report = {
  v: 1,
  id: ID,
  install: ID,
  day: '2026-12-28',
  app: { build: 3522, version: '0.4.0+2f35685', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] },
  errors: [GROUP],
  unlabelled: 0,
  usage: { session: 3 },
  code: { added: { code: 1, tests: 2, docs: 3 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 1, tickets: 0 },
}
const DIAGNOSIS: Diagnosis = { v: 1, id: ID, install: ID, fingerprint: GROUP.fingerprint, build: 3522, model: 'claude-haiku', outcome: 'cause', cause: 'x', source: [{ file: 'src/a.ts', line: 1, quote: 'x' }], log: ['x'], tokens: 1, ms: 1, weak: true }
const ANSWER: Answer = { groups: [{ fingerprint: GROUP.fingerprint, state: 'fixed', fixedIn: 3530, tellUsers: 'x', diagnose: false }], diagnosis: 'off', stop: false }

type Path = readonly (string | number)[]
/** `value` with `field` set at `path`. */
function withField(value: unknown, path: Path, field: string, set: unknown): unknown {
  const copy = structuredClone(value)
  let at = copy as Record<string | number, unknown>
  for (const step of path) at = at[step] as Record<string | number, unknown>
  at[field] = set
  return copy
}

describe('an unknown field is a refusal', () => {
  it.each<[string, { safeParse: (value: unknown) => { success: boolean } }, unknown, Path[]]>([
    ['Report', reportSchema, REPORT, [[], ['app'], ['errors', 0], ['usage'], ['code'], ['code', 'added'], ['code', 'deleted']]],
    ['Diagnosis', diagnosisSchema, DIAGNOSIS, [[], ['source', 0]]],
    ['answer', answerSchema, ANSWER, [[], ['groups', 0]]],
    ['registration', registerAnswerSchema, { id: ID, token: 'x'.repeat(43) }, [[]]],
  ])('at every level of the %s', (_name, schema, value, places) => {
    expect(schema.safeParse(value).success).toBe(true)
    for (const path of places) expect(schema.safeParse(withField(value, path, 'extra', 1)).success, path.join('.')).toBe(false)
  })

  it('and a Report in the outbox has no id of an installation', () => {
    const waiting = Object.fromEntries(Object.entries(REPORT).filter(([field]) => field !== 'install'))
    expect(outboxReportSchema.safeParse(waiting).success).toBe(true)
    expect(outboxReportSchema.safeParse(REPORT).success).toBe(false)
    expect(outboxReportSchema.safeParse({ ...waiting, extra: 1 }).success).toBe(false)
    expect(reportSchema.safeParse(waiting).success).toBe(false)
  })
})

describe('the limits', () => {
  const of = (group: Partial<ErrorGroup>): unknown => ({ ...REPORT, errors: [{ ...GROUP, ...group }] })
  it.each<[string, unknown, unknown]>([
    ['errors', { ...REPORT, errors: Array(50).fill(GROUP) }, { ...REPORT, errors: Array(51).fill(GROUP) }],
    ['examples', of({ examples: ['', '', ''] }), of({ examples: ['', '', '', ''] })],
    ['the length of an example', of({ examples: ['x'.repeat(300)] }), of({ examples: ['x'.repeat(301)] })],
    ['the length of a template', of({ template: 'x'.repeat(300) }), of({ template: 'x'.repeat(301) })],
    ['functions', of({ functions: Array(5).fill('a') }), of({ functions: Array(6).fill('a') })],
    ['lines of the log', of({ context: Array(40).fill('x') }), of({ context: Array(41).fill('x') })],
    ['the length of a line of the log', of({ context: ['x'.repeat(300)] }), of({ context: ['x'.repeat(301)] })],
    ['a fingerprint', of({ fingerprint: 'f'.repeat(16) }), of({ fingerprint: 'F'.repeat(16) })],
    ['a count', of({ count: 1 }), of({ count: 0 })],
    ['a day', REPORT, { ...REPORT, day: '2026-02-30' }],
    ['a version', REPORT, { ...REPORT, app: { ...REPORT.app, version: '0.4.0 of Ann' } }],
    ['a Feature', { ...REPORT, usage: { 'terminal-ai': 1 } }, { ...REPORT, usage: { velvet: 1 } }],
  ])('%s', (_what, fits, not) => {
    expect(reportSchema.safeParse(fits).success).toBe(true)
    expect(reportSchema.safeParse(not).success).toBe(false)
  })

  it('a cause of 600 characters, three places, three lines', () => {
    const fits = (change: Partial<Diagnosis>): boolean => diagnosisSchema.safeParse({ ...DIAGNOSIS, ...change }).success
    expect(fits({ cause: 'x'.repeat(600) })).toBe(true)
    expect(fits({ cause: 'x'.repeat(601) })).toBe(false)
    expect(fits({ source: Array(4).fill(DIAGNOSIS.source[0]) })).toBe(false)
    expect(fits({ log: ['', '', '', ''] })).toBe(false)
  })

  it('15 Features and 64 KB', () => {
    expect(new Set(FEATURE_IDS).size).toBe(15)
    expect(REPORT_BYTES_MAX).toBe(64 * 1024)
  })
})
