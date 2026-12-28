// The progress bar of a Code story (worfy-code-stories ticket 04, src/renderer/stories/StoryProgress.tsx):
// the agent's lines in their order while it runs, Stop, and in the same place why no story came — Stop, a
// failure, or a Project whose Vendor has no oneShot (the reason of its capabilities). main is stood in.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoryInput, StoryOutcome } from '../../src/shared/ipc/stories'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  subscribe: vi.fn(),
  hasPreloadBridge: () => false,
}))
vi.mock('../../src/renderer/ipc', () => ipc)

const { StoryProgress } = await import('../../src/renderer/stories/StoryProgress')
const { useStoryBuild, STARTING_LINE } = await import('../../src/renderer/stories/story-build')

/** The reason main answers for a Codex Project: the Codex capabilities' own (test/contract/story-one-shot.test.ts checks it is). */
const CODEX_REASON = 'One-off requests (the Project profile draft, Terminal AI, a Code story) run on Claude Code only.'

const INPUT: StoryInput = {
  kind: 'pr',
  header: { title: 'Fix x', epic: null, ticket: null, pr: 4321, language: 'en', commit: 'a'.repeat(40) },
  diff: 'diff --git a/x b/x\n',
  prText: 'Fix x',
  ticket: null,
  verdicts: [],
}

/** A button and its progress bar, as tickets 11 and 12 hold them. */
function StoryButton({ projectId }: { projectId: string }) {
  const { run, start, stop, reset } = useStoryBuild(projectId)
  if (run.kind === 'idle') {
    return (
      <button type="button" onClick={() => void start(INPUT)}>
        Story
      </button>
    )
  }
  if (run.kind === 'done') return <p>{run.story.kind === 'pr' && run.story.steps[0]?.kind === 'frame' ? run.story.steps[0].text : ''}</p>
  return <StoryProgress run={run} onStop={stop} onDismiss={reset} />
}

let listeners: ((payload: { storyId: string; text: string }) => void)[]
let answer: (result: { ok: true; value: StoryOutcome } | { ok: false; error: string }) => void

beforeEach(() => {
  listeners = []
  ipc.subscribe.mockReset()
  ipc.subscribe.mockImplementation((channel: string, handler: (payload: { storyId: string; text: string }) => void) => {
    if (channel === 'stories.activity') listeners.push(handler)
    return () => {
      listeners = listeners.filter((listener) => listener !== handler)
    }
  })
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation((channel: string) => {
    if (channel === 'stories.build') return new Promise((resolve) => (answer = resolve))
    return Promise.resolve({ ok: true, value: { stopped: true } })
  })
})

afterEach(cleanup)

/** Presses "Story" and answers the storyId main was asked for. */
function press(): string {
  render(<StoryButton projectId="p1" />)
  fireEvent.click(screen.getByRole('button', { name: 'Story' }))
  const call = ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.build') as [string, { storyId: string; projectId: string; input: StoryInput }]
  expect(call[1]).toMatchObject({ projectId: 'p1', input: INPUT })
  return call[1].storyId
}

const tell = (storyId: string, text: string) =>
  act(() => {
    for (const listener of listeners) listener({ storyId, text })
  })

const lines = () => within(screen.getByTestId('story-progress-lines')).getAllByRole('listitem').map((item) => item.textContent)

