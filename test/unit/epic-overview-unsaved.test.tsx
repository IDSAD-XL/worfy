// The text typed in a section of the Epic overview in this window's storage (worfy-polish ticket 435;
// src/renderer/epic-overview/edits-store.ts): one entry per Machine, Project and file, read when the window loads. A
// window that loads again is a fresh set of modules over the same localStorage. Over a real link:
// test/contract/epic-edit-over-link.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const MINI = '22222222-2222-4222-8222-222222222222'
const SPEC = '/repos/shop/spec.md'
const VERSION = { kind: 'disk' as const, sha256: 'c'.repeat(64), mtimeMs: 1 }
const SECTION = { heading: '## Problem', base: '## Problem\n\nSlow.\n', version: VERSION }
const TYPED = '## Problem\n\nTyped here.\n'

/** A window on `machine` (null: this one) loads. */
async function load(machine: string | null = MINI) {
  vi.resetModules()
  window.history.replaceState(null, '', machine === null ? '/' : `/?machine=${machine}`)
  const store = await import('../../src/renderer/epic-overview/edits-store')
  const { resetToasts, toasts } = await import('../../src/renderer/toast/toasts')
  return {
    ...store,
    openIn: (path: string) => store.useEditedSections.getState().open[path],
    clashesIn: (path: string) => store.useEditedSections.getState().clashes[path],
    told: () => toasts.getState().toasts.map((toast) => toast.text),
    dismissTold: resetToasts,
  }
}
const entries = (): string[] => Object.keys(window.localStorage)

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

it('a typed text is back after a load, open over the version it was opened on', async () => {
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  expect(entries()).toEqual([])
  first.keepDraft(SPEC, TYPED)
  const second = await load()
  expect(second.openIn(SPEC)).toEqual(SECTION)
  expect(second.draftOf(SPEC)).toBe(TYPED)
})

it('a text typed after its sections were written is still told from a refused write after a load', async () => {
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  first.addClash(SPEC, { heading: '## Problem', mine: TYPED, disk: null, late: true })
  first.addClash(SPEC, { heading: '## Goal', mine: '## Goal\n\nFast.\n', disk: null })
  const second = await load()
  expect(second.clashesIn(SPEC)?.map(({ heading, late }) => [heading, late])).toEqual([['## Problem', true], ['## Goal', undefined]])
})

it('a window of another Machine, this one’s own too, does not see it, and leaves it there', async () => {
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  first.keepDraft(SPEC, TYPED)
  for (const machine of [null, '33333333-3333-4333-8333-333333333333']) {
    const other = await load(machine)
    expect(other.openIn(SPEC)).toBeUndefined()
    other.openSection('shop', SPEC, SECTION, SECTION.base)
    other.closeSection(SPEC)
  }
  expect((await load()).draftOf(SPEC)).toBe(TYPED)
})

it('each file and each Project has its own text, and ending one leaves the others', async () => {
  const first = await load()
  for (const [project, path] of [['shop', SPEC], ['shop', '/repos/shop/issues/01.md'], ['till', '/repos/till/spec.md']] as const) {
    first.openSection(project, path, SECTION, SECTION.base)
    first.keepDraft(path, `${TYPED}${path}`)
  }
  expect(entries().sort()).toEqual([[MINI, 'shop', '/repos/shop/issues/01.md'], [MINI, 'shop', SPEC], [MINI, 'till', '/repos/till/spec.md']].map((key) => `worfy.epicUnsaved:${JSON.stringify(key)}`))
  first.closeSection(SPEC)
  const second = await load()
  expect(second.openIn(SPEC)).toBeUndefined()
  expect(second.draftOf('/repos/till/spec.md')).toBe(`${TYPED}/repos/till/spec.md`)
})

it('the text typed back to the file’s own leaves nothing', async () => {
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  first.keepDraft(SPEC, TYPED)
  first.keepDraft(SPEC, SECTION.base)
  expect(entries()).toEqual([])
})

it('a refused text is back beside the file as the view has it, and goes with «Discard your text»', async () => {
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  first.keepDraft(SPEC, TYPED)
  first.addClash(SPEC, { heading: SECTION.heading, mine: TYPED, disk: { path: SPEC, text: 'theirs', version: VERSION, readOnly: null, pending: null, undo: false } })
  // Kept at once, not only when the section closes.
  expect((await load()).clashesIn(SPEC)).toHaveLength(1)
  first.closeSection(SPEC)
  const second = await load()
  expect(second.openIn(SPEC)).toBeUndefined()
  expect(second.clashesIn(SPEC)).toEqual([{ heading: SECTION.heading, mine: TYPED, disk: null }])
  second.dropClash(SPEC, SECTION.heading)
  expect(entries()).toEqual([])
})

it('a window that typed nothing neither replaces nor removes the text of another one; one that typed does', async () => {
  const reader = await load()
  const writer = await load()
  writer.openSection('shop', SPEC, SECTION, SECTION.base)
  writer.keepDraft(SPEC, TYPED)
  reader.openSection('shop', SPEC, SECTION, SECTION.base)
  reader.keepDraft(SPEC, SECTION.base)
  reader.closeSection(SPEC)
  expect((await load()).draftOf(SPEC)).toBe(TYPED)
  reader.openSection('shop', SPEC, SECTION, SECTION.base)
  reader.keepDraft(SPEC, 'later')
  writer.closeSection(SPEC)
  expect((await load()).draftOf(SPEC)).toBe('later')
})

it('an entry that does not read is left out, and the others are read', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  first.keepDraft(SPEC, TYPED)
  window.localStorage.setItem(`worfy.epicUnsaved:${JSON.stringify([MINI, 'shop', '/a.md'])}`, '{"open":1}')
  const second = await load()
  expect(second.draftOf(SPEC)).toBe(TYPED)
  expect(error).toHaveBeenCalledWith('[epic-overview] a typed text in the storage does not read', expect.anything())
})

it('a storage that takes no text: the person is told once, and the text stays in the window', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full')
  })
  const first = await load()
  first.openSection('shop', SPEC, SECTION, SECTION.base)
  first.keepDraft(SPEC, TYPED)
  expect(first.told()).toEqual(['The text typed in spec.md could not be stored: it stays in this window until it closes'])
  first.dismissTold()
  first.keepDraft(SPEC, `${TYPED}more`)
  expect(first.told()).toEqual([])
  expect(first.draftOf(SPEC)).toBe(`${TYPED}more`)
})
