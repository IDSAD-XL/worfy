// A build of a Code story by the button runs to its end whatever view is open (worfy-polish 122, the owner's bug report
// of 2026-11-17; src/renderer/stories/StoryBuildButton.tsx, story-build.ts, use-story-toasts.ts): the button that goes
// away does not stop it; a button that comes back to its PR or Epic asks main for the build under way of its target
// (`stories.running`) and shows that build's bar — not one of another key — and ends with it (`stories.made`), even when
// the end comes before the bar is drawn; on the Canvas Esc and a switch of the view close the bar and leave the build
// running; a story nobody follows any more, or a button out of sight, waits in a toast with "Open", and a build that
// failed with nobody following it gives an error toast with its reason. On a Linked machine a press whose answer the link
// lost (worfy-polish 186) shows the build under way there instead of the link's error. main is stood in.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handlerFailure } from '../../src/shared/ipc/channels'
import { noAnswer, unreachable } from '../../src/shared/ipc/linked'
import type { StoryMade, StoryTarget } from '../../src/shared/ipc/stories'
import { parseStory } from '../../src/shared/stories/parse'
import type { Story } from '../../src/shared/stories/schema'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  subscribe: vi.fn(),
  hasPreloadBridge: () => true,
  windowMachine: () => null,
}))
vi.mock('../../src/renderer/ipc', () => ipc)

const { StoryBuildButton } = await import('../../src/renderer/stories/StoryBuildButton')
const { useStoryBuild } = await import('../../src/renderer/stories/story-build')
const { useStoryToasts, MADE_STORY_TOAST_TEST_ID, MADE_STORY_FAILED_TEST_ID } = await import('../../src/renderer/stories/use-story-toasts')
const { setView, useNavigation } = await import('../../src/renderer/session/navigation')
const { toasts } = await import('../../src/renderer/toast/toasts')
const { useStoryView } = await import('../../src/renderer/stories/open')

const FIXTURES = join(import.meta.dirname, '..', '..', 'harness', 'bin', 'tests', 'fixtures', 'code-story')

/** A story made by the button: the fixture PR story with the head it was made from. */
function madeStory(): Story {
  const parsed = parseStory(readFileSync(join(FIXTURES, 'pr-en.md'), 'utf8'), { committed: true })
  if (!parsed.ok || parsed.story.kind !== 'pr') throw new Error('pr-en is a PR story')
  return { ...parsed.story, header: { ...parsed.story.header, commit: 'c'.repeat(40) } } as Story
}

const PR_A: StoryTarget = { kind: 'pr', repo: 'shop/demo-cart', number: 212 }
const PR_B: StoryTarget = { kind: 'pr', repo: 'shop/demo-cart', number: 213 }
const KEY_A = 'shop/demo-cart#212'

type Listener = (payload: unknown) => void
let listeners: Map<string, Set<Listener>>
/** main's builds under way, by `<repo>#<number>` of the target asked. */
let underWay: Map<string, { storyId: string; key: string; lines: string[] }>

const targetKey = (target: StoryTarget): string => (target.kind === 'pr' ? `${target.repo ?? ''}#${String(target.number)}` : `epic:${target.epic}`)

beforeEach(() => {
  listeners = new Map()
  underWay = new Map()
  ipc.subscribe.mockReset()
  ipc.subscribe.mockImplementation((channel: string, handler: Listener) => {
    const set = listeners.get(channel) ?? new Set<Listener>()
    set.add(handler)
    listeners.set(channel, set)
    return () => set.delete(handler)
  })
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation((channel: string, input: { target?: StoryTarget }) => {
    switch (channel) {
      case 'stories.running':
        return Promise.resolve({ ok: true, value: underWay.get(targetKey(input.target!)) ?? null })
      case 'stories.make':
        return new Promise(() => undefined)
      case 'stories.saved':
        return Promise.resolve({ ok: true, value: null })
      default:
        return Promise.resolve({ ok: true, value: { stopped: true } })
    }
  })
  toasts.setState({ toasts: [] })
  setView('canvas')
})