describe('while the story is built', () => {
  it('the bar stands where the button was and shows the agent’s lines in their order, the last three', () => {
    const storyId = press()
    expect(screen.queryByRole('button', { name: 'Story' })).toBeNull()
    expect(screen.getByRole('progressbar', { name: 'Building the Code story' })).toBeTruthy()
    expect(lines()).toEqual([STARTING_LINE])
    tell(storyId, 'Claude Code started')
    tell(storyId, 'Grep statusLine')
    expect(lines()).toEqual(['Claude Code started', 'Grep statusLine'])
    tell(storyId, 'Read src/status.ts')
    tell(storyId, 'Read src/status.test.ts')
    expect(lines()).toEqual(['Grep statusLine', 'Read src/status.ts', 'Read src/status.test.ts'])
  })

  it('a line of another build is not shown', () => {
    const storyId = press()
    tell(storyId, 'Grep statusLine')
    tell('another', 'Read secret.ts')
    expect(lines()).toEqual(['Grep statusLine'])
  })

  it('a story that came back takes the bar away', async () => {
    press()
    await act(async () => {
      answer({ ok: true, value: { status: 'story', story: { kind: 'pr', header: INPUT.header, steps: [{ kind: 'frame', frame: 'wrong', text: 'The first step', requirement: '[What happens](x.md#a)', fragments: [] }], checkYourself: [] } } })
      await Promise.resolve()
    })
    expect(screen.queryByTestId('story-progress')).toBeNull()
    expect(screen.getByText('The first step')).toBeTruthy()
  })
})

describe('Stop and failures, in the place of the button', () => {
  it('Stop asks main to end this build, then shows that it stopped and wrote nothing', async () => {
    const storyId = press()
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(ipc.invoke).toHaveBeenCalledWith('stories.stop', { storyId })
    expect(screen.getByText('Stopping…')).toBeTruthy()
    // A second press while it stops asks nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.stop')).toHaveLength(1)
    await act(async () => {
      answer({ ok: true, value: { status: 'stopped' } })
      await Promise.resolve()
    })
    const bar = screen.getByTestId('story-progress')
    expect(bar.dataset.state).toBe('stopped')
    expect(within(bar).getByText('Stopped')).toBeTruthy()
    expect(within(bar).getByTestId('story-progress-reason').textContent).toBe('No story was written.')
    fireEvent.click(within(bar).getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'Story' })).toBeTruthy()
  })

  it('a failure shows its reason', async () => {
    press()
    await act(async () => {
      answer({ ok: true, value: { status: 'failed', reason: 'The answer does not fit the Code story format: steps.1.risks: Too small' } })
      await Promise.resolve()
    })
    const bar = screen.getByRole('alert')
    expect(bar.dataset.state).toBe('failed')
    expect(within(bar).getByText('Failed')).toBeTruthy()
    expect(within(bar).getByTestId('story-progress-reason').textContent).toBe('The answer does not fit the Code story format: steps.1.risks: Too small')
  })

  it('a call main refused shows the handler’s reason without the channel’s name', async () => {
    press()
    await act(async () => {
      answer({ ok: false, error: 'stories.build failed: No Project with id p1' })
      await Promise.resolve()
    })
    expect(screen.getByTestId('story-progress-reason').textContent).toBe('No Project with id p1')
  })
})

describe('a Project on Codex', () => {
  it('shows the reason of the Codex capabilities, not a silent failure', async () => {
    press()
    await act(async () => {
      answer({ ok: true, value: { status: 'unavailable', reason: CODEX_REASON } })
      await Promise.resolve()
    })
    const bar = screen.getByRole('alert')
    expect(bar.dataset.state).toBe('unavailable')
    expect(within(bar).getByText('Not available')).toBeTruthy()
    expect(within(bar).getByTestId('story-progress-reason').textContent).toBe(CODEX_REASON)
  })
})

