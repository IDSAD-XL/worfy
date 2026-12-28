// Settings → Claude memory (src/renderer/settings/ClaudeMemorySection.tsx over src/renderer/claude-memory/
// ClaudeMemoryPanel.tsx; worfy-memory ticket 04, spec Seam 3 and stories 1–5, 8–11 and 22), modelled on the tests of
// Settings → Assistant → Memory (settings-assistant.test.tsx): the real renderer IPC client over a fake preload of this
// Machine. The list by repository, the search, the filter by type, the Session that wrote an entry and its click, the
// whole text, the index against its limits with the warning near and past them, and the folder with Show in Finder.
// What main reads is checked in claude-memory.test.ts and claude-memory-ipc.test.ts.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ClaudeMemoryEntryView, ClaudeMemoryRepoView } from '../../src/shared/ipc/claude-memory'

const PROJECT = 'p-shop'
const SESSION = '0a1b2c3d-0000-4000-8000-000000000001'

const entry = (over: Partial<ClaudeMemoryEntryView>): ClaudeMemoryEntryView => ({
  file: 'a.md',
  name: 'a',
  description: null,
  type: null,
  originSessionId: null,
  modified: null,
  mtimeMs: Date.UTC(2026, 10, 30, 10, 0),
  size: 22,
  locked: null,
  inIndex: true,
  text: '---\nname: a\n---\nBody\n',
  truncated: false,
  ...over,
})

const index = (lines: number, chars: number) => ({ lines, chars, overLines: lines > 200, overChars: chars > 25_000, truncated: false })

const app = (over: Partial<ClaudeMemoryRepoView> = {}): ClaudeMemoryRepoView => ({
  name: 'app',
  root: '/repos/shop/app',
  dir: '/home/.claude/projects/-repos-shop-app/memory',
  source: 'default',
  readOnly: null,
  exists: true,
  index: index(3, 120),
  entries: [
    entry({ file: 'ci-cost.md', name: 'ci-cost', description: 'Standard runners are free', type: 'reference', originSessionId: SESSION, modified: '2026-11-29T08:00:00.000Z', text: '---\nname: ci-cost\n---\nThe repository is public since October.\n' }),
    entry({ file: 'short-reports.md', name: 'short-reports', description: 'The owner wants short reports', type: 'feedback', text: '---\nname: short-reports\n---\nKeep every report under twenty lines.\n' }),
    entry({ file: 'owner.md', name: 'owner', description: 'Who the owner is', type: 'user', inIndex: false }),
  ],
  ...over,
})

const api = (over: Partial<ClaudeMemoryRepoView> = {}): ClaudeMemoryRepoView => ({
  name: 'api',
  root: '/repos/shop/api',
  dir: '/home/.claude/projects/-repos-shop-api/memory',
  source: 'default',
  readOnly: null,
  exists: true,
  index: index(1, 30),
  entries: [entry({ file: 'deploy.md', name: 'deploy', description: 'Deploys go through the queue', type: 'project', text: '---\nname: deploy\n---\nNever deploy on Friday.\n' })],
  ...over,
})

interface Main {
  calls: { channel: string; input: unknown }[]
  repos: ClaudeMemoryRepoView[]
  reveal: { ok: true; value: { path: string } } | { ok: false; error: string }
}

function preload(repos: ClaudeMemoryRepoView[]): Main {
  const main: Main = { calls: [], repos, reveal: { ok: true, value: { path: repos[0]?.dir ?? '' } } }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      main.calls.push({ channel, input })
      if (channel === 'claudeMemory.read') return Promise.resolve({ ok: true, value: { repos: main.repos } } as never)
      if (channel === 'claudeMemory.reveal') return Promise.resolve(main.reveal as never)
      if (channel === 'projects.list') return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'shop', path: '/repos/shop', branch: 'main' }], activeId: PROJECT, revision: 1 } } as never)
      return Promise.resolve({ ok: true, value: {} } as never)
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return main
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount(repos: ClaudeMemoryRepoView[] = [app(), api()]) {
  const main = preload(repos)
  const { ClaudeMemoryPanel } = await import('../../src/renderer/claude-memory/ClaudeMemoryPanel')
  const navigation = await import('../../src/renderer/session/navigation')
  const opened = vi.fn()
  render(<ClaudeMemoryPanel projectId={PROJECT} onSessionOpened={opened} />)
  await screen.findAllByTestId('claude-memory-repo')
  const sent = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)
  return { main, sent, opened, navigation }
}