afterEach(cleanup)

/** Sends event `channel` to the window, as main does. */
const tell = (channel: string, payload: unknown) =>
  act(() => {
    for (const listener of listeners.get(channel) ?? []) listener(payload)
  })

const calls = (channel: string) => ipc.invoke.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload as Record<string, unknown>)

const lines = (testId: string) =>
  within(screen.getByTestId(testId))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

function PrButton({ target }: { target: StoryTarget }) {
  return <StoryBuildButton projectId="p1" target={target} title="Build the Code story of this pull request" testId="pr-inbox-code-story" className="w-pr-inbox-button" savedKey={targetKey(target)} />
}

const made = (story: Story): StoryMade => ({ key: KEY_A, reused: false, outcome: { status: 'story', story } })

/** The app's window: its toasts of the stories made by the button (useStoryToasts), around `children`. */
function Window({ children }: { children?: React.ReactNode }) {
  useStoryToasts(undefined)
  return <>{children}</>
}

/** The toasts with `testId` shown now. */
const toastsOf = (testId: string) => toasts.getState().toasts.filter((toast) => toast.testId === testId)
const shown = () => toastsOf(MADE_STORY_TOAST_TEST_ID)

describe('the button goes away while its story builds', () => {
  it('does not stop the build: no stories.stop, the build is main\'s to finish', async () => {
    const { unmount } = render(<PrButton target={PR_A} />)
    fireEvent.click(await screen.findByTestId('pr-inbox-code-story'))
    expect(calls('stories.make')).toHaveLength(1)
    expect(screen.getByTestId('pr-inbox-code-story-progress')).toBeTruthy()
    unmount()
    expect(calls('stories.stop')).toEqual([])
  })
})

