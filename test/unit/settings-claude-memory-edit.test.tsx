// Editing and deleting an entry in Settings → Claude memory (src/renderer/claude-memory/EntryActions.tsx and drafts.ts
// in ClaudeMemoryPanel.tsx; worfy-memory ticket 05, spec stories 6 and 7): the real renderer IPC client over a fake
// preload of this Machine. Save and Cancel, Delete with its confirmation, the offer to read again after «file changed»
// with the edited text kept, and a window on a Linked machine, which writes nowhere. The list itself is
// settings-claude-memory.test.tsx; what main writes is claude-memory-write.test.ts and claude-memory-ipc.test.ts.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ClaudeMemoryEntryView, ClaudeMemoryRepoView } from '../../src/shared/ipc/claude-memory'

const PROJECT = 'p-shop'
const STAMP = { mtimeMs: Date.UTC(2026, 10, 30, 10, 0), size: 64 }
const REQUEST = { projectId: PROJECT, root: '/repos/shop/app', file: 'reports.md', expected: STAMP }
const BODY = '---\nname: reports\n---\nKeep every report under twenty lines.\n'

const entry = (over: Partial<ClaudeMemoryEntryView>): ClaudeMemoryEntryView => ({
  file: 'reports.md',
  name: 'reports',
  description: null,
  type: 'feedback',
  originSessionId: null,
  modified: null,
  ...STAMP,
  inIndex: true,
  text: BODY,
  truncated: false,
  ...over,
})

const OTHER = entry({ file: 'owner.md', name: 'owner', type: 'user', text: 'Who the owner is.\n' })
/** `reports.md` as Claude Code has rewritten it meanwhile. */
const REWRITTEN = entry({ text: 'Claude Code wrote this.\n', mtimeMs: STAMP.mtimeMs + 1, size: 24 })

const app = (...entries: ClaudeMemoryEntryView[]): ClaudeMemoryRepoView => ({
  name: 'app',
  root: '/repos/shop/app',
  dir: '/home/.claude/projects/-repos-shop-app/memory',
  source: 'default',
  exists: true,
  index: { lines: 2, chars: 60, overLines: false, overChars: false, truncated: false },
  entries,
})

type Answer = { ok: true; value: unknown } | { ok: false; error: string }

interface Main {
  calls: { channel: string; input: unknown }[]
  repos: ClaudeMemoryRepoView[]
  save: Answer
  remove: Answer
}

function preload(...repos: ClaudeMemoryRepoView[]): Main {
  const main: Main = { calls: [], repos, save: { ok: true, value: { outcome: 'saved' } }, remove: { ok: true, value: { outcome: 'deleted', mentions: 0 } } }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      main.calls.push({ channel, input })
      if (channel === 'claudeMemory.read') return Promise.resolve({ ok: true, value: { repos: main.repos } } as never)
      if (channel === 'claudeMemory.save') return Promise.resolve(main.save as never)
      if (channel === 'claudeMemory.delete') return Promise.resolve(main.remove as never)
      if (channel === 'projects.list') return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'shop', path: '/repos/shop', branch: 'main' }], activeId: PROJECT, revision: 1 } } as never)
      return Promise.resolve((channel.startsWith('link') ? { ok: false, error: 'the Linked machine is offline' } : { ok: true, value: {} }) as never)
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
  window.history.replaceState(null, '', '/')
})

async function mount(...entries: ClaudeMemoryEntryView[]) {
  const main = preload(app(...(entries.length > 0 ? entries : [entry({}), OTHER])))
  const { ClaudeMemoryPanel } = await import('../../src/renderer/claude-memory/ClaudeMemoryPanel')
  const show = () => render(<ClaudeMemoryPanel projectId={PROJECT} />)
  const { unmount } = show()
  await screen.findAllByTestId('claude-memory-repo')
  const sent = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)
  return { main, sent, unmount, show }
}

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const field = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Text of reports.md' }) as HTMLTextAreaElement
const files = (): string[] => screen.queryAllByTestId('claude-memory-entry').map((each) => each.dataset.file!)

async function edit(text: string) {
  const bench = await mount()
  fireEvent.click(button(/^reports/))
  fireEvent.click(button('Edit'))
  expect(field().value).toBe(BODY)
  fireEvent.change(field(), { target: { value: text } })
  return bench
}

