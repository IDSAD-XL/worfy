// Editing and deleting an entry in Settings → Claude memory (src/renderer/claude-memory/EntryActions.tsx and drafts.ts
// in ClaudeMemoryPanel.tsx; worfy-memory ticket 05, spec stories 6 and 7): the real renderer IPC client over a fake
// preload of this Machine. Save and Cancel, Delete with a confirmation that shows what would go, the offer of Reload
// after «file changed» with the edited text kept, the disabled buttons with their reason, and a window on a Linked
// machine, which writes nowhere. The list itself is
// settings-claude-memory.test.tsx; what main writes is claude-memory-write.test.ts and claude-memory-ipc.test.ts.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ClaudeMemoryEntryView, ClaudeMemoryRepoView } from '../../src/shared/ipc/claude-memory'

const PROJECT = 'p-shop'
const STAMP = { mtimeMs: Date.UTC(2026, 10, 30, 10, 0), size: 64 }
const DIR = '/home/.claude/projects/-repos-shop-app/memory'
const REQUEST = { projectId: PROJECT, root: '/repos/shop/app', dir: DIR, file: 'reports.md', expected: STAMP }
const INDEX = { mtimeMs: STAMP.mtimeMs - 5, size: 60 }
const BODY = '---\nname: reports\n---\nKeep every report under twenty lines.\n'

const entry = (over: Partial<ClaudeMemoryEntryView>): ClaudeMemoryEntryView => ({
  file: 'reports.md',
  name: 'reports',
  description: null,
  type: 'feedback',
  originSessionId: null,
  modified: null,
  ...STAMP,
  locked: null,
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
  dir: DIR,
  source: 'default',
  readOnly: null,
  exists: true,
  index: { lines: 2, chars: 60, overLines: false, overChars: false, truncated: false },
  entries,
})

type Answer = { ok: true; value: unknown } | { ok: false; error: string }

interface Main {
  calls: { channel: string; input: unknown }[]
  repos: ClaudeMemoryRepoView[]
  save: Answer | Promise<Answer>
  preview: Answer
  remove: Answer
}

const ready = (lines: string[], mentions = 0): Answer => ({ ok: true, value: { outcome: 'ready', path: `${DIR}/reports.md`, lines, mentions, index: INDEX } })

function preload(...repos: ClaudeMemoryRepoView[]): Main {
  const main: Main = { calls: [], repos, save: { ok: true, value: { outcome: 'saved' } }, preview: ready(['- [reports](reports.md) — hook']), remove: { ok: true, value: { outcome: 'deleted', removed: 1, mentions: 0 } } }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      main.calls.push({ channel, input })
      if (channel === 'claudeMemory.read') return Promise.resolve({ ok: true, value: { repos: main.repos } } as never)
      if (channel === 'claudeMemory.save') return Promise.resolve(main.save as never)
      if (channel === 'claudeMemory.deletePreview') return Promise.resolve(main.preview as never)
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

async function mountRepos(...repos: ClaudeMemoryRepoView[]) {
  const main = preload(...repos)
  const { ClaudeMemoryPanel } = await import('../../src/renderer/claude-memory/ClaudeMemoryPanel')
  const show = (projectId = PROJECT) => render(<ClaudeMemoryPanel projectId={projectId} />)
  const { unmount } = show()
  await screen.findAllByTestId('claude-memory-repo')
  const sent = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)
  return { main, sent, unmount, show }
}