const repo = (name: string): HTMLElement => screen.getAllByTestId('claude-memory-repo').find((each) => each.dataset.repo === name)!
const files = (name: string): string[] => within(repo(name)).queryAllByTestId('claude-memory-entry').map((each) => each.dataset.file!)

describe('Settings → Claude memory: the section', () => {
  it('is «Claude memory», in Agents, right after Assistant', async () => {
    const section = await import('../../src/renderer/settings/ClaudeMemorySection')
    const assistant = await import('../../src/renderer/settings/AssistantSection')
    const { settingsSections } = await import('../../src/renderer/settings/sections')
    expect(section).toMatchObject({ title: 'Claude memory', group: 'Agents' })
    const titles = settingsSections.map((each) => each.title)
    expect(titles.indexOf('Claude memory')).toBe(titles.indexOf('Assistant') + 1)
    expect(section.order).toBeGreaterThan(assistant.order)
  })

  it('shows the panel of the window’s active Project, read from main by that Project', async () => {
    const main = preload([app()])
    const { default: ClaudeMemorySection } = await import('../../src/renderer/settings/ClaudeMemorySection')
    render(<ClaudeMemorySection />)
    await screen.findAllByTestId('claude-memory-repo')
    expect(main.calls.filter((call) => call.channel === 'claudeMemory.read').map((call) => call.input)).toEqual([{ projectId: PROJECT }])
  })
})

