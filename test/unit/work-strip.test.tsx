// The line of icons on its own (src/renderer/work-strip/, worfy-polish ticket 559): it is drawn from plain steps, with no
// Session, no store and no transcript around it, for any chat to take. What a step looks like opened is the caller's.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { firstShown, groupSteps, groupWidth, moreWidth, MOST_ICONS, toolKind, workTime, type StepKind, type WorkStep } from '../../src/renderer/work-strip/steps'
import { WorkStrip, type OpenSteps, type WorkStripProps } from '../../src/renderer/work-strip/WorkStrip'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const step = (id: string, kind: StepKind, more: Partial<WorkStep> = {}): WorkStep => ({ id, kind, name: `name ${id}`, detail: `argument ${id}`, state: 'done', ms: 2000, draw: (alone) => <p>{`${alone ? 'whole' : 'row'} ${id}`}</p>, ...more })
const failed = (id: string, kind: StepKind, error: string): WorkStep => step(id, kind, { state: 'error', error })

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
    expect(icons()[1]!.parentElement).toBe(screen.getByTestId('work-now').parentElement)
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
    const groups = groupSteps(Array.from({ length: 60 }, (_, at) => step(String(at), at % 2 === 0 ? 'read' : 'edit')))
    expect(firstShown(groups, 0)).toBe(59)
    expect(firstShown(groups, null)).toBe(60 - MOST_ICONS)
    expect(firstShown(groups, 100_000)).toBe(60 - MOST_ICONS)
    expect(firstShown(groups.slice(0, 3), 3 * groupWidth(1))).toBe(0)
    expect(firstShown(groups.slice(0, 3), 3 * groupWidth(1) - 1)).toBeGreaterThan(0)
    expect(firstShown([], 100)).toBe(0)
  })
})