describe('a button that comes back to its PR', () => {
  it('shows the bar of the build under way of its own target, with main\'s last lines, and opens the story when the build ends', async () => {
    underWay.set(targetKey(PR_A), { storyId: 's-a', key: KEY_A, lines: ['Read src/cart.ts', 'Grep cartTotal'] })
    render(<PrButton target={PR_A} />)
    expect(await screen.findByTestId('pr-inbox-code-story-progress')).toBeTruthy()
    expect(calls('stories.running')).toEqual([{ projectId: 'p1', target: PR_A }])
    expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts', 'Grep cartTotal'])
    tell('stories.activity', { storyId: 's-a', text: 'Read src/money.ts' })
    expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts', 'Grep cartTotal', 'Read src/money.ts'])
    // No second request: the button follows the build, it does not press again.
    expect(calls('stories.make')).toEqual([])
    const story = madeStory()
    tell('stories.made', { storyId: 's-a', projectId: 'p1', made: made(story) })
    await vi.waitFor(() => expect(useNavigation.getState().view).toBe('story'))
    expect(useStoryView.getState().story).toBe(story)
    expect(screen.queryByTestId('pr-inbox-code-story-progress')).toBeNull()
  })

  it('a build of another key is not shown: the button of PR B stays a button, and lines of A do not reach it', async () => {
    underWay.set(targetKey(PR_A), { storyId: 's-other', key: KEY_A, lines: ['Read src/cart.ts'] })
    render(
      <Window>
        <PrButton target={PR_B} />
      </Window>,
    )
    await vi.waitFor(() => expect(calls('stories.running')).toEqual([{ projectId: 'p1', target: PR_B }]))
    await act(async () => {
      await Promise.resolve()
    })
    tell('stories.activity', { storyId: 's-other', text: 'Grep cartTotal' })
    expect(screen.queryByTestId('pr-inbox-code-story-progress')).toBeNull()
    expect(screen.getByTestId('pr-inbox-code-story').getAttribute('aria-disabled')).toBe('false')
    // A ends: B's button opens nothing, and the window's toast says A's story is ready.
    tell('stories.made', { storyId: 's-other', projectId: 'p1', made: made(madeStory()) })
    await vi.waitFor(() => expect(shown().map((toast) => toast.text)).toEqual([`The Code story of PR ${KEY_A} is ready`]))
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('the build ends right after main named it, before the bar is drawn: the end is not missed', async () => {
    let answerRunning: (value: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string) => {
      if (channel === 'stories.running') return new Promise((resolve) => (answerRunning = resolve))
      return Promise.resolve({ ok: true, value: null })
    })
    render(<PrButton target={PR_A} />)
    await vi.waitFor(() => expect(calls('stories.running')).toHaveLength(1))
    const story = madeStory()
    // In one act: main's answer, the hook takes the build, and the end comes before React draws the bar and runs its effects.
    await act(async () => {
      answerRunning({ ok: true, value: { storyId: 's-a', key: KEY_A, lines: [] } })
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
      for (const listener of listeners.get('stories.made') ?? []) listener({ storyId: 's-a', projectId: 'p1', made: made(story) })
    })
    await vi.waitFor(() => expect(useNavigation.getState().view).toBe('story'))
    expect(screen.queryByTestId('pr-inbox-code-story-progress')).toBeNull()
  })

  it('out of sight — its view hidden — the button gives the toast instead of opening the story over the screen', async () => {
    underWay.set(targetKey(PR_A), { storyId: 's-a', key: KEY_A, lines: [] })
    render(
      <Window>
        <div className="w-shell__view" data-view="pull-requests" hidden>
          <PrButton target={PR_A} />
        </div>
      </Window>,
    )
    await screen.findByTestId('pr-inbox-code-story-progress')
    tell('stories.made', { storyId: 's-a', projectId: 'p1', made: made(madeStory()) })
    await vi.waitFor(() => expect(shown()).toHaveLength(1))
    expect(useNavigation.getState().view).toBe('canvas')
  })
})

describe('on the Canvas the bar closes and the build goes on', () => {
  function EpicButton() {
    return (
      <div className="w-shell__view" data-view="canvas">
        <StoryBuildButton projectId="p1" target={{ kind: 'epic', epic: 'demo-cart' }} title="Build" testId="action-epic-story" className="w-action" floating />
      </div>
    )
  }

  it('Esc in the bar closes it without Stop; a press of the button shows it again', async () => {
    render(<EpicButton />)
    const button = await screen.findByTestId('action-epic-story')
    fireEvent.click(button)
    const bar = await screen.findByTestId('action-epic-story-progress')
    fireEvent.keyDown(bar, { key: 'Escape' })
    await vi.waitFor(() => expect(screen.queryByTestId('action-epic-story-progress')).toBeNull())
    expect(calls('stories.stop')).toEqual([])
    expect(button.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button)
    expect(await screen.findByTestId('action-epic-story-progress')).toBeTruthy()
    expect(calls('stories.make')).toHaveLength(1)
  })

  it('a button nobody pressed takes up the build of its Epic started elsewhere, and shows its bar over the Canvas', async () => {
    underWay.set('epic:demo-cart', { storyId: 's-epic', key: 'epic:demo-cart', lines: ['Read demo-cart/spec.md'] })
    render(<EpicButton />)
    const bar = await screen.findByTestId('action-epic-story-progress')
    expect(lines('story-progress-lines')).toEqual(['Read demo-cart/spec.md'])
    expect(within(bar).getByRole('button', { name: 'Stop' })).toBeTruthy()
    expect(calls('stories.running')).toEqual([{ projectId: 'p1', target: { kind: 'epic', epic: 'demo-cart' } }])
    expect(calls('stories.make')).toEqual([])
  })

  it('a switch of the view closes it without Stop; the Canvas shown again shows it again', async () => {
    render(<EpicButton />)
    fireEvent.click(await screen.findByTestId('action-epic-story'))
    await screen.findByTestId('action-epic-story-progress')
    const canvas = document.querySelector('.w-shell__view')!
    act(() => {
      canvas.setAttribute('hidden', '')
      setView('pull-requests')
    })
    await vi.waitFor(() => expect(screen.queryByTestId('action-epic-story-progress')).toBeNull())
    expect(calls('stories.stop')).toEqual([])
    act(() => {
      canvas.removeAttribute('hidden')
      setView('canvas')
    })
    expect(await screen.findByTestId('action-epic-story-progress')).toBeTruthy()
    expect(calls('stories.make')).toHaveLength(1)
  })
})

describe('the toast of a story nobody follows any more', () => {

  it('a build that ends with no button following it: "The Code story of PR … is ready" with Open, which opens the story', async () => {
    render(<Window />)
    const story = madeStory()
    tell('stories.made', { storyId: 'gone', projectId: 'p1', made: made(story) })
    await vi.waitFor(() => expect(shown()).toHaveLength(1))
    const toast = shown()[0]!
    expect(toast.text).toBe(`The Code story of PR ${KEY_A} is ready`)
    expect(toast.actions?.map((action) => action.label)).toEqual(['Open'])
    toast.actions![0]!.run()
    expect(useNavigation.getState().view).toBe('story')
    expect(useStoryView.getState().story).toBe(story)
  })

  it('a build its button follows opens the story there and gives no toast; a stopped or reused one gives none either', async () => {
    underWay.set(targetKey(PR_A), { storyId: 's-a', key: KEY_A, lines: [] })
    render(
      <Window>
        <PrButton target={PR_A} />
      </Window>,
    )
    await screen.findByTestId('pr-inbox-code-story-progress')
    tell('stories.made', { storyId: 's-a', projectId: 'p1', made: made(madeStory()) })
    await vi.waitFor(() => expect(useNavigation.getState().view).toBe('story'))
    tell('stories.made', { storyId: 'other', projectId: 'p1', made: { key: KEY_A, reused: false, outcome: { status: 'stopped' } } })
    tell('stories.made', { storyId: 'kept', projectId: 'p1', made: { ...made(madeStory()), reused: true } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(shown()).toEqual([])
    expect(toastsOf(MADE_STORY_FAILED_TEST_ID)).toEqual([])
  })

  it('a build that fails, or is not available, with no button following it: an error toast with the reason', async () => {
    render(<Window />)
    tell('stories.made', { storyId: 'gone-1', projectId: 'p1', made: { key: KEY_A, reused: false, outcome: { status: 'failed', reason: 'PR #212 changes nothing: its diff is empty.' } } })
    tell('stories.made', { storyId: 'gone-2', projectId: 'p1', made: { key: 'epic:demo-cart', reused: false, outcome: { status: 'unavailable', reason: 'Codex has no oneShot.' } } })
    await vi.waitFor(() => expect(toastsOf(MADE_STORY_FAILED_TEST_ID)).toHaveLength(2))
    expect(toastsOf(MADE_STORY_FAILED_TEST_ID).map((toast) => [toast.kind, toast.text])).toEqual([
      ['error', `The Code story of PR ${KEY_A} failed: PR #212 changes nothing: its diff is empty.`],
      ['error', 'The Code story of Epic demo-cart is not available: Codex has no oneShot.'],
    ])
    expect(shown()).toEqual([])
  })

  it('a build that fails while its button follows it: the bar says why, and no toast', async () => {
    underWay.set(targetKey(PR_A), { storyId: 's-a', key: KEY_A, lines: [] })
    render(
      <Window>
        <PrButton target={PR_A} />
      </Window>,
    )
    await screen.findByTestId('pr-inbox-code-story-progress')
    tell('stories.made', { storyId: 's-a', projectId: 'p1', made: { key: KEY_A, reused: false, outcome: { status: 'failed', reason: 'gh is not signed in' } } })
    await vi.waitFor(() => expect(screen.getByTestId('story-progress-reason').textContent).toContain('gh is not signed in'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(toastsOf(MADE_STORY_FAILED_TEST_ID)).toEqual([])
  })
})

// A build takes minutes, and a call over the link waits 30 seconds for its answer (src/main/link/connection.ts), so a
// press in a window on a Linked machine loses its answer while the build goes on there.
describe('on a Linked machine the link lost the answer of the press (worfy-polish 186)', () => {
  // A name with a space, as macOS names a machine.
  const TIMED_OUT = noAnswer('stories.make', 'Mac mini')
  const UNREACHABLE = unreachable('stories.make', 'Mac mini')
  type Result = { ok: true; value: unknown } | { ok: false; error: string }
  /** What main of the Linked machine answers; `running` is asked on mount too, before the press. */
  let running: () => Promise<Result>
  let saved: Result
  let answerMake: (result: Result) => void

  beforeEach(() => {
    running = () => Promise.resolve({ ok: true, value: null })
    saved = { ok: true, value: null }
    ipc.invoke.mockImplementation((channel: string) => {
      if (channel === 'stories.make') return new Promise<Result>((resolve) => (answerMake = resolve))
      if (channel === 'stories.running') return running()
      if (channel === 'stories.saved') return Promise.resolve(saved)
      return Promise.resolve({ ok: true, value: { stopped: true } })
    })
  })

  const kept = (story: Story): Result => ({ ok: true, value: { savedAt: '2026-11-30T10:00:00.000Z', colleague: false, story } })
  const under = (storyId: string, shownLines: string[]): (() => Promise<Result>) => () => Promise.resolve({ ok: true, value: { storyId, key: KEY_A, lines: shownLines } })

  /** Presses the button `testId` and answers the storyId of the press. */
  async function press(target: StoryTarget = PR_A, testId = 'pr-inbox-code-story'): Promise<string> {
    render(
      <Window>
        <PrButton target={target} />
      </Window>,
    )
    const button = await screen.findByTestId(testId)
    await vi.waitFor(() => expect(calls('stories.running')).toHaveLength(1))
    fireEvent.click(button)
    expect(calls('stories.make')).toHaveLength(1)
    return calls('stories.make')[0]!['storyId'] as string
  }

  /** main's answer of the press, as the link gives it, and everything the hook asks after it. */
  const lose = (error: string) =>
    act(async () => {
      answerMake({ ok: false, error })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

  const reason = () => screen.getByTestId('story-progress-reason').textContent

  for (const error of [TIMED_OUT, UNREACHABLE]) {
    it(`"${error}", and the build is under way there: the bar shows it and its lines, and it ends with the story`, async () => {
      const storyId = await press()
      running = under(storyId, ['Read src/cart.ts', 'Grep cartTotal'])
      await lose(error)
      expect(calls('stories.running')[1]).toEqual({ projectId: 'p1', target: PR_A })
      expect(screen.queryByTestId('story-progress-reason')).toBeNull()
      expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts', 'Grep cartTotal'])
      tell('stories.activity', { storyId, text: 'Read src/money.ts' })
      expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts', 'Grep cartTotal', 'Read src/money.ts'])
      // The build is followed, not asked for again.
      expect(calls('stories.make')).toHaveLength(1)
      const story = madeStory()
      tell('stories.made', { storyId, projectId: 'p1', made: made(story) })
      await vi.waitFor(() => expect(useNavigation.getState().view).toBe('story'))
      expect(useStoryView.getState().story).toBe(story)
      expect(screen.queryByTestId('pr-inbox-code-story-progress')).toBeNull()
    })
  }

  it('the press had joined a build of another window: the bar follows that build, and its failure is shown', async () => {
    await press()
    running = under('s-other', ['Read src/cart.ts'])
    await lose(TIMED_OUT)
    tell('stories.activity', { storyId: 's-other', text: 'Grep cartTotal' })
    expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts', 'Grep cartTotal'])
    tell('stories.made', { storyId: 's-other', projectId: 'p1', made: { key: KEY_A, reused: false, outcome: { status: 'failed', reason: 'gh is not signed in' } } })
    await vi.waitFor(() => expect(reason()).toContain('gh is not signed in'))
  })

  it('Stop pressed before the answer was lost stays pressed, and ends the build', async () => {
    const storyId = await press()
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    running = under(storyId, [])
    await lose(TIMED_OUT)
    expect(screen.getByTestId('story-progress').textContent).toContain('Stopping…')
    expect(screen.getByRole('button', { name: 'Stop' }).getAttribute('aria-disabled')).toBe('true')
    expect(calls('stories.stop')).toEqual([{ storyId }])
    tell('stories.made', { storyId, projectId: 'p1', made: { key: KEY_A, reused: false, outcome: { status: 'stopped' } } })
    await vi.waitFor(() => expect(screen.getByTestId('story-progress').textContent).toContain('Stopped'))
  })

  it('no build under way there, and a story kept: the story opens', async () => {
    await press()
    const story = madeStory()
    saved = kept(story)
    await lose(TIMED_OUT)
    expect(calls('stories.saved').at(-1)).toEqual({ projectId: 'p1', key: KEY_A })
    expect(useNavigation.getState().view).toBe('story')
    expect(useStoryView.getState().story).toBe(story)
    expect(screen.queryByTestId('pr-inbox-code-story-progress')).toBeNull()
  })

  it('no build under way there, a story kept, the button out of sight: the toast, not the story over the screen', async () => {
    render(
      <Window>
        <div hidden>
          <PrButton target={PR_A} />
        </div>
      </Window>,
    )
    fireEvent.click(await screen.findByTestId('pr-inbox-code-story'))
    saved = kept(madeStory())
    await lose(TIMED_OUT)
    expect(shown()).toHaveLength(1)
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('an Epic: the story kept under the Epic opens', async () => {
    render(<StoryBuildButton projectId="p1" target={{ kind: 'epic', epic: 'demo-cart' }} title="Build" testId="epic" className="w-action" />)
    fireEvent.click(await screen.findByTestId('epic'))
    saved = kept(madeStory())
    await lose(TIMED_OUT)
    expect(calls('stories.saved')).toEqual([{ projectId: 'p1', key: 'epic:demo-cart' }])
    expect(useNavigation.getState().view).toBe('story')
  })

  it('no build under way there and no story kept: the same error as before', async () => {
    await press()
    await lose(TIMED_OUT)
    expect(reason()).toContain(TIMED_OUT)
  })

  it('the repository of the PR is not named: no key to look a story up by, the same error', async () => {
    render(<StoryBuildButton projectId="p1" target={{ kind: 'pr', repo: null, number: 212 }} title="Build" testId="ticket" className="w-action" />)
    fireEvent.click(await screen.findByTestId('ticket'))
    saved = kept(madeStory())
    await lose(TIMED_OUT)
    expect(calls('stories.saved')).toEqual([])
    expect(reason()).toContain(TIMED_OUT)
  })

  it('a rebuild with no build under way there: the kept story is the one it was to replace, so the same error', async () => {
    saved = kept(madeStory())
    await press(PR_A, 'pr-inbox-code-story-rebuild')
    expect(calls('stories.make')[0]).toMatchObject({ rebuild: true })
    await lose(TIMED_OUT)
    expect(reason()).toContain(TIMED_OUT)
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('the link is down: stories.running is not answered either, the same error, and no story is looked up', async () => {
    await press()
    const before = calls('stories.saved').length
    running = () => Promise.resolve({ ok: false, error: unreachable('stories.running', 'Mac mini') })
    saved = kept(madeStory())
    await lose(UNREACHABLE)
    expect(reason()).toContain(UNREACHABLE)
    expect(calls('stories.saved')).toHaveLength(before)
  })

  for (const { error, told } of [
    { error: 'Linked machines can only view the Projects of Mac mini: access is read-only', told: 'access is read-only' },
    // The handler's own failure (handlerFailure, src/shared/ipc/channels.ts): the Machine did answer.
    { error: handlerFailure('stories.make', 'Claude Code did not answer in time'), told: 'Claude Code did not answer in time' },
    { error: `${TIMED_OUT} and was stopped`, told: 'and was stopped' },
  ]) {
    it(`any other error of stories.make is shown as before, and nothing is asked: ${error}`, async () => {
      const storyId = await press()
      running = under(storyId, ['Read src/cart.ts'])
      await lose(error)
      expect(reason()).toContain(told)
      expect(calls('stories.running')).toHaveLength(1)
    })
  }

  for (const whose of ['its own', 'of another window']) {
    it(`a build taken up (${whose}) is not stopped when the button goes away`, async () => {
      const storyId = await press()
      running = under(whose === 'its own' ? storyId : 's-other', ['Read src/cart.ts'])
      await lose(TIMED_OUT)
      expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts'])
      cleanup()
      expect(calls('stories.stop')).toEqual([])
    })
  }

  it('a new press while main is asked for the build: the answer about the first one does not take its place', async () => {
    let answerRunning: (result: Result) => void = () => undefined
    running = () => new Promise((resolve) => (answerRunning = resolve))
    const { result } = renderHook(() => useStoryBuild('p1'))
    act(() => void result.current.make(PR_A))
    await lose(TIMED_OUT)
    expect(calls('stories.running')).toHaveLength(1)
    act(() => void result.current.make(PR_B))
    const [first, second] = calls('stories.make').map((call) => call['storyId'] as string)
    await act(async () => {
      answerRunning({ ok: true, value: { storyId: first, key: KEY_A, lines: ['Read src/cart.ts'] } })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(result.current.run).toEqual({ kind: 'running', storyId: second, lines: [], stopping: false })
  })

  it('the build ends while main is asked for it: its end stands, the answer about the build is dropped', async () => {
    const storyId = await press()
    let answerRunning: (result: Result) => void = () => undefined
    running = () => new Promise((resolve) => (answerRunning = resolve))
    await lose(TIMED_OUT)
    tell('stories.made', { storyId, projectId: 'p1', made: { key: KEY_A, reused: false, outcome: { status: 'failed', reason: 'gh is not signed in' } } })
    await act(async () => {
      answerRunning({ ok: true, value: { storyId, key: KEY_A, lines: ['Read src/cart.ts'] } })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(reason()).toContain('gh is not signed in')
  })
})

// A loaded machine (load average about 30 in the gate): Testing Library's wait is done once the DOM shows the bar, and it
// lets the test go on by a 0 ms timer; React runs the passive effects of that commit by setImmediate. A process away for
// a few milliseconds after the commit finds the timer due first, so a line main sent as soon as the bar was on screen
// came before the bar's listener of stories.activity was there, and was lost. The observer below is that pause, made
// certain: after the microtasks of each DOM change, 5 ms of busy CPU.
describe('on a loaded machine: a line of the agent as soon as the bar is on screen', () => {
  let away: MutationObserver | null = null
  beforeEach(() => {
    away = new MutationObserver(() => {
      let after = Promise.resolve()
      for (let hop = 0; hop < 30; hop += 1) after = after.then(() => undefined)
      void after.then(() => {
        const until = performance.now() + 5
        while (performance.now() < until);
      })
    })
    away.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  afterEach(() => away?.disconnect())

  it('a button that comes back to its PR shows the line', async () => {
    underWay.set(targetKey(PR_A), { storyId: 's-a', key: KEY_A, lines: ['Read src/cart.ts'] })
    render(<PrButton target={PR_A} />)
    await screen.findByTestId('pr-inbox-code-story-progress')
    tell('stories.activity', { storyId: 's-a', text: 'Read src/money.ts' })
    expect(lines('story-progress-lines')).toEqual(['Read src/cart.ts', 'Read src/money.ts'])
  })
})