describe('Settings → Claude memory: the list', () => {
  it('groups the entries by repository: a Project of two shows each one’s memory apart', async () => {
    const { sent } = await mount()
    expect(sent('claudeMemory.read')).toEqual([{ projectId: PROJECT }])
    expect(screen.getAllByTestId('claude-memory-repo').map((each) => each.dataset.repo)).toEqual(['app', 'api'])
    expect(files('app')).toEqual(['ci-cost.md', 'short-reports.md', 'owner.md'])
    expect(files('api')).toEqual(['deploy.md'])
    expect(within(repo('app')).getByRole('heading').textContent).toBe('app')
  })

  it('shows each entry’s type, the Session that wrote it and when; an entry without one says so', async () => {
    await mount()
    const ci = within(repo('app')).getAllByTestId('claude-memory-entry')[0]!
    expect(within(ci).getByTestId('claude-memory-type').textContent).toBe('reference')
    const by = within(ci).getByTestId('claude-memory-by').textContent!
    expect(by).toContain(`Session ${SESSION.slice(0, 8)}`)
    expect(by).toContain(new Date('2026-11-29T08:00:00.000Z').toLocaleString())
    const owner = within(repo('app')).getAllByTestId('claude-memory-entry')[2]!
    expect(within(owner).getByTestId('claude-memory-by').textContent).toContain('Written by an unknown Session')
    expect(within(owner).getByTestId('claude-memory-by').textContent).toContain(new Date(Date.UTC(2026, 10, 30, 10, 0)).toLocaleString())
    expect(owner.textContent).toContain('not in the index')
  })

  it('a click on the Session opens it in the Session view of the Project, and the window is told', async () => {
    const { opened, navigation } = await mount()
    const ci = within(repo('app')).getAllByTestId('claude-memory-entry')[0]!
    fireEvent.click(within(ci).getByRole('button', { name: `Session ${SESSION.slice(0, 8)}` }))
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'session', opened: { [PROJECT]: { nodeId: `session:${SESSION}`, projectId: PROJECT, external: { sessionId: SESSION } } } })
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('a click on an entry shows its whole text, without leaving worfy; a cut file says so', async () => {
    await mount([app({ entries: [entry({ file: 'big.md', name: 'big', text: 'The beginning of a long file', truncated: true }), entry({ file: 'b.md', name: 'b', text: 'Line one.\nLine two.\n' })] })])
    expect(screen.queryByTestId('claude-memory-text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'b' }))
    expect(screen.getByTestId('claude-memory-text').textContent).toContain('Line one.\nLine two.')
    fireEvent.click(screen.getByRole('button', { name: 'big' }))
    const texts = screen.getAllByTestId('claude-memory-text')
    expect(texts.some((each) => each.textContent!.includes('over 256 KB'))).toBe(true)
  })
})

describe('Settings → Claude memory: search and type', () => {
  it('finds an entry by a word of its name, its description or its text, in every repository; case does not count', async () => {
    await mount()
    const search = screen.getByRole('searchbox', { name: 'Search Claude memory' })
    fireEvent.change(search, { target: { value: 'FRIDAY' } })
    expect(files('api')).toEqual(['deploy.md'])
    expect(files('app')).toEqual([])
    expect(within(repo('app')).getByTestId('claude-memory-none').textContent).toBe('No entries match.')
    fireEvent.change(search, { target: { value: 'runners' } })
    expect(files('app')).toEqual(['ci-cost.md'])
    fireEvent.change(search, { target: { value: 'short-rep' } })
    expect(files('app')).toEqual(['short-reports.md'])
    fireEvent.change(search, { target: { value: '' } })
    expect(files('app')).toHaveLength(3)
  })

  it('filters by type: user, feedback, project, reference; All and a second click show every type again', async () => {
    await mount()
    const types = screen.getByRole('group', { name: 'Type' })
    expect(within(types).getAllByRole('button').map((each) => each.textContent)).toEqual(['All', 'user', 'feedback', 'project', 'reference'])
    fireEvent.click(within(types).getByRole('button', { name: 'feedback' }))
    expect(files('app')).toEqual(['short-reports.md'])
    expect(files('api')).toEqual([])
    fireEvent.click(within(types).getByRole('button', { name: 'project' }))
    expect(files('api')).toEqual(['deploy.md'])
    expect(files('app')).toEqual([])
    fireEvent.click(within(types).getByRole('button', { name: 'project' }))
    expect(files('app')).toHaveLength(3)
    fireEvent.click(within(types).getByRole('button', { name: 'user' }))
    fireEvent.click(within(types).getByRole('button', { name: 'All' }))
    expect(within(types).getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
    expect(files('app')).toHaveLength(3)
  })

  it('search and type together', async () => {
    await mount()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search Claude memory' }), { target: { value: 'owner' } })
    expect(files('app')).toEqual(['short-reports.md', 'owner.md'])
    fireEvent.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'user' }))
    expect(files('app')).toEqual(['owner.md'])
  })
})

