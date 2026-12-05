// The Context Map (src/renderer/session/ContextMap.tsx, worfy-agent-activity ticket 08): the
// ring of the context meter opens a popover of the kit with what the window is made of, by the breakdown
// of the last `context` event (ticket 07). Variant A of the prototype: the total on top, a thin bar over
// the whole window, the list of parts with their colour, name, tokens and share, the free space last.
// A Session without a breakdown (Codex) gets a line that says so, with the total and the window. main is
// replaced by a bridge that delivers the events.
//
// The seven colours of the parts are tokens of tokens.css in both themes, each bound to its part: the
// last block reads the stylesheet as shipped.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, ContextBreakdown, ContextUsage } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const handlers = new Map<string, (payload: unknown) => void>()

beforeEach(() => {
  vi.resetModules()
  handlers.clear()
  const bridge = {
    invoke: () => Promise.resolve({ ok: false, error: 'not in this test' }),
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, handler)
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const emit = (event: AgentEvent) => act(() => handlers.get('agent.event')?.({ sessionId: 's', event }))

/** Seven parts, largest first by chance: 96.9K used in all. */
const breakdown = (): ContextBreakdown => ({
  parts: [
    {
      part: 'messages',
      name: 'Messages',
      tokens: 60_500,
      items: [
        { name: 'Tool results', tokens: 41_200 },
        { name: 'Assistant messages', tokens: 19_300 },
      ],
    },
    { part: 'system_tools', name: 'System tools', tokens: 12_400, items: [{ name: 'Bash', tokens: 2_900 }] },
    {
      part: 'memory_files',
      name: 'Memory files',
      tokens: 9_700,
      items: [
        { name: '/memory/MEMORY.md', tokens: 6_800 },
        { name: '/project/CLAUDE.md', tokens: 2_900 },
      ],
    },
    {
      part: 'mcp_tools',
      name: 'MCP tools',
      tokens: 8_900,
      items: [{ name: 'github', tokens: 8_900, items: [{ name: 'create_issue', tokens: 5_000 }, { name: 'list_prs', tokens: 3_900 }] }],
    },
    { part: 'system_prompt', name: 'System prompt', tokens: 3_000, items: [] },
    { part: 'skills', name: 'Skills', tokens: 1_500, items: [{ name: 'tdd', tokens: 1_500 }] },
    { part: 'custom_agents', name: 'Custom agents', tokens: 900, items: [{ name: 'reviewer', tokens: 900 }] },
  ],
  // Claude Code's own free row: not quite the threshold less what is used, which the ring and the Map count by.
  freeTokens: 69_000,
})

const usage = (change: Partial<ContextUsage> = {}): ContextUsage => ({
  percentage: 48,
  totalTokens: 96_900,
  windowTokens: 200_000,
  autoCompactThreshold: 167_000,
  autoCompactEnabled: true,
  breakdown: breakdown(),
  ...change,
})

/** What a Codex Session reports: the total and the window, no threshold, no breakdown. */
const codex = (): ContextUsage => ({ percentage: 8, totalTokens: 16_700, windowTokens: 200_000, autoCompactThreshold: null, autoCompactEnabled: false })

async function mount() {
  const { default: ContextMeter } = await import('../../src/renderer/session/composer/ContextMeter')
  return render(<ContextMeter sessionId="s" busy={false} text="" setText={() => undefined} />)
}

/** A pointer press as a browser sends it (test/unit/kit-popover.test.tsx). */
function press(element: Element): void {
  fireEvent.pointerDown(element, { button: 0, pointerType: 'mouse' })
  fireEvent.mouseDown(element, { button: 0 })
  fireEvent.pointerUp(element, { button: 0, pointerType: 'mouse' })
  fireEvent.mouseUp(element, { button: 0 })
  fireEvent.click(element, { button: 0 })
}

/** Lets Base UI's effects and timers run. */
const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

const ring = () => screen.getByRole('button', { name: /^Context Map/ })

async function openMap(): Promise<HTMLElement> {
  press(ring())
  await flush()
  return screen.getByRole('dialog', { name: 'Context Map' })
}

const rows = (map: HTMLElement) => within(map).getAllByTestId('context-map-row')
const rowOf = (map: HTMLElement, name: string): HTMLElement => {
  const found = rows(map).find((row) => row.querySelector('.w-context-map__name')?.textContent === name)
  if (found === undefined) throw new Error(`no row "${name}"`)
  return found
}
const cells = (row: HTMLElement) => ({
  name: row.querySelector('.w-context-map__name')?.textContent,
  tokens: row.querySelector('.w-context-map__tokens')?.textContent,
  share: row.querySelector('.w-context-map__share')?.textContent,
})
const swatchOf = (row: HTMLElement) => (row.querySelector('.w-context-map__swatch') as HTMLElement | null)?.style.background
const segmentOf = (map: HTMLElement, part: string) => (map.querySelector(`.w-context-map__bar [data-part="${part}"]`) as HTMLElement | null)?.style.background

describe('the Context Map', () => {
  it('opens from the ring with a click: the total, the bar over the window and the parts with name, tokens and share', async () => {
    await mount()
    emit({ type: 'context', usage: usage() })
    expect(ring().getAttribute('aria-expanded')).toBe('false')
    const map = await openMap()
    expect(ring().getAttribute('aria-expanded')).toBe('true')

    // The total: used, left before autocompact, the share of the threshold the ring shows, the window.
    expect(within(map).getByTestId('context-map-total').textContent).toBe('96.9K used · 70.1K left before autocompact · 58% · window 200K')

    // The bar: the parts in their order, the free space before autocompact, the hatched autocompact
    // room, the mark of the threshold; no text on it.
    const bar = within(map).getByTestId('context-map-bar')
    expect([...bar.querySelectorAll('[data-part]')].map((segment) => segment.getAttribute('data-part'))).toEqual([
      'messages',
      'system_tools',
      'memory_files',
      'mcp_tools',
      'system_prompt',
      'skills',
      'custom_agents',
      'free',
      'buffer',
    ])
    expect((bar.querySelector('[data-part="messages"]') as HTMLElement).style.flexGrow).toBe('60500')
    expect((bar.querySelector('[data-part="free"]') as HTMLElement).style.flexGrow).toBe('70100')
    expect((bar.querySelector('[data-part="buffer"]') as HTMLElement).style.flexGrow).toBe('33000')
    expect((within(map).getByTestId('context-map-threshold') as HTMLElement).style.left).toBe('83.5%')
    expect(bar.textContent).toBe('')

    // The list: every part with its text name, its tokens and its share of what is used; the free space last.
    expect(rows(map).map(cells)).toEqual([
      { name: 'Messages', tokens: '60.5K', share: '62%' },
      { name: 'System tools', tokens: '12.4K', share: '13%' },
      { name: 'Memory files', tokens: '9.7K', share: '10%' },
      { name: 'MCP tools', tokens: '8.9K', share: '9%' },
      { name: 'System prompt', tokens: '3K', share: '3%' },
      { name: 'Skills', tokens: '1.5K', share: '2%' },
      { name: 'Custom agents', tokens: '900', share: '1%' },
      { name: 'Free before autocompact', tokens: '70.1K', share: '' },
    ])
    expect(rows(map).at(-1)?.dataset.part).toBe('free')
    expect(within(map).getByTestId('context-map-updated').textContent).toMatch(/^Updated after the last answer/)
  })

  it('opens from the keyboard: the ring is a native button in the tab order, which Enter and Space press', async () => {
    await mount()
    emit({ type: 'context', usage: usage() })
    // A native <button>: the browser turns Enter and Space into its click (test/e2e/context-meter.spec.ts presses Enter).
    expect(ring().tagName).toBe('BUTTON')
    expect(ring().getAttribute('type')).toBe('button')
    expect(ring().tabIndex).toBe(0)
    expect(ring().getAttribute('aria-haspopup')).toBe('dialog')
    // Its name keeps what the meter says.
    expect(ring().getAttribute('aria-label')).toBe('Context Map · 58% · 96.9K / 200K tokens · autocompact at 167K')
  })

  it('opens a row into its files and tools; a part without items is no button', async () => {
    await mount()
    emit({ type: 'context', usage: usage() })
    const map = await openMap()
    const memory = within(rowOf(map, 'Memory files')).getByRole('button', { name: 'Memory files' })
    expect(memory.getAttribute('aria-expanded')).toBe('false')
    expect(within(map).queryByText('/memory/MEMORY.md')).toBeNull()
    fireEvent.click(memory)
    expect(memory.getAttribute('aria-expanded')).toBe('true')
    const items = within(rowOf(map, 'Memory files')).getByTestId('context-map-items')
    expect(memory.getAttribute('aria-controls')).toBe(items.id)
    expect([...items.querySelectorAll(':scope > li')].map((item) => item.textContent)).toEqual(['/memory/MEMORY.md6.8K', '/project/CLAUDE.md2.9K'])

    // An MCP server opens with its tools under it.
    fireEvent.click(within(rowOf(map, 'MCP tools')).getByRole('button', { name: 'MCP tools' }))
    const server = within(within(rowOf(map, 'MCP tools')).getByTestId('context-map-items')).getByText('github').closest('li') as HTMLElement
    expect([...server.querySelectorAll('ul li')].map((tool) => tool.textContent)).toEqual(['create_issue5K', 'list_prs3.9K'])

    // Closed again.
    fireEvent.click(memory)
    expect(memory.getAttribute('aria-expanded')).toBe('false')
    expect(within(map).queryByText('/memory/MEMORY.md')).toBeNull()

    expect(within(rowOf(map, 'System prompt')).queryByRole('button')).toBeNull()
  })

  it('gives a part its own colour wherever its size puts it', async () => {
    await mount()
    emit({ type: 'context', usage: usage() })
    let map = await openMap()
    expect(swatchOf(rowOf(map, 'Messages'))).toBe('var(--context-messages)')
    expect(swatchOf(rowOf(map, 'Skills'))).toBe('var(--context-skills)')
    expect(segmentOf(map, 'skills')).toBe('var(--context-skills)')

    // Skills now the largest part, Messages the smallest: the colours stay with them.
    const swapped = breakdown()
    swapped.parts = swapped.parts.map((part) => (part.part === 'skills' ? { ...part, tokens: 80_000 } : part.part === 'messages' ? { ...part, tokens: 500 } : part))
    emit({ type: 'context', usage: usage({ breakdown: swapped }) })
    map = screen.getByRole('dialog', { name: 'Context Map' })
    expect(swatchOf(rowOf(map, 'Skills'))).toBe('var(--context-skills)')
    expect(segmentOf(map, 'skills')).toBe('var(--context-skills)')
    expect(swatchOf(rowOf(map, 'Messages'))).toBe('var(--context-messages)')
    expect(segmentOf(map, 'messages')).toBe('var(--context-messages)')

    const colours = ['messages', 'system_tools', 'memory_files', 'mcp_tools', 'system_prompt', 'skills', 'custom_agents'].map((part) => segmentOf(map, part))
    expect(colours).toEqual([
      'var(--context-messages)',
      'var(--context-system-tools)',
      'var(--context-memory-files)',
      'var(--context-mcp-tools)',
      'var(--context-system-prompt)',
      'var(--context-skills)',
      'var(--context-custom-agents)',
    ])
  })

  it('names a part worfy does not know by Claude Code’s name, in a neutral colour', async () => {
    await mount()
    const withOther = breakdown()
    withOther.parts.push({ part: 'other', name: 'MCP server instructions', tokens: 400, items: [] })
    emit({ type: 'context', usage: usage({ breakdown: withOther }) })
    const map = await openMap()
    expect(cells(rowOf(map, 'MCP server instructions'))).toEqual({ name: 'MCP server instructions', tokens: '400', share: '0%' })
    expect(swatchOf(rowOf(map, 'MCP server instructions'))).toBe('var(--text-muted)')
  })

  it('says a Codex Session has no breakdown, and shows the total and the window', async () => {
    await mount()
    emit({ type: 'context', usage: codex() })
    const map = await openMap()
    expect(within(map).getByTestId('context-map-total').textContent).toBe('16.7K used · 8% · window 200K')
    expect(within(map).getByTestId('context-map-none').textContent).toBe('No breakdown: this Session’s agent reports only the total.')
    expect(within(map).queryByTestId('context-map-bar')).toBeNull()
    expect(within(map).queryAllByTestId('context-map-row')).toEqual([])
  })

  it('without autocompact: the free space of the window, no hatched room and no mark', async () => {
    await mount()
    emit({ type: 'context', usage: usage({ autoCompactEnabled: false, autoCompactThreshold: null }) })
    const map = await openMap()
    expect(within(map).getByTestId('context-map-total').textContent).toBe('96.9K used · 48% · window 200K')
    expect(cells(rows(map).at(-1) as HTMLElement)).toEqual({ name: 'Free', tokens: '69K', share: '' })
    expect(within(map).getByTestId('context-map-bar').querySelector('[data-part="buffer"]')).toBeNull()
    expect(within(map).queryByTestId('context-map-threshold')).toBeNull()
  })

  it('autocompact off with a threshold sent: no "left", no hatched room, no mark, as the ring ignores it too', async () => {
    await mount()
    emit({ type: 'context', usage: usage({ autoCompactEnabled: false, autoCompactThreshold: 167_000 }) })
    const map = await openMap()
    expect(within(map).getByTestId('context-map-total').textContent).toBe('96.9K used · 48% · window 200K')
    expect(cells(rows(map).at(-1) as HTMLElement)).toEqual({ name: 'Free', tokens: '69K', share: '' })
    expect(within(map).getByTestId('context-map-bar').querySelector('[data-part="buffer"]')).toBeNull()
    expect(within(map).queryByTestId('context-map-threshold')).toBeNull()
  })

  it('without a threshold and without Claude Code’s free row: the rest of the window is free', async () => {
    await mount()
    emit({ type: 'context', usage: usage({ autoCompactEnabled: false, autoCompactThreshold: null, breakdown: { ...breakdown(), freeTokens: null } }) })
    const map = await openMap()
    expect(cells(rows(map).at(-1) as HTMLElement)).toEqual({ name: 'Free', tokens: '103.1K', share: '' })
    expect((within(map).getByTestId('context-map-bar').querySelector('[data-part="free"]') as HTMLElement).style.flexGrow).toBe('103100')
  })

  it('past the threshold: nothing left, and the hatched room only up to the end of the window', async () => {
    await mount()
    const past = breakdown()
    past.parts = past.parts.map((part) => (part.part === 'messages' ? { ...part, tokens: 143_600 } : part))
    emit({ type: 'context', usage: usage({ totalTokens: 180_000, percentage: 90, breakdown: past }) })
    const map = await openMap()
    expect(within(map).getByTestId('context-map-total').textContent).toBe('180K used · 0 left before autocompact · 100% · window 200K')
    expect(cells(rows(map).at(-1) as HTMLElement)).toEqual({ name: 'Free before autocompact', tokens: '0', share: '' })
    // 180K used of a 200K window: 20K of it is left for the room autocompact keeps, not 33K.
    expect((within(map).getByTestId('context-map-bar').querySelector('[data-part="buffer"]') as HTMLElement).style.flexGrow).toBe('20000')
  })

  it('leaves out a part with no tokens, as Claude Code’s renderers do', async () => {
    await mount()
    const empty = breakdown()
    empty.parts = empty.parts.map((part) => (part.part === 'custom_agents' ? { ...part, tokens: 0, items: [] } : part))
    emit({ type: 'context', usage: usage({ breakdown: empty }) })
    const map = await openMap()
    expect(rows(map).map((row) => row.dataset.part)).not.toContain('custom_agents')
    expect(within(map).getByTestId('context-map-bar').querySelector('[data-part="custom_agents"]')).toBeNull()
    expect(rows(map)).toHaveLength(7)
  })

  it('hides the bar from assistive technology, the threshold label with it: the list says the same in words', async () => {
    await mount()
    emit({ type: 'context', usage: usage() })
    const map = await openMap()
    const track = within(map).getByTestId('context-map-bar').parentElement as HTMLElement
    expect(track.getAttribute('aria-hidden')).toBe('true')
    expect(track.contains(within(map).getByTestId('context-map-threshold'))).toBe(true)
    expect(track.textContent).toBe('Autocompact at 167K')
  })

  it('shows the new state after a compaction', async () => {
    await mount()
    emit({ type: 'context', usage: usage() })
    const map = await openMap()
    const after = breakdown()
    after.parts = after.parts.map((part) => (part.part === 'messages' ? { ...part, tokens: 4_000, items: [{ name: 'User messages', tokens: 4_000 }] } : part))
    after.freeTokens = 125_000
    emit({ type: 'context', usage: usage({ totalTokens: 40_400, percentage: 20, breakdown: after }) })
    expect(within(map).getByTestId('context-map-total').textContent).toBe('40.4K used · 126.6K left before autocompact · 24% · window 200K')
    expect(cells(rowOf(map, 'Messages'))).toEqual({ name: 'Messages', tokens: '4K', share: '10%' })
  })

  it('has nothing to open before the first report', async () => {
    await mount()
    expect(screen.queryByRole('button', { name: /^Context Map/ })).toBeNull()
    expect(screen.getByTestId('context-meter-value').textContent).toBe('no data')
  })
})

// The colours of the parts: seven tokens of tokens.css, in the light set and in the dark one, the
// palette of the prototype (docs/product/affectui/prototype-agent-activity.html, `--s1`…`--s7`).
describe('the colour tokens of the context parts', () => {
  const css = readFileSync(join(import.meta.dirname, '../../src/renderer/theme/tokens.css'), 'utf8')

  /** The declarations of the block that starts at `marker`. */
  function block(marker: string): Map<string, string> {
    const start = css.indexOf(marker)
    const open = css.indexOf('{', start + marker.length - 1)
    let depth = 0
    let end = open
    for (let index = open; index < css.length; index += 1) {
      if (css[index] === '{') depth += 1
      if (css[index] === '}' && --depth === 0) {
        end = index
        break
      }
    }
    return new Map([...css.slice(open + 1, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name ?? '', (value ?? '').trim()]))
  }

  const light = block(':root {')
  const dark = block('@media (prefers-color-scheme: dark)')

  it('has the seven, in the order of the parts, in both themes', () => {
    const names = ['messages', 'system-tools', 'memory-files', 'mcp-tools', 'system-prompt', 'skills', 'custom-agents'].map((part) => `--context-${part}`)
    expect(names.map((name) => light.get(name))).toEqual(['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2'])
    expect(names.map((name) => dark.get(name))).toEqual(['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'])
  })
})
