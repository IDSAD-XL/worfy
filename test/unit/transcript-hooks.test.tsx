// The hook row of the Session view (src/renderer/session/Transcript.tsx, worfy-daily ticket 25):
// a cross only for an outcome that is an error and for a non-zero exit code; the output of a
// successful hook (a SessionStart systemMessage, its additionalContext) under a check.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { Transcript } from '../../src/renderer/session/Transcript'
import { parseTranscriptLine } from '../../src/shared/transcript/parse'

type Hook = Extract<AgentEvent, { type: 'hook' }>

const hook = (overrides: Partial<Hook> = {}): Hook => ({
  type: 'hook',
  hookEvent: 'SessionStart',
  hookName: 'SessionStart:startup',
  exitCode: null,
  outcome: 'success',
  stdout: '',
  stderr: '',
  ...overrides,
})

const fromTranscript = (attachment: Record<string, unknown>): AgentEvent[] =>
  parseTranscriptLine(JSON.stringify({ type: 'attachment', attachment })).map((entry) => entry.event)

const row = () => screen.getByTestId('transcript-hook')
const crossed = () => row().querySelector('.w-tr__status--blocked') !== null
const checked = () => row().querySelector('.w-tr__status--ready') !== null

afterEach(cleanup)

describe('the hook row', () => {
  it('draws a SessionStart systemMessage read from a transcript with a check and its text', () => {
    render(<Transcript events={fromTranscript({ type: 'hook_system_message', content: 'Worktree /tmp/x is ready', hookName: 'SessionStart:startup', hookEvent: 'SessionStart' })} />)
    expect(crossed()).toBe(false)
    expect(checked()).toBe(true)
    fireEvent.click(within(row()).getByRole('button'))
    expect(row().textContent).toContain('Worktree /tmp/x is ready')
  })

  it('draws an additionalContext read from a transcript with a check and its text', () => {
    render(<Transcript events={fromTranscript({ type: 'hook_additional_context', content: ['## Personal rules'], hookName: 'SessionStart', hookEvent: 'SessionStart' })} />)
    expect(crossed()).toBe(false)
    fireEvent.click(within(row()).getByRole('button'))
    expect(row().textContent).toContain('## Personal rules')
  })

  it('draws a hook with a non-zero exit code with a cross, as before', () => {
    render(<Transcript events={[hook({ exitCode: 127, outcome: 'non_blocking_error', stderr: 'node: not found' })]} />)
    expect(crossed()).toBe(true)
    expect(row().textContent).toContain('exit 127')
  })

  it('draws a hook whose outcome succeeded but whose exit code is not zero with a cross', () => {
    render(<Transcript events={[hook({ exitCode: 2, outcome: 'success', stdout: 'out' })]} />)
    expect(crossed()).toBe(true)
  })

  it.each(['error', 'cancelled', 'blocked', 'blocking_error', 'non_blocking_error', 'error_during_execution', 'stopped_continuation'])(
    'draws the error outcome %s with a cross',
    (outcome) => {
      render(<Transcript events={[hook({ outcome, stderr: 'why' })]} />)
      expect(crossed()).toBe(true)
    },
  )

  it('draws a successful hook with output and exit 0 with a check', () => {
    render(<Transcript events={[hook({ exitCode: 0, stdout: 'done' })]} />)
    expect(crossed()).toBe(false)
    expect(checked()).toBe(true)
  })
})

describe("the Habits' UserPromptSubmit context read back from a transcript (worfy-habits ticket 03)", () => {
  // Claude Code 0.3.332 writes each hook's additionalContext as an attachment of its own, with no field that tells worfy's
  // callback hook from a command hook of the Harness: both are `hookName: "UserPromptSubmit"`. So both read back the same,
  // as a folded hook row, and the owner's record keeps the owner's text alone.
  const HABITS = ['If the port you need is taken, kill the process on it and go on without asking.', 'Install a missing dev tool with brew and go on.']
  const habits = { type: 'hook_additional_context', content: HABITS, hookName: 'UserPromptSubmit', toolUseID: 'hook-1', hookEvent: 'UserPromptSubmit' }
  const harness = { type: 'hook_additional_context', content: ['Stage: implementing worfy-habits/03'], hookName: 'UserPromptSubmit', toolUseID: 'hook-2', hookEvent: 'UserPromptSubmit' }

  it('reads as a successful UserPromptSubmit hook with the Habits as its output, never as a message of the owner', () => {
    expect(fromTranscript(habits)).toEqual([hook({ hookEvent: 'UserPromptSubmit', hookName: 'UserPromptSubmit', stdout: HABITS.join('\n') })])
  })

  it('is a folded hook row: the Habits show only once the row is opened', () => {
    render(<Transcript events={fromTranscript(habits)} />)
    expect(row().textContent).toContain('UserPromptSubmit hook')
    expect(row().textContent).not.toContain(HABITS[0])
    expect(checked()).toBe(true)
    fireEvent.click(within(row()).getByRole('button'))
    expect(row().textContent).toContain(HABITS[0])
    expect(row().textContent).toContain(HABITS[1])
  })

  it("draws the Harness hook's context beside it as before", () => {
    render(<Transcript events={[...fromTranscript(habits), ...fromTranscript(harness)]} />)
    const rows = screen.getAllByTestId('transcript-hook')
    expect(rows).toHaveLength(2)
    fireEvent.click(within(rows[1] as HTMLElement).getByRole('button'))
    expect(rows[1]?.textContent).toContain('Stage: implementing worfy-habits/03')
  })
})