describe('Settings → Claude memory: the index against its limits', () => {
  it('shows lines and characters against 200 and 25 000, with no warning far from them', async () => {
    await mount([app({ index: index(107, 9_876) })])
    expect(screen.getByTestId('claude-memory-index').textContent).toBe('Index: 107 of 200 lines · 9 876 of 25 000 characters')
    expect(screen.queryByTestId('claude-memory-index-warning')).toBeNull()
  })

  it.each([
    ['lines near the limit', index(165, 9_000), 'near'],
    ['characters near the limit', index(40, 21_000), 'near'],
    ['lines over the limit', index(201, 9_000), 'over'],
    ['characters over the limit', index(40, 25_001), 'over'],
  ])('warns for %s', async (_case, size, level) => {
    await mount([app({ index: size })])
    const warning = await screen.findByTestId('claude-memory-index-warning')
    expect(warning.dataset.level).toBe(level)
    expect(warning.textContent).toContain(level === 'over' ? 'over the limit' : 'close to the limit')
  })

  it('a Cyrillic index is measured in characters, not bytes: 12 000 letters (24 000 bytes) give no warning', async () => {
    // Main measures the index (claude-memory.test.ts); this is the size it gives for 12 000 Cyrillic letters.
    const letters = 'ж'.repeat(12_000)
    expect(Buffer.byteLength(letters, 'utf8')).toBe(24_000)
    await mount([app({ index: index(1, letters.length) })])
    expect(screen.getByTestId('claude-memory-index').textContent).toContain('12 000 of 25 000 characters')
    expect(screen.queryByTestId('claude-memory-index-warning')).toBeNull()
  })

  it('a repository without an index or without a memory folder says so', async () => {
    await mount([app({ index: null }), api({ exists: false, index: null, entries: [] })])
    expect(within(repo('app')).getByText('No index (MEMORY.md) yet.')).toBeTruthy()
    expect(repo('api').textContent).toContain('No Claude memory here yet')
  })

  it('an index that cannot be read says so with the reason, and no entry is called missing from it (worfy-polish ticket 586)', async () => {
    await mount([app({ index: null, indexUnreadable: 'EACCES', entries: [entry({ inIndex: false })] }), api()])
    expect(within(repo('app')).getByRole('alert').textContent).toBe('The index (MEMORY.md) could not be read (EACCES).')
    expect(repo('app').textContent).not.toMatch(/No index|not in the index/)
    expect(within(repo('app')).getAllByTestId('claude-memory-entry')).toHaveLength(1)
  })
})

describe('Settings → Claude memory: the folder', () => {
  it('a folder that cannot be read says so with the reason, and still shows in Finder (worfy-polish ticket 548)', async () => {
    await mount([app({ unreadable: 'EACCES', index: null, entries: [] }), api()])
    expect(within(repo('app')).getByRole('alert').textContent).toBe('The memory folder could not be read (EACCES).')
    expect(repo('app').textContent).not.toMatch(/No Claude memory here yet|No entries|No index/)
    expect(within(repo('app')).getByRole<HTMLButtonElement>('button', { name: /^Show in (Finder|Explorer)$/ }).disabled).toBe(false)
    expect(within(repo('api')).queryByRole('alert')).toBeNull()
  })

  it('shows where the folder is, and Show in Finder asks main for that repository of the Project', async () => {
    const { sent } = await mount()
    expect(within(repo('api')).getByTestId('claude-memory-folder').textContent).toBe('/home/.claude/projects/-repos-shop-api/memory')
    fireEvent.click(within(repo('api')).getByRole('button', { name: /^Show in (Finder|Explorer)$/ }))
    await waitFor(() => expect(sent('claudeMemory.reveal')).toEqual([{ projectId: PROJECT, root: '/repos/shop/api' }]))
  })

  it('a folder that does not exist yet cannot be opened; a refusal of main is shown', async () => {
    const { main } = await mount([app(), api({ exists: false, index: null, entries: [] })])
    expect((within(repo('api')).getByRole('button', { name: /^Show in (Finder|Explorer)$/ }) as HTMLButtonElement).disabled).toBe(true)
    main.reveal = { ok: false, error: 'claudeMemory.reveal: Failed to open path' }
    fireEvent.click(within(repo('app')).getByRole('button', { name: /^Show in (Finder|Explorer)$/ }))
    expect((await within(repo('app')).findByRole('alert')).textContent).toContain('Failed to open path')
  })

  it('Reload reads the memory again', async () => {
    const { main, sent } = await mount()
    main.repos = [app({ entries: [] })]
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(sent('claudeMemory.read')).toHaveLength(2))
    await waitFor(() => expect(files('app')).toEqual([]))
  })
})