const mount = (...entries: ClaudeMemoryEntryView[]) => mountRepos(app(...(entries.length > 0 ? entries : [entry({}), OTHER])))

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const field = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Text of reports.md' }) as HTMLTextAreaElement
/** The Reload offered under an entry; the one of the tools stands before it. */
const reload = (): void => void fireEvent.click(screen.getAllByRole('button', { name: 'Reload' }).at(-1)!)
const reloadOffered = async (): Promise<void> => void (await screen.findByRole('alert'))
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

  it('on «changed» it offers Reload and keeps the text; then shows the file on disk, and saves over it only by the second button', async () => {
    const { main, sent } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved: the file changed on disk, or is gone. Your text is kept here.')
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull()
    expect(field().value).toBe('Mine.\n')
    main.repos = [app(REWRITTEN, OTHER)]
    main.save = { ok: true, value: { outcome: 'saved' } }
    reload()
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
    await reloadOffered()
    reload()
    await screen.findByTestId('claude-memory-on-disk')
    fireEvent.click(button('Cancel'))
    expect(screen.getByTestId('claude-memory-text').textContent).toContain('Claude Code wrote this.')
  })

  it('a re-read that finds the same time and size gives Save back', async () => {
    const { main, sent } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    await reloadOffered()
    reload()
    await waitFor(() => expect(sent('claudeMemory.read')).toHaveLength(2))
    expect(button('Save').disabled).toBe(false)
    expect(field().value).toBe('Mine.\n')
  })

  it('an edit whose file is gone after the re-read keeps its text until Discard', async () => {
    const { main } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    main.repos = [app(OTHER)]
    await reloadOffered()
    reload()
    const lost = await screen.findByTestId('claude-memory-gone')
    expect(lost.textContent).toContain('reports.md is no longer in the folder')
    expect((within(lost).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Mine.\n')
    fireEvent.click(within(lost).getByRole('button', { name: 'Discard' }))
    expect(screen.queryByTestId('claude-memory-gone')).toBeNull()
  })

  it('an edit whose folder cannot be read any more keeps its text, and is not told as gone (worfy-polish ticket 548)', async () => {
    const { main } = await edit('Mine.\n')
    main.save = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Save'))
    main.repos = [{ ...app(), unreadable: 'EACCES' }]
    await reloadOffered()
    reload()
    const kept = await screen.findByTestId('claude-memory-gone')
    expect(kept.textContent).toContain('reports.md cannot be read now')
    expect((within(kept).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Mine.\n')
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
    reload()
    expect(field().value).toBe('Mine.\n')
    expect((await screen.findByTestId('claude-memory-on-disk')).textContent).toContain('Claude Code wrote this.')
    expect(field().value).toBe('Mine.\n')
    unmount()
    show()
    await screen.findByTestId('claude-memory-edit')
    expect(field().value).toBe('Mine.\n')
    expect(sent('claudeMemory.save')).toEqual([])
  })

  it.each([
    ['time', { mtimeMs: STAMP.mtimeMs + 1, size: STAMP.size }],
    ['size', { mtimeMs: STAMP.mtimeMs, size: STAMP.size + 1 }],
  ])('a file of another %s alone is another file: its text is shown, and Save over it is asked for', async (_case, stamp) => {
    const { main } = await edit('Mine.\n')
    main.repos = [app(entry({ text: 'Claude Code wrote this.\n', ...stamp }), OTHER)]
    reload()
    expect((await screen.findByTestId('claude-memory-on-disk')).textContent).toContain('Claude Code wrote this.')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(button('Save over it')).toBeTruthy()
  })

  it('a draft belongs to its repository: a file of the same name in another one is not being edited', async () => {
    const api: ClaudeMemoryRepoView = { ...app(entry({ name: 'api-reports', text: 'Text of api.\n' })), name: 'api', root: '/repos/shop/api', dir: '/home/.claude/projects/-repos-shop-api/memory' }
    const { sent } = await mountRepos(app(entry({})), api)
    fireEvent.click(button(/^reports/))
    fireEvent.click(button('Edit'))
    fireEvent.change(field(), { target: { value: 'Mine.\n' } })
    expect(screen.getAllByTestId('claude-memory-edit')).toHaveLength(1)
    fireEvent.click(button(/^api-reports/))
    fireEvent.click(button('Edit'))
    expect((screen.getAllByRole('textbox', { name: 'Text of reports.md' }) as HTMLTextAreaElement[]).map((each) => each.value)).toEqual(['Mine.\n', 'Text of api.\n'])
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]!)
    await waitFor(() => expect(sent('claudeMemory.save')).toEqual([{ ...REQUEST, text: 'Mine.\n' }]))
    await waitFor(() => expect((screen.getAllByRole('textbox', { name: 'Text of reports.md' }) as HTMLTextAreaElement[]).map((each) => each.value)).toEqual(['Text of api.\n']))
  })

  it('a draft whose file is in its repository only is not lost in another one: nothing there tells or discards it', async () => {
    const api: ClaudeMemoryRepoView = { ...app(OTHER), name: 'api', root: '/repos/shop/api', dir: '/home/.claude/projects/-repos-shop-api/memory' }
    await mountRepos(app(entry({})), api)
    fireEvent.click(button(/^reports/))
    fireEvent.click(button('Edit'))
    fireEvent.change(field(), { target: { value: 'Mine.\n' } })
    const inApi = within(screen.getAllByTestId('claude-memory-repo').find((repo) => repo.dataset.repo === 'api')!)
    expect(inApi.queryByTestId('claude-memory-gone')).toBeNull()
    expect(inApi.queryByText(/reports\.md is no longer in the folder/)).toBeNull()
    expect(inApi.queryByRole('button', { name: 'Discard' })).toBeNull()
    expect(field().value).toBe('Mine.\n')
  })

  it('a draft belongs to its Project: another Project with the same repository does not show it', async () => {
    const { unmount, show } = await edit('Mine.\n')
    unmount()
    const { unmount: closeOther } = show('p-other')
    await screen.findAllByTestId('claude-memory-repo')
    expect(screen.queryByTestId('claude-memory-edit')).toBeNull()
    expect(screen.queryByTestId('claude-memory-gone')).toBeNull()
    closeOther()
    show()
    await screen.findByTestId('claude-memory-edit')
    expect(field().value).toBe('Mine.\n')
  })

  it('the buttons of an entry say why they do nothing, and do nothing', async () => {
    const cases: [ClaudeMemoryRepoView, string, boolean][] = [
      [{ ...app(entry({})), readOnly: 'repository', source: 'setting' }, 'A setting of the repository names this folder', true],
      [{ ...app(entry({})), readOnly: 'override', source: 'override' }, 'An environment variable names this folder', true],
      [app(entry({ locked: 'link' })), 'The file is a symbolic link: change the file it leads to', true],
      [app(entry({ locked: 'name' })), 'worfy does not write a file of this name: change it in an editor', true],
      [app(entry({ truncated: true })), 'The file is over 256 KB and is shown in part: edit it in an editor', false],
    ]
    for (const [repo, reason, noDelete] of cases) {
      const { sent, unmount } = await mountRepos(repo)
      fireEvent.click(button(/^reports/))
      expect(button('Edit').getAttribute('aria-disabled'), reason).toBe('true')
      expect(button('Edit').title).toBe(reason)
      fireEvent.click(button('Edit'))
      expect(screen.queryByTestId('claude-memory-edit')).toBeNull()
      expect(button('Delete').getAttribute('aria-disabled')).toBe(String(noDelete))
      expect(button('Delete').title).toBe(noDelete ? reason : '')
      if (noDelete) fireEvent.click(button('Delete'))
      expect(sent('claudeMemory.deletePreview')).toEqual([])
      expect(screen.queryAllByTestId('claude-memory-read-only').map((each) => each.textContent)).toEqual(repo.readOnly === null ? [] : [`${reason}: its entries are not edited or deleted here.`])
      unmount()
    }
  })

  it('an edit whose folder has become read only keeps its text, and Save over it says why it does nothing', async () => {
    const { main, sent } = await edit('Mine.\n')
    main.repos = [{ ...app(entry({ text: 'Other.\n', size: 7 })), readOnly: 'repository', source: 'setting', dir: '/repos/shop/app/docs' }]
    reload()
    await screen.findByTestId('claude-memory-on-disk')
    expect(button('Save over it').title).toBe('A setting of the repository names this folder')
    fireEvent.click(button('Save over it'))
    expect(sent('claudeMemory.save')).toEqual([])
    expect(field().value).toBe('Mine.\n')
  })
})

