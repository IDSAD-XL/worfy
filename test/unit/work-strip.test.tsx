// The line of icons on its own (src/renderer/work-strip/, worfy-polish ticket 559): it is drawn from plain steps, with no
// Session, no store and no transcript around it, for any chat to take. What a step looks like opened is the caller's.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FRAME_WIDTH, firstShown, frameSteps, groupSteps, groupWidth, iconWidth, moreWidth, MOST_ICONS, toolKind, workTime, type StepFrame, type StepKind, type WorkStep } from '../../src/renderer/work-strip/steps'
import { WorkStrip, type OpenSteps, type WorkStripProps } from '../../src/renderer/work-strip/WorkStrip'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const step = (id: string, kind: StepKind, more: Partial<WorkStep> = {}): WorkStep => ({ id, kind, name: `name ${id}`, detail: `argument ${id}`, state: 'done', ms: 2000, draw: (alone) => <p>{`${alone ? 'whole' : 'row'} ${id}`}</p>, ...more })
const failed = (id: string, kind: StepKind, error: string): WorkStep => step(id, kind, { state: 'error', error })
/** A hook that ran for the calls `of`: before them (`pre`) or after. */
const pre = (id: string, ...of: string[]): WorkStep => step(id, 'hook', { hookOf: { calls: of, before: true } })
const post = (id: string, ...of: string[]): WorkStep => step(id, 'hook', { hookOf: { calls: of, before: false } })

function Strip({ steps, ms = null, ...more }: Partial<WorkStripProps> & { steps: readonly WorkStep[] }) {
  const [open, setOpen] = useState<OpenSteps>(null)
  return <WorkStrip steps={steps} ms={ms} open={open} onOpen={setOpen} {...more} />
}
/** The line has `width` px: jsdom lays nothing out. */
const wide = (width: number) => vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width)

const icons = () => screen.queryAllByTestId('work-step')
const kinds = () => icons().map((icon) => `${icon.dataset['kind']}${icon.textContent}`)
const opened = () => Array.from(screen.queryByTestId('work-steps')?.children ?? []).map((each) => each.textContent)
const all = () => screen.getByRole('button', { name: /^(Show every step|Hide the steps)$/ })