describe('Settings → Claude memory: editing an entry', () => {
  it('Save sends the new text with the time and size the list showed, and the list is read again', async () => {
    const { main, sent } = await edit('Mine.\n')
    expect(document.activeElement).toBe(field())
    expect(sent('claudeMemory.save')).toEqual([])
    main.repos = [app(entry({ text: 'Mine.\n', mtimeMs: STAMP.mtimeMs + 9, size: 6 }), OTHER)]
    fireEvent.click(button('Save'))
    await waitFor(() => expect(screen.getByTestId('claude-memory-text').textContent).toContain('Mine.'))
    expect(sent('claudeMemory.save')).toEqual([{ ...REQUEST, text: 'Mine.\n' }])
    expect(sent('claudeMemory.read')).toHaveLength(2)
    expect(screen.queryByTestId('claude-memory-edit')).toBeNull()
  })

  it('Save waits for a change; Cancel leaves the entry as it was and writes nothing', async () => {
    const { sent } = await edit(BODY)
    expect(button('Save').disabled).toBe(true)
    fireEvent.change(field(), { target: { value: 'Mine.\n' } })
    expect(button('Save').disabled).toBe(false)
    fireEvent.click(button('Cancel'))
    expect(screen.getByTestId('claude-memory-text').textContent).toContain('Keep every report under twenty lines.')
    fireEvent.click(button('Edit'))
    expect(field().value).toBe(BODY)
    expect(sent('claudeMemory.save')).toEqual([])
  })

  it('on «changed» it offers Read again and keeps the text; then shows the file on disk, and saves over it only by the second button', async () => {
    const { main, sent } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved: the file changed on disk, or is gone. Your text is kept here.')
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull()
    expect(field().value).toBe('Mine.\n')
    main.repos = [app(REWRITTEN, OTHER)]
    main.save = { ok: true, value: { outcome: 'saved' } }
    fireEvent.click(button('Read again'))
    expect((await screen.findByTestId('claude-memory-on-disk')).textContent).toContain('Claude Code wrote this.')
    expect(field().value).toBe('Mine.\n')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(sent('claudeMemory.save')).toHaveLength(1)
    fireEvent.click(button('Save over it'))
    await waitFor(() => expect(sent('claudeMemory.save')).toHaveLength(2))
    expect(sent('claudeMemory.save')[1]).toEqual({ ...REQUEST, expected: { mtimeMs: STAMP.mtimeMs + 1, size: 24 }, text: 'Mine.\n' })
  })

  it('Cancel after «changed» shows the file as read again', async () => {
    const { main } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    main.repos = [app(REWRITTEN, OTHER)]
    fireEvent.click(await screen.findByRole('button', { name: 'Read again' }))
    await screen.findByTestId('claude-memory-on-disk')
    fireEvent.click(button('Cancel'))
    expect(screen.getByTestId('claude-memory-text').textContent).toContain('Claude Code wrote this.')
  })

  it('a re-read that finds the same time and size gives Save back', async () => {
    const { main, sent } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    fireEvent.click(await screen.findByRole('button', { name: 'Read again' }))
    await waitFor(() => expect(sent('claudeMemory.read')).toHaveLength(2))
    expect(button('Save').disabled).toBe(false)
    expect(field().value).toBe('Mine.\n')
  })

  it('an edit whose file is gone after the re-read keeps its text until Discard', async () => {
    const { main } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    main.repos = [app(OTHER)]
    fireEvent.click(await screen.findByRole('button', { name: 'Read again' }))
    const lost = await screen.findByTestId('claude-memory-gone')
    expect(lost.textContent).toContain('reports.md is no longer in the folder')
    expect((within(lost).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Mine.\n')
    fireEvent.click(within(lost).getByRole('button', { name: 'Discard' }))
    expect(screen.queryByTestId('claude-memory-gone')).toBeNull()
  })

  it('a refusal of main is shown with its reason, and the text stays', async () => {
    const { main } = await edit('Mine.\n')
    main.save = { ok: false, error: 'claudeMemory.save: reports.md cannot be written' }
    fireEvent.click(button('Save'))
    expect((await screen.findByRole('alert')).textContent).toContain('reports.md cannot be written')
    expect(field().value).toBe('Mine.\n')
    expect(button('Save').disabled).toBe(false)
  })

  it('the text survives a search, Reload and a closed section', async () => {
    const { main, sent, unmount, show } = await edit('Mine.\n')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search Claude memory' }), { target: { value: 'no such word' } })
    expect(files()).toEqual(['reports.md'])
    main.repos = [app(REWRITTEN, OTHER)]
    fireEvent.click(button('Reload'))
    expect(field().value).toBe('Mine.\n')
    expect((await screen.findByTestId('claude-memory-on-disk')).textContent).toContain('Claude Code wrote this.')
    expect(field().value).toBe('Mine.\n')
    unmount()
    show()
    await screen.findByTestId('claude-memory-edit')
    expect(field().value).toBe('Mine.\n')
    expect(sent('claudeMemory.save')).toEqual([])
  })

  it('an entry shown in part cannot be edited, and can be deleted', async () => {
    await mount(entry({ file: 'big.md', name: 'big', truncated: true }))
    fireEvent.click(button(/^big/))
    expect(button('Edit').disabled).toBe(true)
    expect(button('Delete').disabled).toBe(false)
  })
})

describe('Settings → Claude memory: deleting an entry', () => {
  async function ask() {
    const bench = await mount()
    fireEvent.click(button(/^reports/))
    fireEvent.click(button('Delete'))
    expect(screen.getByRole('group', { name: 'Delete reports.md' }).textContent).toContain('its line of MEMORY.md')
    return bench
  }

  it('asks first: Keep deletes nothing', async () => {
    const { sent } = await ask()
    expect(sent('claudeMemory.delete')).toEqual([])
    fireEvent.click(button('Keep'))
    expect(screen.queryByTestId('claude-memory-confirm')).toBeNull()
    expect(sent('claudeMemory.delete')).toEqual([])
  })

  it('the confirmed delete sends the time and size the list showed; the entry leaves the list, and the section says so', async () => {
    const { main, sent } = await ask()
    main.repos = [app(OTHER)]
    fireEvent.click(button('Delete the entry'))
    await waitFor(() => expect(files()).toEqual(['owner.md']))
    expect(sent('claudeMemory.delete')).toEqual([REQUEST])
    expect(screen.getByTestId('claude-memory-notice').textContent).toBe('reports.md is deleted, and MEMORY.md does not list it.')
  })

  it.each([
    [1, '1 line of other entries'],
    [2, '2 lines of other entries'],
  ])('says how many lines of other entries still link it: %i', async (mentions, words) => {
    const { main } = await ask()
    main.remove = { ok: true, value: { outcome: 'deleted', mentions } }
    fireEvent.click(button('Delete the entry'))
    expect((await screen.findByTestId('claude-memory-notice')).textContent).toContain(words)
  })

  it('on «changed» nothing is deleted, and Read again shows the file as it is now', async () => {
    const { main, sent } = await ask()
    main.remove = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Delete the entry'))
    expect((await screen.findByRole('alert')).textContent).toBe('Not deleted: the file changed on disk, or is gone.')
    main.repos = [app(REWRITTEN, OTHER)]
    fireEvent.click(button('Read again'))
    await waitFor(() => expect(screen.getByTestId('claude-memory-text').textContent).toContain('Claude Code wrote this.'))
    expect(sent('claudeMemory.delete')).toHaveLength(1)
    expect(screen.queryByTestId('claude-memory-confirm')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a confirmation asked about the old file is dropped when the list shows another one', async () => {
    const { main } = await ask()
    main.repos = [app(REWRITTEN, OTHER)]
    fireEvent.click(button('Reload'))
    await waitFor(() => expect(screen.queryByTestId('claude-memory-confirm')).toBeNull())
  })

  it('tells an index changed at that moment, a refusal with its reason, and a file kept after its line went', async () => {
    const { main, sent } = await ask()
    main.remove = { ok: true, value: { outcome: 'index-changed' } }
    fireEvent.click(button('Delete the entry'))
    expect((await screen.findByRole('alert')).textContent).toContain('MEMORY.md changed at that moment. Nothing was touched')
    main.remove = { ok: false, error: 'claudeMemory.delete: MEMORY.md cannot be written, nothing was changed' }
    fireEvent.click(button('Delete'))
    fireEvent.click(button('Delete the entry'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('MEMORY.md cannot be written'))
    expect(sent('claudeMemory.read')).toHaveLength(1)
    main.remove = { ok: true, value: { outcome: 'kept', reason: 'EBUSY' } }
    fireEvent.click(button('Delete'))
    fireEvent.click(button('Delete the entry'))
    const notice = await screen.findByTestId('claude-memory-notice')
    expect(notice.getAttribute('role')).toBe('alert')
    expect(notice.textContent).toBe('reports.md is no longer in MEMORY.md, but the file was not deleted: EBUSY. Delete it once more.')
    await waitFor(() => expect(sent('claudeMemory.read')).toHaveLength(2))
  })
})

describe('Settings → Claude memory: a window on a Project of a Linked machine', () => {
  it('shows no entry, no Edit and no Delete, and asks neither machine for the memory', async () => {
    window.history.replaceState(null, '', '/?machine=pc')
    const main = preload(app(entry({})))
    const { default: ClaudeMemorySection } = await import('../../src/renderer/settings/ClaudeMemorySection')
    const { container } = render(<ClaudeMemorySection />)
    expect(container.textContent).toContain('Claude memory is shown in worfy on the Machine of the Project')
    expect(container.querySelector('button, textarea, input')).toBeNull()
    expect(main.calls.filter((call) => JSON.stringify(call).includes('claudeMemory'))).toEqual([])
  })
})