describe('Settings → Claude memory: a save in flight', () => {
  /** A save that main has not answered yet. */
  async function saving() {
    const bench = await edit('Mine.\n')
    let answer: (value: Answer) => void = () => undefined
    bench.main.save = new Promise<Answer>((resolve) => {
      answer = resolve
    })
    fireEvent.click(button('Save'))
    return { ...bench, answer }
  }

  it('the text cannot be changed, cancelled or saved again meanwhile', async () => {
    const { answer, sent } = await saving()
    expect(field().readOnly).toBe(true)
    expect(button('Save').disabled).toBe(true)
    expect(button('Cancel').disabled).toBe(true)
    expect(sent('claudeMemory.save')).toHaveLength(1)
    answer({ ok: false, error: 'no' })
    await screen.findByRole('alert')
    expect(field().readOnly).toBe(false)
  })

  async function reopened(next: string | null) {
    const bench = await saving()
    bench.unmount()
    bench.show()
    await screen.findByTestId('claude-memory-edit')
    expect(field().value).toBe('Mine.\n')
    if (next === null) fireEvent.click(button('Cancel'))
    else fireEvent.change(field(), { target: { value: next } })
    return bench
  }

  it('saved after the section was closed and opened again: a newer text stays, and stands next to what was saved', async () => {
    const { main, answer } = await reopened('Newer.\n')
    main.repos = [app(entry({ text: 'Mine.\n', mtimeMs: STAMP.mtimeMs + 9, size: 6 }), OTHER)]
    answer({ ok: true, value: { outcome: 'saved' } })
    expect((await screen.findByTestId('claude-memory-on-disk')).textContent).toContain('Mine.')
    expect(field().value).toBe('Newer.\n')
  })

  it('saved after the section was closed and opened again: the text sent is done with, and the new list is read', async () => {
    const { main, answer } = await reopened('Mine.\n')
    main.repos = [app(entry({ text: 'Mine, on disk.\n', mtimeMs: STAMP.mtimeMs + 9, size: 15 }), OTHER)]
    answer({ ok: true, value: { outcome: 'saved' } })
    await waitFor(() => expect(screen.queryByTestId('claude-memory-edit')).toBeNull())
    fireEvent.click(button(/^reports/))
    await waitFor(() => expect(screen.getByTestId('claude-memory-text').textContent).toContain('Mine, on disk.'))
  })

  it('refused as «changed» after the section was closed and opened again: a newer text is not put back to the one sent', async () => {
    const { answer } = await reopened('Newer.\n')
    answer({ ok: true, value: { outcome: 'changed' } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(field().value).toBe('Newer.\n')
    expect(button('Save').disabled).toBe(false)
  })

  it('refused as «changed» after a Cancel: the edit does not come back', async () => {
    const { answer } = await reopened(null)
    answer({ ok: true, value: { outcome: 'changed' } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByTestId('claude-memory-edit')).toBeNull()
  })
})

describe('Settings → Claude memory: deleting an entry', () => {
  async function ask(preview?: Answer) {
    const bench = await mount()
    if (preview !== undefined) bench.main.preview = preview
    fireEvent.click(button(/^reports/))
    fireEvent.click(button('Delete'))
    const confirm = await screen.findByRole('group', { name: 'Delete reports.md' })
    return { ...bench, confirm }
  }

  it('asks first, with the full path and the exact lines of MEMORY.md that go: Keep deletes nothing', async () => {
    const { sent } = await ask(ready(['- [reports](reports.md) — hook', '- [again](reports.md)'], 2))
    expect(sent('claudeMemory.deletePreview')).toEqual([REQUEST])
    expect(screen.getByTestId('claude-memory-confirm-path').textContent).toBe(`${DIR}/reports.md`)
    expect(screen.getByTestId('claude-memory-confirm-lines').textContent).toBe('- [reports](reports.md) — hook\n- [again](reports.md)')
    expect(screen.getByTestId('claude-memory-confirm').textContent).toContain('2 lines of MEMORY.md removed:')
    expect(screen.getByTestId('claude-memory-confirm').textContent).toContain('Other lines of MEMORY.md that mention it, left as they are: 2.')
    expect(sent('claudeMemory.delete')).toEqual([])
    fireEvent.click(button('Keep'))
    expect(screen.queryByTestId('claude-memory-confirm')).toBeNull()
    expect(sent('claudeMemory.delete')).toEqual([])
  })

  it('says when no line goes', async () => {
    const { confirm } = await ask(ready([], 1))
    expect(confirm.textContent).toContain('No line of MEMORY.md is removed.')
    expect(confirm.textContent).toContain('left as they are: 1.')
    expect(screen.queryByTestId('claude-memory-confirm-lines')).toBeNull()
  })

  it('the confirmed delete sends what was shown; the entry leaves the list, and the section says so', async () => {
    const { main, sent } = await ask()
    main.repos = [app(OTHER)]
    fireEvent.click(button('Delete the entry'))
    await waitFor(() => expect(files()).toEqual(['owner.md']))
    expect(sent('claudeMemory.delete')).toEqual([{ ...REQUEST, lines: ['- [reports](reports.md) — hook'], index: INDEX }])
    expect(screen.getByTestId('claude-memory-notice').textContent).toBe('reports.md is in the Trash. MEMORY.md: 1 line removed, 0 mentions left.')
  })

  it.each([
    [0, 0, 'MEMORY.md: no line was removed, 0 mentions left.'],
    [0, 1, 'MEMORY.md: no line was removed, 1 mention left.'],
    [2, 3, 'MEMORY.md: 2 lines removed, 3 mentions left.'],
  ])('says how many lines went and how many mentions are left: %i, %i', async (removed, mentions, words) => {
    const { main } = await ask()
    main.remove = { ok: true, value: { outcome: 'deleted', removed, mentions } }
    fireEvent.click(button('Delete the entry'))
    expect((await screen.findByTestId('claude-memory-notice')).textContent).toBe(`reports.md is in the Trash. ${words}`)
  })

  it('on «changed» nothing is deleted, and Reload shows the file as it is now', async () => {
    const { main, sent } = await ask()
    main.remove = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button('Delete the entry'))
    expect((await screen.findByRole('alert')).textContent).toBe('Not deleted: the entry or MEMORY.md changed on disk, or is gone.')
    main.repos = [app(REWRITTEN, OTHER)]
    reload()
    await waitFor(() => expect(screen.getByTestId('claude-memory-text').textContent).toContain('Claude Code wrote this.'))
    expect(sent('claudeMemory.delete')).toHaveLength(1)
    expect(screen.queryByTestId('claude-memory-confirm')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a preview that finds the file changed, or refuses, asks nothing and says why', async () => {
    const { main, sent } = await mount()
    main.preview = { ok: true, value: { outcome: 'changed' } }
    fireEvent.click(button(/^reports/))
    fireEvent.click(button('Delete'))
    expect((await screen.findByRole('alert')).textContent).toContain('changed on disk, or is gone')
    main.preview = { ok: false, error: 'claudeMemory.deletePreview: MEMORY.md cannot be written' }
    fireEvent.click(button('Delete'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('MEMORY.md cannot be written'))
    expect(screen.queryByTestId('claude-memory-confirm')).toBeNull()
    expect(sent('claudeMemory.delete')).toEqual([])
  })

  it.each([
    ['file', app(REWRITTEN, OTHER)],
    ['folder', { ...app(entry({}), OTHER), dir: `${DIR}-other` }],
  ])('a confirmation asked about the old %s is dropped when the list shows another one', async (_case, next) => {
    const { main } = await ask()
    main.repos = [next]
    reload()
    await waitFor(() => expect(screen.queryByTestId('claude-memory-confirm')).toBeNull())
  })

  it('tells a refusal with its reason, and a file kept after its lines went, with the lines to put back', async () => {
    const { main, sent } = await ask(ready(['- [reports](reports.md) — hook', '- [again](reports.md)']))
    main.remove = { ok: false, error: 'claudeMemory.delete: reports.md could not be moved to the Trash, nothing was deleted: no Trash' }
    fireEvent.click(button('Delete the entry'))
    expect((await screen.findByRole('alert')).textContent).toContain('could not be moved to the Trash, nothing was deleted: no Trash')
    expect(sent('claudeMemory.read')).toHaveLength(1)
    expect(screen.queryByTestId('claude-memory-notice-lines')).toBeNull()
    main.remove = { ok: true, value: { outcome: 'kept', removed: 2, reason: 'no Trash' } }
    fireEvent.click(button('Delete'))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the entry' }))
    const notice = await screen.findByTestId('claude-memory-notice')
    expect(notice.getAttribute('role')).toBe('alert')
    expect(notice.textContent).toBe('reports.md was not moved to the Trash: no Trash. MEMORY.md: 2 lines removed, shown below. Delete it once more, or put them back.')
    await waitFor(() => expect(sent('claudeMemory.read')).toHaveLength(2))
    expect(screen.getByTestId('claude-memory-notice-lines').textContent).toBe('- [reports](reports.md) — hook\n- [again](reports.md)')
    main.remove = { ok: false, error: 'claudeMemory.delete: reports.md could not be moved to the Trash, nothing was deleted: still no Trash' }
    fireEvent.click(button('Delete'))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the entry' }))
    await screen.findByText(/still no Trash/)
    expect(screen.getByTestId('claude-memory-notice-lines').textContent).toContain('- [again](reports.md)')
    main.remove = { ok: true, value: { outcome: 'deleted', removed: 0, mentions: 0 } }
    fireEvent.click(button('Delete'))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the entry' }))
    await waitFor(() => expect(screen.getByTestId('claude-memory-notice').textContent).toContain('is in the Trash'))
    expect(screen.queryByTestId('claude-memory-notice-lines')).toBeNull()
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
