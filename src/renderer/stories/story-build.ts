// The build of a Code story as the renderer holds it (worfy-code-stories ticket 04): main's `stories.build`
// with its lines (`stories.activity`) and Stop (`stories.stop`), for StoryProgress.tsx and the buttons of
// tickets 11 and 12. Ticket 11 adds `make`: the story made by the button (`stories.make`), where main reads the
// material itself and keeps the story, or opens the one it kept.
//
// A build made by the button runs to its end whatever view is open; only Stop ends it (worfy-polish 122: the owner's
// expectation of 2026-11-17 overrides, for these builds, the rule of the audit of PR #1890 that a build nobody waits for
// is stopped). Main keeps such builds by key, so a button that comes back to its PR or Epic — after a switch, or a
// reload of the window — follows the build under way (`follow`, `stories.running`) and ends with it (`stories.made`).
// The rule of #1890 stays for a build by `start` (`stories.build`): main keeps no key of it to come back to, so it is
// stopped when the component that holds it goes away, on reset() while it runs, and when start() or make() replaces it.
//
// In a window on a Linked machine a build outlasts the call that asked for it: the link waits 30 seconds for an answer.
// make() then asks that Machine for the build (`stories.running`) and follows it, as follow() does (worfy-polish 186).
// start() cannot: main finds the builds by the button only, by what they are of.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { failureReason, shownReason, type IpcResult } from '../../shared/ipc/channels'
import { LINK_LOST_ANSWER } from '../../shared/ipc/linked'
import { RUNNING_LINES_KEPT, type StoryInput, type StoryMade, type StoryOutcome, type StoryTarget } from '../../shared/ipc/stories'
import type { Story } from '../../shared/stories/schema'
import { hasPreloadBridge, invoke, subscribe } from '../ipc'

/** How many lines of the agent's activity the bar shows; the oldest go first. */
export const SHOWN_LINES = RUNNING_LINES_KEPT

export type StoryRun =
  | { kind: 'idle' }
  /** `stopRefused`: why the last Stop did not go through; the build goes on, and Stop can be pressed again (worfy-polish 542). */
  | { kind: 'running'; storyId: string; lines: string[]; stopping: boolean; stopRefused?: string | undefined }
  /** `key`: where main keeps a story made by the button; `reused` — the kept one, opened without a request. */
  | { kind: 'done'; story: Story; key?: string; reused?: boolean }
  | { kind: 'stopped' }
  | { kind: 'failed'; reason: string }
  | { kind: 'unavailable'; reason: string }

/** What a refused Stop says; null when main is ending what runs under the id. `nothing`: main knows nothing that runs under it. */
export const stopRefusal = (result: IpcResult<{ stopped: boolean }>, nothing: string): string | null =>
  !result.ok ? shownReason('stories.stop', result.error) : result.value.stopped ? null : nothing

/** The line the bar shows before the agent's first one. */
export const STARTING_LINE = 'Starting…'

/** How main answered a build: the outcome, and for a story made by the button its key and whether it was kept before. */
type Answer = { channel: 'stories.build' | 'stories.make'; result: IpcResult<StoryOutcome>; key?: string; reused?: boolean }

export interface StoryBuild {
  run: StoryRun
  start: (input: StoryInput) => Promise<void>
  /** The story of `target` made by the button (`stories.make`); `rebuild` builds it again in place of the kept one. */
  make: (target: StoryTarget, options?: { rebuild?: boolean }) => Promise<void>
  /** Takes up the build by the button of `target` under way in main (`stories.running`), when this hook holds none. */
  follow: (target: StoryTarget) => Promise<void>
  stop: () => void
  reset: () => void
}

/** The build a hook holds: its storyId, and whether it is stopped when nobody waits for it (`start`: the rule of PR #1890). */
interface Held {
  storyId: string
  stopOnLeave: boolean
}

/**
 * The builds by the button that a mounted hook followed to their end (`stories.made`): the window's listener of the same
 * event shows no toast for them (use-story-toasts.ts). Each entry is taken by that listener, which hears every
 * stories.made the hook heard.
 */
