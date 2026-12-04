// The night Run with returns of Ticket 07 (test/e2e/night-returns.ts; worfy-ticket-path ticket
// 02), as main makes it: the service over the night fixture, gh answered in this process from the variant of its
// answers, on the clock of test/e2e/flight-recorder-detail.spec.ts. Ticket 07's row of Stages, which Run history
// draws from the spans of this view, has its two arcs: the Gate's REJECTED and a new commit. The e2e test that draws
// that row runs only in CI; this test keeps its fixture true. Nothing reaches GitHub and nothing is written.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FlightRecorder, type FlightRecorderOptions } from '../../src/main/flight-recorder/service'
import { stageRowOfTicket } from '../../src/shared/flight-recorder/ticket-path'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { RETURNS_TICKET, withReturns } from '../e2e/night-returns'

const NIGHT = join(__dirname, '..', 'fixtures', 'flight-recorder', 'night-run')
const ANSWERS = join(NIGHT, 'gh')
const NIGHT_RUN = '2026-10-17T22-29-32-707Z-58e783'
const NIGHT_PROJECT = 'CanvasForAI-38cb72ec'

/** gh as the stand-in answers it over the variant: `pr list --head`, `run list --branch`, `run list --commit`. */
const gh: FlightRecorderOptions['gh'] = async (_root, args) => {
  const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const files = readdirSync(ANSWERS)
  const read = (file: string): unknown => withReturns(JSON.parse(readFileSync(join(ANSWERS, file), 'utf8')))
  const command = `${args[0] ?? ''} ${args[1] ?? ''}`
  if (command === 'pr list' && option('--head') !== undefined) {
    const prs = files.filter((file) => /^pr-view-\d+\.json$/.test(file)).map(read) as { number: number; headRefName: string }[]
    return JSON.stringify(prs.filter((pr) => pr.headRefName === option('--head')).sort((a, b) => b.number - a.number))
  }
  if (command === 'run list' && option('--branch') !== undefined) {
    const file = `run-list-${(option('--branch') ?? '').replaceAll('/', '-')}.json`
    return JSON.stringify(files.includes(file) ? read(file) : [])
  }
  if (command === 'run list' && option('--commit') !== undefined) {
    const runs = files.filter((file) => /^run-list-.+\.json$/.test(file)).flatMap((file) => read(file) as { headSha: string }[])
    return JSON.stringify(runs.filter((run) => run.headSha === option('--commit')))
  }
  throw new Error(`gh: unsupported command: ${args.join(' ')}`)
}

describe('the night Run with returns of Ticket 07', () => {
  it('gives Ticket 07 a row of Stages with two arcs: the Gate’s REJECTED and a new commit', async () => {
    const recorder = new FlightRecorder({
      env: { WORFY_DATA_DIR: join(NIGHT, 'data'), WORFY_CLAUDE_HOME: join(NIGHT, 'claude') },
      harnessHome: join(NIGHT, 'harness'),
      projectRoot: (projectId) => {
        if (projectId !== NIGHT_PROJECT) throw new Error(`no Project ${projectId}`)
        return '/Users/someone/Stuff/CanvasForAI'
      },
      // What the app reads from the e2e test's profile stand-in (accountProfile there): only `github.account` answers,
      // so no name, no finish, the default Pipeline. Without the account no Gate comment is a verdict, and no arc is.
      profile: async () => ({ name: null, mode: 'full', finish: null, pipeline: DEFAULT_PIPELINE, account: 'owner', accountReason: null, crossMachineGate: null, reason: null }),
      gh,
      running: () => false,
      git: async () => ({ code: 128, stdout: '' }),
      // The clock of the e2e test (WORFY_NOW there): the gate logs of the night Run are still kept.
      now: () => Date.parse('2026-11-10T12:00:00.000Z'),
    })
    const view = await recorder.view(NIGHT_PROJECT, NIGHT_RUN)
    const spans = view.timeline.spans
    const ticket = spans.find((span) => span.kind === 'ticket' && span.links.ticket === RETURNS_TICKET)!
    const row = stageRowOfTicket(ticket, spans)
    expect(row.arcs.map((arc) => [arc.fromLabel, arc.toLabel, arc.count, arc.reasons.map((reason) => reason.label)])).toEqual([
      ['Agent review', 'Implementing', 1, ['Gate REJECTED']],
      ['Gate & merge', 'Agent review', 1, ['new commit · reason unknown']],
    ])
    // In the Pipeline's order, as the e2e test reads them.
    expect(row.stages.map((stage) => stage.label)).toEqual(['Implementing', 'CI', 'Agent review', 'Gate & merge', 'Closing'])
  })
})