describe('the line of icons from plain steps', () => {
  it('draws an icon for each step in order, one with a number for a run of a kind, the count and the time; its name says it in words', () => {
    render(<Strip ms={80_000} steps={[step('1', 'thinking'), step('2', 'terminal'), step('3', 'terminal'), step('4', 'read'), step('5', 'terminal')]} />)
    expect(kinds()).toEqual(['thinking', 'terminal×2', 'read', 'terminal'])
    expect(screen.getByTestId('work-meta').textContent).toBe('5 steps · 1 min 20 s')
    expect(screen.getByRole('toolbar').getAttribute('aria-label')).toBe('5 steps: 1 thinking, 3 terminal, 1 read')
    expect(opened()).toEqual([])
  })

  it('an icon’s tooltip says each step’s name, argument and duration', () => {
    render(<Strip steps={[step('1', 'terminal'), step('2', 'terminal', { ms: null, note: 'auto-approved' })]} />)
    expect(icons()[0]!.getAttribute('data-kit-hint')).toBe('name 1: argument 1 · 2 s\nname 2: argument 2 · auto-approved')
    expect(icons()[0]!.getAttribute('aria-description')).toBe(icons()[0]!.getAttribute('data-kit-hint'))
  })

  it('a click opens the steps of an icon under the line and closes them again; the chevron opens all; one thing is open at a time', () => {
    render(<Strip steps={[step('1', 'read'), step('2', 'terminal'), step('3', 'terminal')]} />)
    fireEvent.click(icons()[0]!)
    // One step alone shows its content at once, several are closed rows.
    expect(opened()).toEqual(['whole 1'])
    expect(icons()[0]!.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(icons()[1]!)
    expect(opened()).toEqual(['row 2', 'row 3'])
    expect(icons()[0]!.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(icons()[1]!)
    expect(opened()).toEqual([])
    fireEvent.click(all())
    expect(opened()).toEqual(['row 1', 'row 2', 'row 3'])
    expect(all().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(all())
    expect(opened()).toEqual([])
  })

  it('the arrows, Home and End go along the line, which is one Tab stop', () => {
    render(<Strip steps={[step('1', 'read'), step('2', 'terminal'), step('3', 'edit')]} />)
    const stops = () => [all(), ...icons()].map((each) => each.tabIndex)
    expect(stops()).toEqual([0, -1, -1, -1])
    all().focus()
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
    press('ArrowRight')
    press('ArrowRight')
    expect(document.activeElement).toBe(icons()[1])
    expect(stops()).toEqual([-1, -1, 0, -1])
    press('End')
    expect(document.activeElement).toBe(icons()[2])
    press('ArrowRight')
    expect(document.activeElement).toBe(icons()[2])
    press('ArrowLeft')
    expect(document.activeElement).toBe(icons()[1])
    press('Home')
    expect(document.activeElement).toBe(all())
    // A button: Enter and Space press it, and no key of the line takes them.
    expect(press('Enter')).toBe(true)
    expect(icons().every((icon) => icon.tagName === 'BUTTON')).toBe(true)
  })

  it('a failed step has an icon of its own and says why without a click; the latest three, and a line for the others', () => {
    const steps = [step('1', 'terminal'), failed('2', 'terminal', 'Exit code 1'), step('3', 'terminal'), ...['4', '5', '6'].map((id) => failed(id, 'edit', `no ${id}`))]
    render(<Strip steps={steps} />)
    expect(icons().map((icon) => icon.dataset['failed'])).toEqual([undefined, 'true', undefined, 'true'])
    const errors = () => screen.queryAllByTestId('work-error').map((line) => line.textContent)
    expect(errors()).toEqual(['name 4no 4', 'name 5no 5', 'name 6no 6'])
    expect(screen.getByTestId('work-more-errors').textContent).toBe('1 more failed')
    fireEvent.click(screen.getAllByTestId('work-error')[1]!)
    // Its icon stands for the three edits: they open, and their errors are said there.
    expect(opened()).toEqual(['row 4', 'row 5', 'row 6'])
    expect(errors()).toEqual(['name 2Exit code 1'])
    fireEvent.click(all())
    expect(errors()).toEqual([])
  })

  it('a line too long for its width folds the old steps into +N at its start, which opens all of them', () => {
    wide(320)
    const kindsOf: StepKind[] = ['read', 'terminal']
    render(<Strip steps={Array.from({ length: 40 }, (_, at) => step(String(at), kindsOf[at % 2]!))} />)
    const more = screen.getByTestId('work-more')
    const shown = icons().length
    expect(more.textContent).toBe(`+${40 - shown}`)
    expect(icons().at(-1)!.getAttribute('aria-label')).toBe('name 39')
    const taken = moreWidth(40) + shown * groupWidth(1)
    expect(taken).toBeLessThanOrEqual(320)
    expect(taken + groupWidth(1)).toBeGreaterThan(320)
    fireEvent.click(more)
    expect(opened()).toHaveLength(40)
  })

  it('live: what goes on now stands beside the last icon in the same line, the time waits for the end', () => {
    const { rerender } = render(<Strip steps={[step('1', 'read'), step('2', 'terminal', { state: 'running', ms: null })]} ms={9000} now="Running the tests" />)
    expect(icons().map((icon) => icon.dataset['running'])).toEqual([undefined, 'true'])
    expect(icons()[1]!.parentElement!.parentElement).toBe(screen.getByTestId('work-now').parentElement)
    expect(screen.getByTestId('work-now').textContent).toBe('Running the tests')
    expect(screen.getByTestId('work-meta').textContent).toBe('2 steps')
    rerender(<Strip steps={[step('1', 'read'), step('2', 'terminal')]} ms={9000} now="Thinking…" coming="thinking" />)
    expect(screen.getByTestId('work-coming').dataset['kind']).toBe('thinking')
    rerender(<Strip steps={[step('1', 'read'), step('2', 'terminal')]} ms={9000} />)
    expect(screen.queryByTestId('work-now')).toBeNull()
    expect(screen.queryByTestId('work-coming')).toBeNull()
    expect(screen.getByTestId('work-meta').textContent).toBe('2 steps · 9 s')
  })
})

describe('the rules of the line', () => {
  it('names a kind for the tools of both Vendors, of another server and for any other', () => {
    expect(['Read', 'Write', 'fileChange', 'Bash', 'commandExecution', 'Grep', 'WebFetch', 'webSearch', 'imageView', 'Skill', 'mcp__docs__query', 'TodoWrite', 'constructor'].map(toolKind)).toEqual([
      'read',
      'edit',
      'edit',
      'terminal',
      'terminal',
      'search',
      'web',
      'web',
      'read',
      'skill',
      'mcp',
      'other',
      'other',
    ])
  })

  it('says a time in the words of the chat', () => {
    expect([null, 999, 1000, 59_400, 60_000, 80_000, 3_600_000, 3_900_000].map(workTime)).toEqual([null, null, '1 s', '59 s', '1 min', '1 min 20 s', '1 h', '1 h 5 min'])
  })

  it('always draws the latest icon, and never more than a glance takes in', () => {
    const groups = frameSteps(Array.from({ length: 60 }, (_, at) => step(String(at), at % 2 === 0 ? 'read' : 'edit')))
    expect(firstShown(groups, 0)).toBe(59)
    expect(firstShown(groups, null)).toBe(60 - MOST_ICONS)
    expect(firstShown(groups, 100_000)).toBe(60 - MOST_ICONS)
    expect(firstShown(groups.slice(0, 3), 3 * groupWidth(1))).toBe(0)
    expect(firstShown(groups.slice(0, 3), 3 * groupWidth(1) - 1)).toBeGreaterThan(0)
    expect(firstShown([], 100)).toBe(0)
  })
})

// A call and the hooks that ran for it (worfy-polish ticket 579).
describe('a call and its hooks in one frame', () => {
  /** The line in words: a frame in brackets. */
  const line = (steps: readonly WorkStep[]): string =>
    frameSteps(steps)
      .map((frame) => {
        const words = frame.groups.map((group) => group.steps.map(({ id }) => id).join('+') + (group.failed ? '!' : '')).join(' ')
        return frame.framed ? `[${words}]` : words
      })
      .join(' ')
  const width = (frames: readonly StepFrame[]): number => frames.reduce((sum, frame) => sum + frame.groups.reduce((all, group) => all + iconWidth(group, frame), 0), 0)
  const unframed = (steps: readonly WorkStep[]): number => groupSteps(steps).reduce((sum, group) => sum + groupWidth(group.steps.length), 0)

  it('the hooks before the call, the call, the hooks after it; a call without hooks and a hook of no call have no frame', () => {
    expect(line([step('a', 'edit'), pre('h1', 'a'), post('h2', 'a')])).toBe('[h1 a h2]')
    expect(line([step('t', 'thinking'), step('a', 'read'), step('b', 'edit'), pre('h', 'b'), step('s', 'hook'), step('c', 'terminal')])).toBe('t a [h b] s c')
  })

  it('like calls in a row share one frame with their hooks; a failed step keeps an icon of its own', () => {
    expect(line([step('a', 'edit'), pre('h1', 'a'), step('b', 'edit'), pre('h2', 'b'), step('c', 'edit'), post('h3', 'c')])).toBe('[h1+h2 a+b+c h3]')
    expect(line([step('a', 'edit'), pre('h1', 'a'), failed('b', 'edit', 'no'), pre('h2', 'b'), step('c', 'edit')])).toBe('[h1 a] [h2 b!] c')
    expect(line([step('a', 'edit'), pre('h1', 'a'), step('b', 'edit'), { ...pre('h2', 'b'), state: 'error' }])).toBe('[h1 h2! a+b]')
    // In the one icon for all hooks too: the failed one stands beside it, and says its error.
    const many = [step('a', 'edit'), pre('h1', 'a'), pre('h2', 'a'), post('h3', 'a'), { ...post('h4', 'a'), state: 'error' as const }]
    expect(line(many)).toBe('[a h1+h2+h3 h4!]')
    expect(line([step('a', 'edit'), pre('h1', 'a'), step('t', 'thinking'), step('b', 'edit'), pre('h2', 'b')])).toBe('[h1 a] t [h2 b]')
  })

  it('a call without a hook of its own is never in a frame: it stands beside the calls that have one', () => {
    const calls = [step('a', 'terminal'), step('b', 'terminal'), step('r', 'read')]
    const both = (hook: typeof pre, id: string) => hook(id, 'a', 'b')
    // Live: a hook is of both, nobody knows which. From a file: each names its call.
    expect(line([...calls, both(pre, 'h1'), both(pre, 'h2'), both(post, 'h3'), both(post, 'h4')])).toBe('[a+b h1+h2+h3+h4] r')
    expect(line([...calls, pre('h1', 'a'), pre('h2', 'b'), post('h3', 'a'), post('h4', 'b')])).toBe('[a+b h1+h2+h3+h4] r')
    expect(line([calls[2]!, calls[0]!, calls[1]!, pre('h1', 'a'), pre('h2', 'b'), post('h3', 'a'), post('h4', 'b')])).toBe('r [a+b h1+h2+h3+h4]')
    expect(line([step('a', 'terminal'), pre('h', 'a'), step('b', 'terminal')])).toBe('[h a] b')
    // What came between them by itself stands beside them too.
    expect(line([calls[0]!, calls[2]!, pre('h1', 'a'), pre('h2', 'r'), step('s', 'hook'), post('h3', 'a'), post('h4', 'r')])).toBe('[a r h1+h2+h3+h4] s')
  })

  it('a call without a hook right before a like call with one: the frame, at the price of one more icon in the line', () => {
    const steps = [step('a', 'terminal'), step('b', 'terminal'), step('c', 'terminal'), pre('h1', 'c'), post('h2', 'c')]
    expect(line(steps)).toBe('a+b [h1 c h2]')
    expect(line([step('a', 'terminal'), step('b', 'terminal'), pre('h1', 'b')])).toBe('a [h1 b]')
    // Made at once: the icon of its own is no reason to put the hooks after the call.
    expect(line([step('a', 'terminal'), step('b', 'terminal'), pre('h1', 'a'), post('h2', 'a')])).toBe('[h1 a h2] b')
    expect(width(frameSteps(steps)) - unframed(steps)).toBe(groupWidth(2) + groupWidth(1) + 2 * groupWidth(1, true) - groupWidth(3) - groupWidth(2))
    // +N counts these widths: what is drawn has its room, at any width, and the latest icon is always there.
    const long = frameSteps(Array.from({ length: 8 }, (_, at) => [step(`${at}a`, 'terminal'), step(`${at}b`, 'terminal'), pre(`${at}h`, `${at}b`), step(`${at}t`, 'thinking')]).flat())
    const icons = long.flatMap((frame) => frame.groups.map((group, at) => iconWidth(group, frame) + (frame.framed && at === frame.groups.length - 1 ? FRAME_WIDTH : 0)))
    const count = long.reduce((sum, { groups }) => sum + groups.reduce((all, group) => all + group.steps.length, 0), 0)
    for (let room = 100; room < 1000; room += 1) {
      const first = firstShown(long, room)
      const drawn = icons.slice(first).reduce((sum, each) => sum + each, 0) + (first === 0 ? 0 : moreWidth(count))
      expect(drawn).toBeLessThanOrEqual(room)
    }
  })

  it('a hook of one of several calls stands with all of them; not when something stands between them, or one is not in the line', () => {
    expect(line([step('a', 'terminal'), failed('b', 'terminal', 'no'), pre('h1', 'a', 'b'), pre('h2', 'a', 'b')])).toBe('[h1+h2 a b!]')
    expect(line([step('a', 'terminal'), step('r', 'read'), step('b', 'terminal'), pre('h1', 'a', 'b')])).toBe('a r b h1')
    expect(line([step('b', 'terminal'), pre('h1', 'a', 'b')])).toBe('b h1')
    expect(line([pre('h1', 'gone'), step('b', 'terminal')])).toBe('h1 b')
  })

  it('where hooks before and after would take more room than one icon for all, they are one icon after the calls', () => {
    expect(line([step('a', 'read'), step('b', 'terminal'), pre('h1', 'a'), pre('h2', 'b')])).toBe('[h1 a] [h2 b]')
    expect(line([step('a', 'read'), step('b', 'terminal'), pre('h1', 'a'), pre('h2', 'b'), post('h3', 'a'), post('h4', 'b')])).toBe('[a b h1+h2+h3+h4]')
    expect(line([step('a', 'edit'), pre('h1', 'a'), pre('h2', 'a'), post('h3', 'a')])).toBe('[a h1+h2+h3]')
  })

  it('the line is never longer than the same icons without frames, but for the borders and an icon of their own for calls with hooks, and holds each step once', () => {
    // Every line of five steps: calls of two kinds, one that failed, thinking, a hook of the last call or of the one before it.
    const letters = ['read', 'terminal', 'fail', 'think', 'pre', 'post', 'pre2', 'post2'] as const
    let lines: WorkStep[][] = [[]]
    for (let length = 0; length < 5; length += 1) {
      lines = lines.flatMap((steps) =>
        letters.flatMap((letter): WorkStep[][] => {
          const id = String(steps.length)
          const calls = steps.filter(({ kind }) => kind === 'read' || kind === 'terminal')
          const of = calls.at(letter.endsWith('2') ? -2 : -1)
          if (letter === 'read' || letter === 'terminal') return [[...steps, step(id, letter)]]
          if (letter === 'fail') return [[...steps, failed(id, 'read', 'no')]]
          if (letter === 'think') return [[...steps, step(id, 'thinking')]]
          return of === undefined ? [] : [[...steps, letter.startsWith('pre') ? pre(id, of.id) : post(id, of.id)]]
        }),
      )
    }
    const longer = lines.filter((steps) => {
      const owned = new Set(steps.flatMap(({ hookOf }) => hookOf?.calls ?? []))
      const own = new Set(steps.filter(({ id }) => owned.has(id)))
      return width(frameSteps(steps)) > groupSteps(steps, own).reduce((sum, group) => sum + groupWidth(group.steps.length), 0)
    })
    expect(longer.map(line)).toEqual([])
    const guessed = lines.filter((steps) => {
      const owned = new Set(steps.flatMap(({ hookOf }) => hookOf?.calls ?? []))
      return frameSteps(steps).some(({ framed, groups }) => framed && groups.some((group) => group.kind !== 'hook' && group.steps.some(({ id }) => !owned.has(id))))
    })
    expect(guessed.map(line)).toEqual([])
    const lost = lines.filter((steps) => frameSteps(steps).flatMap(({ groups }) => groups.flatMap((group) => group.steps.map(({ id }) => id))).sort().join() !== steps.map(({ id }) => id).join())
    expect(lost.map(line)).toEqual([])
    expect(lines.length).toBeGreaterThan(5000)
  })

  it('is drawn as a group with a name; an icon in it opens its own steps, and the arrows go through it', () => {
    render(<Strip steps={[step('1', 'read'), step('2', 'edit'), pre('3', '2'), post('4', '2')]} />)
    const frame = screen.getByRole('group', { name: 'name 2 with 2 hooks' })
    expect(screen.getAllByTestId('work-frame')).toEqual([frame])
    expect(Array.from(frame.children)).toEqual(icons().slice(1))
    expect(kinds()).toEqual(['read', 'hook', 'edit', 'hook'])
    fireEvent.click(icons()[1]!)
    expect(opened()).toEqual(['whole 3'])
    all().focus()
    for (let press = 0; press < 3; press += 1) fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(icons()[2])
    // Every step opened: in the order they came.
    fireEvent.click(all())
    expect(opened()).toEqual(['row 1', 'row 2', 'row 3', 'row 4'])
  })

  it('the icon of a running call keeps the focus when its hook comes', () => {
    const { rerender } = render(<Strip steps={[step('1', 'edit')]} />)
    icons()[0]!.focus()
    rerender(<Strip steps={[step('1', 'edit'), pre('2', '1')]} />)
    expect(document.activeElement).toBe(icons()[1])
    expect(icons()[1]!.dataset['kind']).toBe('edit')
  })

  it('the focus goes with its step into the icon that holds it now, and stays where the person took it', () => {
    const calls = [step('a', 'read'), step('b', 'terminal'), pre('h1', 'a'), pre('h2', 'b')]
    const joined = [...calls, post('h3', 'a'), post('h4', 'b')]
    const { rerender } = render(<Strip steps={calls} />)
    const second = icons()[2]!
    expect(second.getAttribute('aria-label')).toBe('name h2')
    second.focus()
    rerender(<Strip steps={joined} />)
    expect(kinds()).toEqual(['read', 'terminal', 'hook×4'])
    expect(document.activeElement).toBe(icons()[2])
    expect(icons()[2]!.tabIndex).toBe(0)
    cleanup()

    const other = render(<Strip steps={calls} />)
    icons()[2]!.focus()
    icons()[2]!.blur()
    other.rerender(<Strip steps={joined} />)
    expect(document.activeElement).toBe(document.body)
  })

  it('an icon that goes into +N with the focus gives it to +N', () => {
    wide(moreWidth(3) + 3 * groupWidth(1))
    const steps = [step('1', 'read'), step('2', 'edit'), step('3', 'web')]
    const { rerender } = render(<Strip steps={steps} />)
    icons()[0]!.focus()
    rerender(<Strip steps={[...steps, step('4', 'terminal'), step('5', 'read')]} />)
    expect(document.activeElement).toBe(screen.getByTestId('work-more'))
  })

  it('+N takes a frame whole, counts its hooks and knows its borders; the last frame, too long by itself, keeps its end', () => {
    const steps = Array.from({ length: 6 }, (_, at) => [step(`${at}`, at % 2 === 0 ? 'edit' : 'read'), pre(`${at}h`, `${at}`), post(`${at}p`, `${at}`)]).flat()
    const one = groupWidth(1) + 2 * groupWidth(1, true) + FRAME_WIDTH
    const frames = frameSteps(steps)
    expect(firstShown(frames, 6 * one)).toBe(0)
    expect(firstShown(frames, 6 * one - 1)).toBeGreaterThan(0)
    // Room for two frames and a part of the third.
    const room = moreWidth(18) + 2 * one + groupWidth(1, true) + FRAME_WIDTH
    expect(firstShown(frames, room)).toBe(12)
    expect(firstShown(frames, 0)).toBe(17)
    wide(room)
    render(<Strip steps={steps} />)
    expect(screen.getByTestId('work-more').textContent).toBe('+12')
    expect(screen.getAllByTestId('work-frame')).toHaveLength(2)
  })
})