const endedInView = new Set<string>()

/** Whether a mounted hook took the end of build `storyId`; forgets it. */
export function takeEndedInView(storyId: string): boolean {
  return endedInView.delete(storyId)
}

/**
 * The build of one story in Project `projectId`: start() or make() asks main, follows its lines and ends in `done`
 * with the story, or in the reason there is none; stop() ends it. follow() takes up a build by the button under way.
 */
export function useStoryBuild(projectId: string): StoryBuild {
  const [run, setRun] = useState<StoryRun>({ kind: 'idle' })
  const running = run.kind === 'running' ? run.storyId : null
  // The build main runs for this hook now; a later start() replaces it and its answer is dropped.
  const current = useRef<Held | null>(null)

  // The last Stop pressed on that build: main's answer to an earlier one, or to one of an earlier build, changes nothing.
  const pressed = useRef<symbol | null>(null)

  /** Takes `storyId` as this hook's build. */
  const hold = useCallback((storyId: string, stopOnLeave: boolean): void => {
    current.current = { storyId, stopOnLeave }
  }, [])

  /** Lets go of the build this hook holds, if any: a build by `start` is stopped, as nobody waits for its answer any more; one by the button runs on. */
  const abandon = useCallback((): void => {
    const held = current.current
    current.current = null
    if (held?.stopOnLeave === true) void invoke('stories.stop', { storyId: held.storyId })
  }, [])

  // Whether the hook is mounted: a build main names after the component went away is not taken up.
  const live = useRef(false)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      abandon()
    }
  }, [abandon])

  /** Ends build `storyId` with main's answer, unless this hook let go of it. */
  const settle = useCallback((storyId: string, { channel, result, key, reused }: Answer): void => {
    if (current.current?.storyId !== storyId) return
    current.current = null
    if (!result.ok) {
      setRun({ kind: 'failed', reason: failureReason(channel, result.error) })
      return
    }
    const outcome = result.value
    switch (outcome.status) {
      case 'story':
        setRun({ kind: 'done', story: outcome.story, ...(key === undefined ? {} : { key, reused: reused === true }) })
        return
      case 'stopped':
        setRun({ kind: 'stopped' })
        return
      case 'unavailable':
        setRun({ kind: 'unavailable', reason: outcome.reason })
        return
      case 'failed':
        setRun({ kind: 'failed', reason: outcome.reason })
        return
    }
  }, [])

  // The agent's lines, heard from the commit that draws the bar: a layout effect, so the listener is there before the bar
  // is on screen. In a passive effect it came after the bar, and a line main sent as soon as the bar showed was lost.
  useLayoutEffect(() => {
    if (running === null) return
    return subscribe('stories.activity', ({ storyId, text }) => {
      setRun((now) => (now.kind === 'running' && now.storyId === storyId ? { ...now, lines: [...now.lines, text].slice(-SHOWN_LINES) } : now))
    })
  }, [running])

  // The end of a build by the button, for a hook that took it up after the press's own answer was lost. Heard from the
  // mount on, not from the render that shows the bar: follow() takes the build in the same task main's answer comes in,
  // so an end that comes right after that answer is not missed while the bar waits to be drawn.
  useEffect(() => {
    // A screen without the preload (a view rendered in jsdom) hears no event.
    if (!hasPreloadBridge()) return
    return subscribe('stories.made', ({ storyId, made: answer }) => {
      if (current.current?.storyId !== storyId) return
      endedInView.add(storyId)
      settle(storyId, madeAnswer(answer))
    })
  }, [settle])

  /** `ask` answers null when the build has no answer to end with: the hook follows it, or let go of it. */
  const begin = useCallback(
    async (ask: (storyId: string) => Promise<Answer | null>, stopOnLeave: boolean): Promise<void> => {
      abandon()
      const storyId = crypto.randomUUID()
      hold(storyId, stopOnLeave)
      pressed.current = null
      setRun({ kind: 'running', storyId, lines: [], stopping: false })
      const answer = await ask(storyId)
      if (answer !== null) settle(storyId, answer)
    },
    [abandon, hold, settle],
  )

  /** Takes up the build by the button main named: its bar, with a Stop pressed before kept pressed, or its refusal kept. */
  const takeUp = useCallback(
    ({ storyId, lines }: { storyId: string; lines: string[] }): void => {
      hold(storyId, false)
      setRun((now) => ({ kind: 'running', storyId, lines: lines.slice(-SHOWN_LINES), stopping: now.kind === 'running' && now.stopping, stopRefused: now.kind === 'running' ? now.stopRefused : undefined }))
    },
    [hold],
  )

  /**
   * What press `storyId` of `target` shows when the link lost main's answer: the build under way there, else the story
   * kept there, else `lost`, the link's error. After `rebuild` the kept story may be the one to be replaced: not shown.
   */
  const afterLostAnswer = useCallback(
    async (storyId: string, target: StoryTarget, rebuild: boolean, lost: Answer): Promise<Answer | null> => {
      const running = await invoke('stories.running', { projectId, target })
      // The build ended (`stories.made`) while main answered, or this hook let go of it.
      if (current.current?.storyId !== storyId) return null
      if (!running.ok) return lost
      if (running.value !== null) {
        takeUp(running.value)
        return null
      }
      const key = keptKeyOf(target)
      if (rebuild || key === null) return lost
      const saved = await invoke('stories.saved', { projectId, key })
      if (!saved.ok || saved.value === null) return lost
      return madeAnswer({ key, reused: false, outcome: { status: 'story', story: saved.value.story } })
    },
    [projectId, takeUp],
  )

  const start = useCallback((input: StoryInput) => begin(async (storyId) => ({ channel: 'stories.build', result: await invoke('stories.build', { storyId, projectId, input }) }), true), [begin, projectId])

  const make = useCallback(
    (target: StoryTarget, options: { rebuild?: boolean } = {}) =>
      begin(async (storyId) => {
        const result = await invoke('stories.make', { storyId, projectId, target, ...(options.rebuild === true ? { rebuild: true } : {}) })
        if (result.ok) return madeAnswer(result.value)
        const lost: Answer = { channel: 'stories.make', result }
        return LINK_LOST_ANSWER.test(result.error) ? afterLostAnswer(storyId, target, options.rebuild === true, lost) : lost
      }, false),
    [afterLostAnswer, begin, projectId],
  )

  const follow = useCallback(
    async (target: StoryTarget): Promise<void> => {
      if (current.current !== null) return
      const result = await invoke('stories.running', { projectId, target })
      // A press, or another follow, took a build while main answered: that one stays.
      if (!result.ok || result.value === null || current.current !== null || !live.current) return
      takeUp(result.value)
    },
    [projectId, takeUp],
  )

  const stop = useCallback((): void => {
    if (run.kind !== 'running' || run.stopping) return
    const press = Symbol('stop')
    pressed.current = press
    setRun({ ...run, stopping: true, stopRefused: undefined })
    void invoke('stories.stop', { storyId: run.storyId }).then((result) => {
      const stopRefused = stopRefusal(result, 'no build runs under this button any more')
      if (stopRefused === null || pressed.current !== press) return
      setRun((now) => (now.kind === 'running' ? { ...now, stopping: false, stopRefused } : now))
    })
  }, [run])

  const reset = useCallback((): void => {
    abandon()
    setRun({ kind: 'idle' })
  }, [abandon])

  return { run, start, make, follow, stop, reset }
}

/**
 * The key main keeps the story of `target` under, as far as the window knows it (storyKeyOf, src/main/stories/by-button.ts).
 * shortcut: null for a PR not named by owner/name (a Ticket's `PR: #N`), redo when the window knows the Project's repositories.
 */
function keptKeyOf(target: StoryTarget): string | null {
  if (target.kind === 'epic') return `epic:${target.epic}`
  return target.repo?.includes('/') === true ? `${target.repo}#${String(target.number)}` : null
}

/** How stories.make answered, as the hook settles it. */
const madeAnswer = (made: StoryMade): Answer => ({ channel: 'stories.make', result: { ok: true, value: made.outcome }, key: made.key, reused: made.reused })