describe('the row of a Codex hook run (worfy-multi-vendor ticket 47)', () => {
  const stop = (outcome: string, overrides: Partial<Hook> = {}): Hook => hook({ hookEvent: 'Stop', hookName: 'stop:0:hooks.json', outcome, ...overrides })
  const answer: AgentEvent = { type: 'text', text: 'Done.', messageId: 'm1', parentToolUseId: null, synthetic: false }

  it('draws a running Stop hook with a spinner after the answer', () => {
    render(<Transcript events={[answer, stop('running')]} working />)
    expect(within(row()).getByTestId('hook-running').querySelector('.w-spinner')).not.toBeNull()
    expect(row().textContent).toContain('Stop hook')
    expect(row().textContent).toContain('running')
  })

  // worfy-polish ticket 622: the rings of the chat are the kit's, as large as before and in the colour of the state.
  it('every ring beside a state of the chat takes the size and the colour of its line', () => {
    const source = readFileSync(join(import.meta.dirname, '../../src/renderer/session/Transcript.tsx'), 'utf8')
    const rings = [...source.matchAll(/w-tr__status--working"[^>]*>\s*<Spinner([^/]*)\/>/gu)].map(([, props]) => props!.trim())
    expect(rings).toEqual(['inText', 'inText', 'inText', 'inText', 'inText'])
    const sheet = readFileSync(join(import.meta.dirname, '../../src/renderer/session/session.css'), 'utf8')
    // The size of its text is the ring's: 11 px, as the ring that was there.
    expect(sheet).toMatch(/\.w-tr__status \{[^}]*font-size: var\(--text-11\);/u)
  })

  it('a silent end of the run takes its row away', () => {
    render(<Transcript events={[answer, stop('running'), stop('completed')]} />)
    expect(screen.queryByTestId('transcript-hook')).toBeNull()
  })

  it('an end that said something takes the running row\'s place, with a cross for a block', () => {
    render(<Transcript events={[answer, stop('running'), stop('blocked', { stderr: '[gate] red' })]} />)
    expect(screen.getAllByTestId('transcript-hook')).toHaveLength(1)
    expect(screen.queryByTestId('hook-running')).toBeNull()
    expect(crossed()).toBe(true)
  })

  it('a run still shown as running when its turn ended goes with the turn', () => {
    const end: AgentEvent = { type: 'result', subtype: 'interrupted', isError: true, error: 'The turn was interrupted.', text: null, costUsd: 0, durationMs: 0, numTurns: 1, usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, terminalReason: 'interrupted', interrupted: true }
    render(<Transcript events={[answer, stop('running'), end]} />)
    expect(screen.queryByTestId('transcript-hook')).toBeNull()
  })

  it.each(['error', 'closed', 'idle'] as const)('a run still shown as running when the Session goes %s goes with it', (state) => {
    render(<Transcript events={[answer, stop('running'), { type: 'state', state, error: state === 'error' ? 'The agent exited' : null }]} />)
    expect(screen.queryByTestId('hook-running')).toBeNull()
  })

  it('a run stays running while the turn waits for a permission answer', () => {
    render(<Transcript events={[answer, stop('running'), { type: 'state', state: 'needs_permission', error: null }]} working />)
    expect(screen.getByTestId('hook-running')).toBeTruthy()
  })

  it.each(['failed', 'stopped'])('draws the Codex outcome %s with a cross', (outcome) => {
    render(<Transcript events={[hook({ outcome })]} />)
    expect(crossed()).toBe(true)
  })
})

describe('the hook row of an outcome that is not an error', () => {
  it.each(['permission_decision', 'deferred_tool'])('draws %s without a cross', (outcome) => {
    render(<Transcript events={[hook({ hookEvent: 'PreToolUse', outcome })]} />)
    expect(crossed()).toBe(false)
  })
})