// A build by `start` (stories.build) nobody waits for any more is stopped in main, so its paid request does not run to
// its end (worfy-code-stories ticket 11; audit of PR #1890). A build by the button (stories.make) runs on instead
// (worfy-polish 122): test/unit/story-build-button.test.tsx.
describe('a build by start left behind is stopped', () => {
  const stops = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.stop').map(([, payload]) => payload as { storyId: string })

  it('the button goes away while it builds: stories.stop of that build', () => {
    const storyId = press()
    expect(stops()).toEqual([])
    cleanup()
    expect(stops()).toEqual([{ storyId }])
  })

  it('a reset while it builds stops it', () => {
    function Holder() {
      const build = useStoryBuild('p1')
      return (
        <>
          <button type="button" onClick={() => void build.start(INPUT)}>
            Story
          </button>
          <button type="button" onClick={build.reset}>
            Reset
          </button>
        </>
      )
    }
    render(<Holder />)
    fireEvent.click(screen.getByRole('button', { name: 'Story' }))
    const call = ipc.invoke.mock.calls.find(([channel]) => channel === 'stories.build') as [string, { storyId: string }]
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(stops()).toEqual([{ storyId: call[1].storyId }])
  })

  it('a second start while the first builds stops the first', () => {
    function Twice() {
      const build = useStoryBuild('p1')
      return (
        <button type="button" onClick={() => void build.start(INPUT)}>
          Story
        </button>
      )
    }
    render(<Twice />)
    fireEvent.click(screen.getByRole('button', { name: 'Story' }))
    fireEvent.click(screen.getByRole('button', { name: 'Story' }))
    const builds = ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.build').map(([, payload]) => (payload as { storyId: string }).storyId)
    expect(builds).toHaveLength(2)
    expect(stops()).toEqual([{ storyId: builds[0] }])
  })

  it('a build that ended is not stopped when the button goes away', async () => {
    press()
    await act(async () => {
      answer({ ok: true, value: { status: 'failed', reason: 'no' } })
      await Promise.resolve()
    })
    cleanup()
    expect(stops()).toEqual([])
  })
})

describe('a Stop that did not go through (worfy-polish ticket 542)', () => {
  const stops = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'stories.stop')
  const refuse = (result: unknown) => ipc.invoke.mockImplementation((channel: string) => (channel === 'stories.stop' ? Promise.resolve(result) : new Promise((resolve) => (answer = resolve))))
  const stopNow = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Stop' })))

  it.each([
    ['refused', { ok: false, error: 'stories.stop: Mini is unreachable' }, 'Mini is unreachable'],
    ['nothing runs under the id', { ok: true, value: { stopped: false } }, 'no build runs under this button any more'],
  ])('%s: the bar says why, and Stop can be pressed again', async (_what, result, reason) => {
    press()
    refuse(result)
    await stopNow()
    expect(screen.getByTestId('story-stop-refused').textContent).toBe(`Stop did not go through: ${reason}`)
    expect(screen.queryByText('Stopping…')).toBeNull()
    expect(screen.getByRole('button', { name: 'Stop' }).getAttribute('aria-disabled')).toBeNull()

    refuse({ ok: true, value: { stopped: true } })
    await stopNow()
    expect(stops()).toHaveLength(2)
    expect(screen.queryByTestId('story-stop-refused')).toBeNull()
    expect(screen.getByText('Stopping…')).toBeTruthy()
  })

  it('a refusal that comes when the build has ended changes nothing', async () => {
    press()
    const ended = answer
    let late: (result: unknown) => void = () => undefined
    ipc.invoke.mockImplementation(() => new Promise((resolve) => (late = resolve)))
    await stopNow()
    await act(async () => ended({ ok: true, value: { status: 'stopped' } }))
    await act(async () => late({ ok: false, error: 'stories.stop: Mini did not answer in time' }))
    expect(screen.getByTestId('story-progress').dataset.state).toBe('stopped')
    expect(screen.queryByTestId('story-stop-refused')).toBeNull()
  })

  it('a late refusal of the Stop of an earlier build leaves the Stop of the next one pressed', async () => {
    press()
    const ended = answer
    const waiting: ((result: unknown) => void)[] = []
    ipc.invoke.mockImplementation((channel: string) => new Promise((resolve) => (channel === 'stories.stop' ? waiting.push(resolve) : (answer = resolve))))
    await stopNow()
    await act(async () => ended({ ok: true, value: { status: 'stopped' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Story' }))
    await stopNow()
    expect(waiting).toHaveLength(2)
    await act(async () => waiting[0]!({ ok: false, error: 'stories.stop: Mini did not answer in time' }))
    expect(screen.getByText('Stopping…')).toBeTruthy()
    expect(screen.queryByTestId('story-stop-refused')).toBeNull()
  })
})
