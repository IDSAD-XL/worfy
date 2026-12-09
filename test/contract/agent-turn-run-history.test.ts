// The way from Run history into the Sequence view (worfy-agent-turn ticket 08), on the night Run of
// test/fixtures/flight-recorder/night-run/: the moment of an Orchestrator turn or an agent of the Run's timeline
// (night-run-view.json) falls in a turn of the model main reads from the same transcript (readAgentTurn), and in the
// section of that turn the Sequence view lights (sectionAt, src/shared/agent-turn/model.ts). The Flight Recorder starts an Orchestrator turn at each
// prompt, a Subagent's report too; the model starts a turn only at a message of the person, a report starts a section
// of it. The fixture is only read.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAgentTurn } from '../../src/main/usage/transcript-index/turns'
import { runViewSchema } from '../../src/shared/ipc/runs'
import { sectionAt } from '../../src/shared/agent-turn/model'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'flight-recorder')
const SESSION = 'f6ab7045-416c-471a-a78d-433567aefa5a'
const TRANSCRIPT = join(FIXTURES, 'night-run', 'claude', 'projects', '-Users-someone-Stuff-CanvasForAI', `${SESSION}.jsonl`)
const NIGHT = runViewSchema.parse(JSON.parse(readFileSync(join(FIXTURES, 'night-run-view.json'), 'utf8')))
const startOf = (id: string): number => {
  const span = NIGHT.timeline.spans.find((each) => each.id === id)
  if (span === undefined) throw new Error(`no span ${id}`)
  return span.start
}
/** The first message of the person in the night Run: the first /epic-wave. */
const FIRST_MESSAGE = Date.parse('2026-10-17T22:29:33.907Z')

describe('a moment of Run history in the turn main reads', () => {
  it('the third Orchestrator turn — a Subagent’s report — is the report’s section of the first message’s turn', async () => {
    const at = startOf(`turn:${SESSION}:3`)
    const answer = await readAgentTurn(TRANSCRIPT, { at: FIRST_MESSAGE })
    expect(answer.found).toBe(true)
    const turn = answer.turn!
    expect(turn.start).toBe(FIRST_MESSAGE)
    expect(answer.next === null || answer.next > at).toBe(true)
    const section = turn.sections[sectionAt(turn, at)]!
    expect(section.start).toBe(at)
    expect(section.origin.kind).toBe('report')
  })

  it('an agent falls in the section it was started in, after the report before it', async () => {
    const at = startOf('agent:a60e687cd0ab6803e#2')
    const answer = await readAgentTurn(TRANSCRIPT, { at: FIRST_MESSAGE })
    const turn = answer.turn!
    const index = sectionAt(turn, at)
    const section = turn.sections[index]!
    expect(section.start).toBe(startOf(`turn:${SESSION}:7`))
    expect(section.start! <= at && (turn.sections[index + 1]?.start ?? Infinity) > at).toBe(true)
  })
})
