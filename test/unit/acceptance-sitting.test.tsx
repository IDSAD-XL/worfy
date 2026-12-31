// The Sitting in the Acceptance view (worfy-guided-acceptance ticket 03; Sitting.tsx, CheckPlace.tsx, SittingSummary.tsx, useSitting.ts): the strip
// with its three groups, one check after another, the three answers and the summary. main is a fake preload bridge that
// keeps a Sitting as src/main/acceptance/sitting.ts does. jsdom loads no picture: the test fires its load and its error.
// Every Project, Epic and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcceptanceGroupName, AcceptanceItemRow, AcceptanceReady, AcceptanceRecipe, AcceptanceRow, AcceptanceState, SittingCheck, SittingState } from '../../src/shared/ipc/acceptance'
import type { InvokeInput, IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { CheckCopyState } from '../../src/shared/ipc/check-copy'
import type { EvidenceItem } from '../../src/shared/workflow/types'
import { ms } from '../time-scale'

const DEMO = 'demo-0000000d'
const COMMIT = 'abcdef1'

const item = (index: number, text: string, over: Partial<EvidenceItem> = {}): EvidenceItem => ({ index, text, checked: false, manual: true, needs: null, evidence: [], errors: [], line: 10 + index, state: 'not-verified', reason: 'no evidence', check: `../checks/03-${index}.json`, ...over })
const row = (num: number, index: number, text: string, recipe: AcceptanceRecipe | undefined, over: Partial<AcceptanceItemRow> = {}): AcceptanceItemRow => ({
  kind: 'item',
  ticket: { projectId: DEMO, projectName: 'Demo shop', epic: 'shop', num, title: `Ticket ${num}`, state: 'done', pr: null, blockedReason: null },
  item: item(index, text),
  prepared: [],
  sent: null,
  stable: null,
  ...(recipe === undefined ? {} : { recipe }),
  ...over,
})
const shared = (title: string) => ({ state: 'ready' as const, file: 'shop/checks/03-1.json', commit: null, writtenFor: COMMIT, title, look: [{ do: 'Read the answer', see: 'One number' }, { do: 'Compare', see: 'The same number' }], prepared: ['Found the decision'], notReal: 'No screen here.' })
const text = (title: string, section = '## Carts', from: 'spec' | 'ticket' | 'adr' = 'spec'): AcceptanceReady => ({ ...shared(title), place: 'text', open: from === 'spec' ? { from, section } : from === 'ticket' ? { from, ticket: 4, section } : { from, adr: 7, section } })
const pictures = (title: string): AcceptanceReady => ({ ...shared(title), place: 'pictures', pictures: [{ file: 'shop/evidence/a.png', theme: 'light' }, { file: 'shop/evidence/b.png', theme: 'dark' }] })
const wholeEpic = (title: string): AcceptanceReady => ({ ...shared(title), place: 'text', open: { from: 'epic' } })

const CARTS = row(3, 1, '(manual) Carts are kept for 30 days', text('Carts are kept for 30 days'))
const MAIL = row(3, 2, '(manual) The mail reads well', pictures('The mail reads well'))
const WHOLE = row(9, 1, '(manual) The owner accepted the Epic', wholeEpic('The whole Epic'))

function queue(rows: AcceptanceRow[], work: AcceptanceRow[] = []): AcceptanceState {
  const order: AcceptanceGroupName[] = ['ready', 'update', 'waits', 'failed', 'work', 'older']
  return { groups: order.map((group) => ({ group, rows: group === 'ready' ? rows : group === 'work' ? work : [] })) }
}

type Handler = (input: never) => IpcResult<unknown> | Promise<IpcResult<unknown>>
let calls: { channel: string; input: unknown }[]
let emit: (channel: string, payload: unknown) => void
let kept: SittingState
let state: AcceptanceState

const SPEC = '# Shop\n\n## Carts\n\nA cart is kept for 30 days.\n\n## Other\n\nNot this.\n'
const epicRead = (spec: string | null = SPEC): IpcResult<unknown> => ({ ok: true, value: { overview: { tickets: [{ num: 4, slug: 'mail' }] }, spec, specFile: spec === null ? null : { path: '/projects/demo/.scratch/shop/spec.md', pending: null }, materials: [], edits: [] } })
/** The checks of a Sitting over `rows`; the id names the Ticket and the number the item had. */
const fresh = (rows: readonly AcceptanceItemRow[]): SittingCheck[] =>
  rows.map(({ ticket, item: { index, text: words } }) => ({ id: `${ticket.num}.${index}`, projectId: DEMO, projectName: 'Demo shop', epic: ticket.epic, num: ticket.num, item: index, text: words, answer: null, words: '', step: null, shown: '', commit: null, problem: null }))
const YES = { answer: 'yes', shown: 'spec.md, "Carts"', commit: COMMIT } as const
const WRONG = { answer: 'wrong', words: 'Say 7 days', step: 2, shown: 'spec.md, "Carts"', commit: COMMIT } as const
const broke = (step: string, error: string): AcceptanceRecipe => ({ state: 'broken', title: null, file: 'shop/checks/03-1.json', step, error })

/** The queue as main sends it now. */
function change(next: AcceptanceState): void {
  state = next
  emit('acceptance.changed', state)
}
/** What main keeps of the Sitting now. */
function keep(sitting: Partial<SittingState>): void {
  kept = { ...kept, ...sitting, version: kept.version + 1 }
  emit('acceptance.sitting.changed', kept)
}

/** main: `rows` ready, and the Sitting of them once it begins. */
function preload(next: AcceptanceState, over: Record<string, Handler> = {}, begun: Partial<SittingState> = {}): void {
  state = next
  kept = { version: 0, checks: [], held: [], sending: false, unread: [], ...begun }
  calls = []
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let id = 0
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const now = (sitting: Partial<SittingState>): IpcResult<unknown> => {
    keep(sitting)
    return { ok: true, value: kept }
  }
  /** As SittingService.answer: a place that did not open is broken in the queue first, and takes no answer away. */
  const answer = ({ id: of, version, answer: given }: InvokeInput<'acceptance.sitting.answer'>): IpcResult<unknown> => {
    if (version !== kept.version) return { ok: false, error: 'The answers changed in another window: look again' }
    const check = kept.checks.find((each) => each.id === of)!
    const none = { ...check, words: '', step: null, problem: null }
    let next: SittingCheck = { ...none, answer: given.kind }
    if (given.kind === 'broken') {
      change({ ...state, groups: state.groups.map((group) => ({ ...group, rows: group.rows.map((each) => (each.kind === 'item' && each.item.text === check.text ? { ...each, recipe: broke(given.step, given.error) } : each)) })) })
      next = check.answer === 'yes' || check.answer === 'wrong' ? { ...check, problem: `Its place does not open any more: ${given.error}` } : { ...next, problem: given.error }
    } else if (given.kind !== 'skip') next = { ...next, text: given.itemText, shown: given.shown ?? check.shown, commit: given.commit, ...(given.kind === 'wrong' ? { words: given.words, step: given.step } : {}) }
    return now({ checks: kept.checks.map((each) => (each === check ? next : each)) })
  }
  const rows = state.groups.flatMap((group) => group.rows).filter((each): each is AcceptanceItemRow => each.kind === 'item' && each.recipe?.state === 'ready')
  const answers: Record<string, Handler> = {
    'acceptance.get': () => ({ ok: true, value: state }),
    'acceptance.sitting.get': () => ({ ok: true, value: kept }),
    'acceptance.sitting.start': () => now({ checks: fresh(rows) }),
    'acceptance.sitting.answer': answer as Handler,
    'acceptance.sitting.send': () => {
      const went = kept.checks.filter((each) => each.answer === 'yes' || each.answer === 'wrong').length
      keep({ checks: [] })
      return { ok: true, value: { state: kept, sent: went, held: 0, refused: 0 } }
    },
    'projects.list': () => ({ ok: true, value: { projects: [{ id: DEMO, name: 'Demo shop', path: '/projects/demo', branch: 'main' }], activeId: null, revision: 1 } }),
    'autopilot.state': () => ({ ok: true, value: { projectId: DEMO, revision: 1, status: 'stopped' } }),
    'checks.repos': () => ({ ok: true, value: { mode: 'full', repos: [] } }),
    'workflow.open': () => ({ ok: true, value: { root: '/projects/demo', epics: [], tickets: [], error: null, branchErrors: [], repoUrl: null } }),
    'epic.read': () => epicRead(),
    'update.state': () => ({ ok: true, value: { enabled: false, checking: false, available: null, running: null, build: { phase: 'idle' } } }),
    'images.status': () => ({ ok: true, value: 'missing' }),
    'linked.state': () => ({ ok: true, value: { revision: 1, machines: [] } }),
    ...over,
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      return (answers[channel]?.(input as never) ?? { ok: true, value: null }) as never
    },
    on: (channel, handler) => {
      id += 1
      handlers.set(id, { channel, handler: handler as (payload: unknown) => void })
      return id
    },
    off: (each) => void handlers.delete(each),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

async function show(): Promise<void> {
  const { AcceptanceView } = await import('../../src/renderer/acceptance/AcceptanceView')
  render(<AcceptanceView />)
}
const click = async (testId: string): Promise<void> => {
  fireEvent.click(await screen.findByTestId(testId))
}
const begin = async (): Promise<void> => {
  await show()
  await click('sitting-start')
  await screen.findByTestId('sitting-check')
}
const title = (): string => screen.getByTestId('sitting-title').textContent
const inactive = (testId: string): boolean => screen.getByTestId(testId).getAttribute('aria-disabled') === 'true'
const active = (testId: string): Promise<void> => waitFor(() => expect(inactive(testId)).toBe(false))
const sent = (channel: string): unknown[] => calls.filter((each) => each.channel === channel).map(({ input }) => input)
const groups = (): Record<string, string[]> => Object.fromEntries(screen.getAllByTestId('sitting-group').map((group) => [within(group).getByRole('heading').textContent, within(group).getAllByTestId('sitting-row').map((each) => each.textContent)]))

beforeAll(async () => {
  await import('../../src/renderer/acceptance/AcceptanceView')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
})

describe('the list', () => {
  it('the strip counts what is ready, and the three groups say the rest, with the reason', async () => {
    const PC = row(5, 1, '(manual) The tray icon stays', { state: 'cannot', title: 'The tray icon stays', reason: 'machine', why: 'Only Windows has the tray' }, { item: item(1, '(manual) The tray icon stays', { needs: { platform: 'windows', copy: null } }) })
    const SCREEN = row(5, 2, '(manual) The list opens', { state: 'cannot', title: 'The list opens', reason: 'live', why: 'The list fills while a model works' })
    const BROKEN = row(6, 1, '(manual) An empty search', { state: 'broken', title: null, file: 'shop/checks/06-1.json', step: 'look', error: 'look is missing' })
    preload(queue([CARTS, PC, BROKEN], [WHOLE, SCREEN]))
    await show()
    expect((await screen.findByTestId('sitting-start')).textContent).toBe('Start checking, 2 checks')
    expect(screen.getByTestId('sitting-hero').textContent).toContain('2 checks are ready for you')
    expect(groups()).toEqual({
      'worfy can open these 2': ['Carts are kept for 30 daysDemo shop · shop 03 · 1Text to read', 'The whole EpicDemo shop · shop 09 · 1The whole Epic'],
      'These need more than a screen 2': ['The tray icon staysDemo shop · shop 05 · 1Only Windows has the trayNeeds the PC', 'The list opensDemo shop · shop 05 · 2The list fills while a model worksNeeds a real Session'],
      'Could not be prepared 1': ['An empty searchDemo shop · shop 06 · 1look: look is missingAsk the agent to fix it'],
    })
    // The groups of the queue and the pane stand below, as before.
    expect(screen.getAllByTestId('acceptance-group').map((group) => group.dataset.group)).toEqual(['ready', 'work'])
    expect(screen.getByTestId('acceptance-pane')).toBeTruthy()
  })

  it('without one recipe there is neither the strip nor the groups', async () => {
    preload(queue([row(3, 1, '(manual) Look at it', undefined)]))
    await show()
    await screen.findByTestId('acceptance-pane')
    expect(screen.queryByTestId('sitting-strip')).toBeNull()
  })

  it('a window on a Linked machine asks for no Sitting and shows nothing of it', async () => {
    window.history.replaceState(null, '', '/?machine=pc-1')
    preload(queue([CARTS]), { 'linked.invoke': (({ channel }: { channel: string }) => ({ ok: true, value: { ok: true, value: channel === 'acceptance.get' ? queue([CARTS]) : channel === 'projects.list' ? { projects: [], activeId: null, revision: 1 } : channel === 'autopilot.state' ? { projectId: DEMO, revision: 1, status: 'stopped' } : null } })) as unknown as Handler })
    await show()
    await screen.findByTestId('acceptance-pane')
    expect(screen.queryByTestId('sitting-strip')).toBeNull()
    expect(sent('acceptance.sitting.get')).toEqual([])
  })

  it('the Orchestrator is asked to mend a broken one, and not while Autopilot runs', async () => {
    const BROKEN = row(6, 1, '(manual) An empty search', { state: 'broken', title: null, file: 'shop/checks/06-1.json', step: 'look', error: 'look is missing' })
    preload(queue([BROKEN]))
    await show()
    await click('sitting-ask-fix')
    await waitFor(() => expect(screen.getByTestId('sitting-ask-fix').textContent).toBe('Asked'))
    expect(sent('acceptance.askToFix')).toEqual([{ projectId: DEMO, epic: 'shop', num: 6, item: 1 }])
    // Another fault of the same check has not been told yet.
    act(() => change(queue([{ ...BROKEN, recipe: { ...BROKEN.recipe!, step: 'open', error: 'no section' } as AcceptanceRecipe }])))
    expect([screen.getByTestId('sitting-ask-fix').textContent, inactive('sitting-ask-fix')]).toEqual(['Ask the agent to fix it', false])
    act(() => emit('autopilot.changed', { projectId: DEMO, revision: 2, status: 'running' }))
    expect(inactive('sitting-ask-fix')).toBe(true)
  })
})

describe('one check', () => {
  it('Yes and "Something is wrong" are inactive until the place is shown; Skip never is', async () => {
    let read: (result: IpcResult<unknown>) => void = () => undefined
    preload(queue([CARTS]), { 'epic.read': () => new Promise((resolve) => (read = resolve)) })
    await begin()
    expect([inactive('sitting-yes'), inactive('sitting-wrong'), inactive('sitting-skip')]).toEqual([true, true, false])
    fireEvent.click(screen.getByTestId('sitting-yes'))
    fireEvent.click(screen.getByTestId('sitting-wrong'))
    expect(sent('acceptance.sitting.answer')).toEqual([])
    expect(screen.queryByTestId('sitting-words')).toBeNull()
    read(epicRead())
    await active('sitting-yes')
    const document = screen.getByTestId('sitting-document').textContent
    expect(document).toContain('A cart is kept for 30 days.')
    expect(document).not.toContain('Not this.')
    expect(screen.getByTestId('sitting-prepared').textContent).toBe('Found the decisionOpened spec.md, "Carts"No screen here. Nobody has judged the result yet: that is your answer.')
    expect(screen.getByTestId('sitting-check').textContent).not.toMatch(/works|passed/iu)
  })

  it('an answer opens the next check with the focus on its title: Enter there answers nothing', async () => {
    preload(queue([CARTS, MAIL]))
    await begin()
    await active('sitting-yes')
    screen.getByTestId('sitting-yes').focus()
    await click('sitting-yes')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    expect(document.activeElement).toBe(screen.getByTestId('sitting-title'))
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    fireEvent.keyUp(document.activeElement!, { key: 'Enter' })
    expect(sent('acceptance.sitting.answer')).toEqual([{ id: '3.1', version: 1, answer: { kind: 'yes', itemText: CARTS.item.text, shown: 'spec.md, "Carts"', commit: COMMIT } }])
  })

  it('pictures are shown side by side with their theme and commit, and all of them before an answer', async () => {
    preload(queue([MAIL]))
    await begin()
    const shown = within(await screen.findByTestId('sitting-pictures'))
    expect(shown.getAllByTestId('sitting-picture').map((each) => each.textContent)).toEqual(['Light', 'Dark'])
    expect(screen.getByTestId('sitting-pictures').textContent).toContain(`2 pictures of commit ${COMMIT}`)
    const [light, dark] = shown.getAllByRole('img')
    fireEvent.load(light!)
    expect(inactive('sitting-yes')).toBe(true)
    fireEvent.load(dark!)
    await active('sitting-yes')
    fireEvent.click(shown.getByRole('button', { name: 'Open b.png' }))
    expect(await screen.findByTestId('image-overlay')).toBeTruthy()
  })

  it('"Something is wrong" is not saved without words, and goes with the step the person chose', async () => {
    preload(queue([CARTS]))
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    const words = screen.getByTestId<HTMLTextAreaElement>('sitting-words')
    expect(document.activeElement).toBe(words)
    expect(inactive('sitting-save')).toBe(true)
    fireEvent.change(words, { target: { value: '   ' } })
    fireEvent.click(screen.getByTestId('sitting-save'))
    expect(sent('acceptance.sitting.answer')).toEqual([])
    fireEvent.change(words, { target: { value: 'Say 7 days' } })
    fireEvent.click(screen.getByRole('button', { name: 'Step 2' }))
    await waitFor(() => expect(screen.getByTestId('sitting-goes').children).toHaveLength(2))
    expect(screen.getByTestId('sitting-goes').textContent).toBe('Goes with it: spec.md, "Carts", step 2, commit abcdef1.Your words go into the repository with the owner-check line')
    fireEvent.click(screen.getByTestId('sitting-save'))
    expect(await screen.findByTestId('sitting-summary')).toBeTruthy()
    expect(sent('acceptance.sitting.answer')).toMatchObject([{ answer: { kind: 'wrong', words: 'Say 7 days', step: 2, commit: COMMIT } }])
  })

  it('an answer main refuses leaves the check and the words on the screen', async () => {
    preload(queue([CARTS, MAIL]), { 'acceptance.sitting.answer': () => ({ ok: false, error: 'Your answers could not be kept on this computer: no space left' }) })
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'Say 7 days' } })
    fireEvent.click(screen.getByTestId('sitting-save'))
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await waitFor(() => expect(JSON.stringify(toasts.getState().toasts)).toContain('no space left'))
    await waitFor(() => expect(inactive('sitting-save')).toBe(false))
    expect(title()).toBe('Carts are kept for 30 days')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('Say 7 days')
  })

  it('a place that is not there leaves the Sitting: the next check opens, and it says why in the summary', async () => {
    preload(queue([row(3, 1, '(manual) Carts are kept for 30 days', text('Carts', '## Gone')), MAIL]))
    await begin()
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    expect(sent('acceptance.sitting.answer')).toMatchObject([{ id: '3.1', answer: { kind: 'broken', step: 'open.section', error: 'spec.md has no section "## Gone", or more than one' } }])
    // A picture that is not there does the same.
    const [light] = within(await screen.findByTestId('sitting-pictures')).getAllByRole('img')
    fireEvent.error(light!)
    expect((await screen.findByTestId('sitting-summary')).textContent).toContain('spec.md has no section')
    expect(screen.getAllByTestId('sitting-summary-row').map((each) => each.dataset.answer)).toEqual(['broken', 'broken'])
  })

  it('says why the place did not open when main did not take that, and Skip still goes on', async () => {
    preload(queue([row(3, 1, '(manual) Carts are kept for 30 days', text('Carts', '## Gone')), MAIL]), { 'acceptance.sitting.answer': (({ answer }: InvokeInput<'acceptance.sitting.answer'>) => {
      if (answer.kind === 'broken') return { ok: false, error: 'The answers changed in another window: look again' }
      kept = { ...kept, version: kept.version + 1, checks: kept.checks.map((each) => (each.item === 1 ? { ...each, answer: answer.kind } : each)) }
      return { ok: true, value: kept }
    }) as Handler })
    await begin()
    expect((await screen.findByTestId('sitting-note')).textContent).toBe('spec.md has no section "## Gone", or more than one')
    expect(inactive('sitting-yes')).toBe(true)
    await click('sitting-skip')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
  })

  it('a recipe found broken after the Sitting began takes its check into "Could not be prepared" and the Sitting goes on', async () => {
    preload(queue([CARTS, MAIL]), {}, { version: 1, checks: fresh([CARTS, MAIL]) })
    state = queue([row(3, 1, CARTS.item.text, { state: 'broken', title: null, file: 'shop/checks/03-1.json', step: 'item', error: 'the text of the check changed' }), MAIL])
    await show()
    await click('sitting-continue')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    fireEvent.click(screen.getByTestId('sitting-later'))
    expect(groups()['Could not be prepared 1']).toHaveLength(1)
  })

  it('while the answers are on their way the summary does not call them decided in the panes; before Send it does', async () => {
    const sentRow = row(3, 1, CARTS.item.text, undefined, { sent: { verdict: 'pass', at: '2026-12-31T08:00:00.000Z', state: 'sent' } as AcceptanceItemRow['sent'] })
    const given = fresh([CARTS]).map((each) => ({ ...each, ...YES }))
    preload(queue([sentRow, MAIL]), {}, { version: 1, checks: given })
    await show()
    await click('sitting-review')
    const words = (): string => screen.getByTestId('sitting-summary-row').textContent
    expect(words()).toContain('This check has a Pass or a Fail already')
    act(() => emit('acceptance.sitting.changed', { version: 1, checks: given, held: [], sending: true, unread: [] }))
    expect(screen.getByTestId('sitting-send').textContent).toBe('Sending…')
    expect(words()).not.toContain('This check has a Pass or a Fail already')
  })

  it('a check passed or failed in the panes meanwhile says so instead of loading for ever', async () => {
    const sentRow = row(3, 1, CARTS.item.text, undefined, { sent: { verdict: 'pass', at: '2026-12-31T08:00:00.000Z', state: 'sent' } as AcceptanceItemRow['sent'] })
    const failedRow = row(3, 2, MAIL.item.text, undefined, { item: { ...MAIL.item, state: 'failed' } })
    preload(queue([sentRow, failedRow]), {}, { version: 1, checks: fresh([CARTS, MAIL]) })
    await show()
    await click('sitting-continue')
    expect((await screen.findByTestId('sitting-note')).textContent).toBe('This check has a Pass or a Fail already: skip it here')
    expect(inactive('sitting-yes')).toBe(true)
    await click('sitting-skip')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    expect(screen.getByTestId('sitting-note').textContent).toContain('skip it here')
  })

  it('a read main refused is said with Retry, and answers wait', async () => {
    let refuse = true
    preload(queue([CARTS]), { 'epic.read': () => (refuse ? { ok: false, error: 'git did not answer' } : epicRead()) })
    await begin()
    const failed = await screen.findByTestId('load-failed')
    expect(failed.textContent).toContain('spec.md could not be read: git did not answer')
    expect(inactive('sitting-yes')).toBe(true)
    refuse = false
    fireEvent.click(within(failed).getByRole('button', { name: 'Retry' }))
    await active('sitting-yes')
    expect(sent('acceptance.sitting.answer')).toEqual([])
  })

  it('reads a Ticket by its number and an ADR by its own', async () => {
    preload(queue([row(3, 1, '(manual) The Ticket', text('The Ticket', '## Result', 'ticket')), row(3, 2, '(manual) The ADR', text('The ADR', '## Rule', 'adr'))]), {
      'tickets.read': (({ slug }: { slug: string }) => ({ ok: true, value: { path: '/x/04-mail.md', relative: 'x/04-mail.md', text: `## Result\n\nThe mail of ${slug}` } })) as unknown as Handler,
      'docs.adrs': () => ({ ok: true, value: { adrs: [{ path: 'docs/adr/0007-carts.md', number: '0007', title: 'Carts', status: null, version: 'v' }] } }),
      'docs.read': (({ path }: { path: string }) => ({ ok: true, value: { path, text: '## Rule\n\nOne rule for both' } })) as unknown as Handler,
    })
    await begin()
    await waitFor(() => expect(screen.getByTestId('sitting-document').textContent).toContain('The mail of mail'))
    await active('sitting-yes')
    await click('sitting-yes')
    await waitFor(() => expect(screen.getByTestId('sitting-document').textContent).toContain('One rule for both'))
  })

  it('the Epic as a whole comes last, and says first how many of its checks are open, and why', async () => {
    const tickets = [
      { epic: 'shop', num: 3, state: 'done', slug: 'a', evidence: [CARTS.item, item(3, '(manual) Accepted long ago', { checked: true }), item(4, 'Unit test', { manual: false })] },
      { epic: 'shop', num: 5, state: 'work', slug: 'b', blockedParsed: true, blockedNums: [], evidence: [item(1, '(manual) Later')] },
      { epic: 'shop', num: 9, state: 'open', slug: 'c', blockedParsed: true, blockedNums: [], evidence: [WHOLE.item] },
    ]
    preload(queue([WHOLE, CARTS], [row(5, 1, '(manual) Later', undefined)]), { 'workflow.open':() => ({ ok: true, value: { root: '/projects/demo', epics: [], tickets, error: null, branchErrors: [], repoUrl: null } }) }, {})
    await show()
    await screen.findByTestId('sitting-start')
    expect(groups()['worfy can open these 2']!.map((each) => each.slice(0, 14))).toEqual(['Carts are kept', 'The whole Epic'])
    act(() => {
      kept = { ...kept, version: 1, checks: [{ ...fresh([CARTS])[0]!, answer: 'yes' }, ...fresh([WHOLE])] }
      emit('acceptance.sitting.changed', kept)
    })
    await click('sitting-continue')
    const list = await screen.findByTestId('sitting-epic')
    expect(within(list).getByRole('heading').textContent).toBe('1 other check of this Epic is still open')
    expect(within(list).getAllByTestId('sitting-epic-item').map((each) => `${each.dataset.open} ${each.textContent}`)).toEqual(['false 03 · 1Carts are kept for 30 daysYou said Yes: it goes before this one', 'false 03 · 3Accepted long agoAccepted', 'true 05 · 1LaterTicket 05 is in work'])
    // The Epic takes no Yes, with the reason in words; the other two answers stay.
    await active('sitting-wrong')
    expect([inactive('sitting-yes'), screen.getByTestId('sitting-yes').title, screen.getByTestId('sitting-no-yes').textContent, inactive('sitting-skip')]).toEqual([true, '1 other check of this Epic is still open', '1 other check of this Epic is still open', false])
    fireEvent.click(screen.getByTestId('sitting-yes'))
    expect(sent('acceptance.sitting.answer')).toEqual([])
    // The last other check is accepted elsewhere: the Yes is there.
    act(() => change(queue([WHOLE, CARTS])))
    expect(within(list).getByRole('heading').textContent).toBe('Every other check of this Epic has your Yes')
    await active('sitting-yes')
  })
})

describe('a double click', () => {
  /** The second click of a double click on the button that led here: it falls on the button now in the same place. */
  const second = (testId: string): void => void fireEvent.click(screen.getByTestId(testId), { detail: 2 })
  const begun = (...checks: SittingCheck[]): Partial<SittingState> => ({ version: 1, checks })
  const [carts, mail] = fresh([CARTS, MAIL])

  it('on Review answers does not send', async () => {
    preload(queue([CARTS, MAIL]), {}, begun({ ...carts!, ...YES }, { ...mail!, answer: 'skip' }))
    await show()
    await click('sitting-review')
    second('sitting-send')
    expect(sent('acceptance.sitting.send')).toEqual([])
    // Nor does the click on Send, or on Back to the list, touch what comes up there.
    second('sitting-back')
    expect(screen.getByTestId('sitting-summary')).toBeTruthy()
  })

  it.each(['sitting-yes', 'sitting-skip'])('on %s does not answer the next check', async (testId) => {
    preload(queue([CARTS, row(3, 2, '(manual) Mail', text('Mail'))]))
    await begin()
    await active('sitting-yes')
    await click(testId)
    await waitFor(() => expect(title()).toBe('Mail'))
    await active('sitting-yes')
    second(testId)
    expect(sent('acceptance.sitting.answer')).toHaveLength(1)
  })

  it('on "Something is wrong" does not save, and on Save does not answer the next check', async () => {
    preload(queue([CARTS, row(3, 2, '(manual) Mail', text('Mail'))]), {}, begun({ ...carts!, ...WRONG }, ...fresh([row(3, 2, '(manual) Mail', undefined)])))
    await show()
    await click('sitting-review')
    fireEvent.click(within(screen.getAllByTestId('sitting-summary-row')[0]!).getByRole('button'))
    // In the summary it was the link of the row; the check has the bar there.
    second('sitting-later')
    await active('sitting-wrong')
    await click('sitting-wrong')
    // The words of the answer stand in the field: Save is active.
    expect(inactive('sitting-save')).toBe(false)
    second('sitting-save')
    second('sitting-back-to-check')
    expect(sent('acceptance.sitting.answer')).toEqual([])
    await click('sitting-save')
    await waitFor(() => expect(title()).toBe('Mail'))
    await active('sitting-yes')
    second('sitting-yes')
    second('sitting-wrong')
    expect(sent('acceptance.sitting.answer')).toHaveLength(1)
    expect(screen.queryByTestId('sitting-words')).toBeNull()
  })

  it('on a step leaves it chosen; a click on it later takes it back', async () => {
    preload(queue([CARTS]))
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    const step = screen.getByRole('button', { name: 'Step 2' })
    fireEvent.click(step, { detail: 1 })
    fireEvent.click(step, { detail: 2 })
    expect(step.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(step, { detail: 1 })
    expect(step.getAttribute('aria-pressed')).toBe('false')
  })

  it('on "Back to the check" does not open the words again, and on Finish later begins nothing', async () => {
    preload(queue([CARTS, MAIL]))
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    await click('sitting-back-to-check')
    second('sitting-wrong')
    second('sitting-skip')
    expect(screen.queryByTestId('sitting-words')).toBeNull()
    await click('sitting-later')
    second('sitting-continue')
    second('sitting-review')
    expect(screen.getByTestId('acceptance-view')).toBeTruthy()
    expect(sent('acceptance.sitting.answer')).toEqual([])
  })

  it('on Back to the list starts no Sitting; on Start and Continue it does not leave the check', async () => {
    preload(queue([CARTS]), {}, { version: 1, held: [{ ...mail!, answer: 'yes' }] })
    await show()
    await click('sitting-review')
    await click('sitting-back')
    second('sitting-start')
    expect(sent('acceptance.sitting.start')).toEqual([])
    await click('sitting-start')
    await screen.findByTestId('sitting-check')
    second('sitting-later')
    expect(screen.getByTestId('sitting-check')).toBeTruthy()
  })

  it('on Keep my answer does not answer the next check', async () => {
    const [first, next] = [row(3, 1, CARTS.item.text, broke('open.section', 'no section')), row(3, 2, '(manual) Mail', text('Mail'))]
    preload(queue([first, next]), {}, begun({ ...carts!, ...YES }, ...fresh([next])))
    await show()
    await click('sitting-review')
    fireEvent.click(within(screen.getAllByTestId('sitting-summary-row')[0]!).getByRole('button'))
    await click('sitting-keep')
    await waitFor(() => expect(title()).toBe('Mail'))
    await active('sitting-yes')
    const before = sent('acceptance.sitting.answer').length
    second('sitting-yes')
    expect(sent('acceptance.sitting.answer')).toHaveLength(before)
  })
})

describe('an answer whose place does not open any more', () => {
  const [carts, mail] = fresh([CARTS, MAIL])
  /** Opens the answered check from the summary, over a spec without its section. */
  async function reopen(given: Partial<SittingCheck>): Promise<void> {
    preload(queue([row(3, 1, CARTS.item.text, text('Carts are kept for 30 days', '## Gone')), MAIL]), {}, { version: 1, checks: [{ ...carts!, ...given }, mail!] })
    await show()
    await click('sitting-review')
    fireEvent.click(within(screen.getAllByTestId('sitting-summary-row')[0]!).getByRole('button', { name: 'Change' }))
    await screen.findByTestId('sitting-keep')
  }

  it('stays with its words, the reason beside it, and may be kept', async () => {
    await reopen(WRONG)
    await waitFor(() => expect(kept.checks[0]).toMatchObject({ ...WRONG, problem: 'Its place does not open any more: spec.md has no section "## Gone", or more than one' }))
    expect(title()).toBe('(manual) Carts are kept for 30 days'.slice(9))
    expect(screen.getByTestId('sitting-note').textContent).toBe('spec.md has no section "## Gone", or more than one')
    expect(screen.getByTestId('sitting-given').textContent).toBe('Your answer so farSomething is wrong step 2Say 7 daysIts place does not open any more: spec.md has no section "## Gone", or more than one')
    await click('sitting-keep')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    expect(kept.checks[0]).toMatchObject(WRONG)
    expect(sent('acceptance.sitting.answer').map((input) => (input as InvokeInput<'acceptance.sitting.answer'>).answer.kind)).toEqual(['broken'])
  })

  it('says wherever it stands that a picture goes with it', async () => {
    await reopen({ ...WRONG, picture: '0a1b2c3d4e5f6071.png' })
    expect(screen.getByTestId('sitting-given').textContent).toContain('step 2, with a picture of the check windowSay 7 days')
    await active('sitting-wrong')
    await click('sitting-wrong')
    expect(screen.getByTestId('sitting-goes').textContent).toContain('commit abcdef1, a picture of the check window.')
    await click('sitting-back-to-check')
    await click('sitting-later')
    await click('sitting-review')
    expect(screen.getAllByTestId('sitting-summary-row')[0]!.textContent).toContain('With a picture of the check window')
    // Its name is for the Ticket, not for the person.
    expect(document.body.textContent).not.toContain('0a1b2c3d4e5f6071')
  })

  it('may get other words, for the place it was given on', async () => {
    await reopen(WRONG)
    await active('sitting-wrong')
    await click('sitting-wrong')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('Say 7 days')
    expect(screen.getByTestId('sitting-goes').textContent).toContain('Goes with it: spec.md, "Carts", step 2, commit abcdef1.')
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'Say 14 days' } })
    await click('sitting-save')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    expect(sent('acceptance.sitting.answer').at(-1)).toMatchObject({ answer: { kind: 'wrong', words: 'Say 14 days', shown: null } })
  })

  it('may be skipped, and counts in the summary until then', async () => {
    await reopen(YES)
    await waitFor(() => expect(kept.checks[0]!.problem).not.toBeNull())
    await waitFor(() => expect(inactive('sitting-skip')).toBe(false))
    await click('sitting-later')
    await click('sitting-review')
    expect(screen.getByTestId('sitting-send').textContent).toBe('Send 1 answer')
    expect(screen.getAllByTestId('sitting-summary-row')[0]!.textContent).toContain('Its place does not open any more')
    fireEvent.click(within(screen.getAllByTestId('sitting-summary-row')[0]!).getByRole('button', { name: 'Change' }))
    await click('sitting-skip')
    await waitFor(() => expect(kept.checks[0]!.answer).toBe('skip'))
  })

  it('opens again once the place is mended, with the old fault gone', async () => {
    await reopen(YES)
    await waitFor(() => expect(kept.checks[0]!.problem).not.toBeNull())
    act(() => change(queue([CARTS, MAIL])))
    await active('sitting-yes')
    expect(screen.getByTestId('sitting-document').textContent).toContain('A cart is kept for 30 days.')
    expect(screen.getByTestId('sitting-given').textContent).toBe('Your answer so farYes')
  })
})

describe('the check on the screen changes', () => {
  const [carts, mail] = fresh([CARTS, MAIL])

  it('a check that could not be prepared opens once its recipe is mended', async () => {
    preload(queue([row(3, 1, CARTS.item.text, broke('open', 'no section'))]), {}, { version: 1, checks: [{ ...carts!, answer: 'broken', problem: 'no section' }] })
    await show()
    await click('sitting-review')
    expect(screen.getByTestId('sitting-summary-row').textContent).toContain('no section')
    fireEvent.click(within(screen.getByTestId('sitting-summary-row')).getByRole('button', { name: 'Check now' }))
    expect((await screen.findByTestId('sitting-note')).textContent).toBe('no section')
    act(() => change(queue([CARTS])))
    await active('sitting-yes')
    await click('sitting-later')
    await click('sitting-review')
    expect(screen.getByTestId('sitting-summary-row').textContent).not.toContain('no section')
  })

  it('another place is not seen yet: Yes waits until it is shown', async () => {
    let answerTo: ((result: IpcResult<unknown>) => void) | null = null
    let hold = false
    preload(queue([CARTS]), { 'epic.read': () => (hold ? new Promise((resolve) => (answerTo = resolve)) : epicRead()) })
    await begin()
    await active('sitting-yes')
    hold = true
    act(() => change(queue([row(3, 1, CARTS.item.text, text('Carts are kept for 30 days', '## Other'))])))
    expect([inactive('sitting-yes'), inactive('sitting-wrong')]).toEqual([true, true])
    expect(screen.queryByTestId('sitting-document')).toBeNull()
    await waitFor(() => expect(answerTo).not.toBeNull())
    answerTo!(epicRead())
    await active('sitting-yes')
    expect(screen.getByTestId('sitting-document').textContent).toContain('Not this.')
    // The same place at another commit stays on the screen and stays seen.
    act(() => change(queue([row(3, 1, CARTS.item.text, { ...text('Carts are kept for 30 days', '## Other'), commit: 'fedcba9' })])))
    expect(inactive('sitting-yes')).toBe(false)
  })

  it('other pictures are not seen yet either', async () => {
    preload(queue([MAIL]))
    await begin()
    for (const image of within(await screen.findByTestId('sitting-pictures')).getAllByRole('img')) fireEvent.load(image)
    await active('sitting-yes')
    act(() => change(queue([{ ...MAIL, recipe: { ...pictures('The mail reads well'), pictures: [{ file: 'shop/evidence/c.png', theme: 'light' }] } as AcceptanceReady }])))
    expect(inactive('sitting-yes')).toBe(true)
    fireEvent.load(within(await screen.findByTestId('sitting-pictures')).getByRole('img'))
    await active('sitting-yes')
  })

  it.each([
    ['its Ticket is not ready', row(3, 1, CARTS.item.text, { state: 'later', why: 'Ticket 03 waits for other Tickets' }), 'This check cannot be looked at now: Ticket 03 waits for other Tickets'],
    ['it needs more than a screen', row(3, 1, CARTS.item.text, { state: 'cannot', title: null, reason: 'time', why: 'Seven days of use' }), 'Needs time: Seven days of use'],
    ['its recipe line is gone', { ...row(3, 1, CARTS.item.text, undefined), item: { ...CARTS.item, check: undefined } }, 'This check has no Check recipe any more'],
    ['it waits no more', null, 'This check does not wait for you any more'],
  ])('says why there is nothing to look at when %s, and Skip goes on', async (_what, now, words) => {
    preload(queue(now === null ? [MAIL] : [now, MAIL]), {}, { version: 1, checks: [carts!, mail!] })
    await show()
    await click('sitting-continue')
    expect((await screen.findByTestId('sitting-note')).textContent).toBe(words)
    expect([inactive('sitting-yes'), inactive('sitting-wrong')]).toEqual([true, true])
    await click('sitting-skip')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
  })

  it('a recipe on its way is outlines, and Tickets that did not read are said as that', async () => {
    preload(queue([row(3, 1, CARTS.item.text, undefined)]), {}, { version: 1, checks: [carts!] })
    await show()
    await click('sitting-review')
    fireEvent.click(within(screen.getByTestId('sitting-summary-row')).getByRole('button'))
    expect(screen.queryByTestId('sitting-note')).toBeNull()
    act(() => change({ ...queue([]), unread: [{ projectId: DEMO, projectName: 'Demo shop', reason: 'git timed out' }] }))
    expect(screen.getByTestId('sitting-note').textContent).toBe('The Tickets of Demo shop could not be read: git timed out')
  })

  it.each([
    ['its Ticket is taken', queue([row(3, 1, CARTS.item.text, { state: 'later', why: 'Ticket 03 is in work' }), MAIL]), 'This check cannot be looked at now: Ticket 03 is in work'],
    ['its recipe breaks', queue([row(3, 1, CARTS.item.text, broke('open', 'no section')), MAIL]), 'no section'],
    ['its Tickets do not read', { ...queue([]), unread: [{ projectId: DEMO, projectName: 'Demo shop', reason: 'git timed out' }] }, 'The Tickets of Demo shop could not be read: git timed out'],
    ['it waits no more', queue([MAIL]), 'This check does not wait for you any more'],
  ])('the words being typed stay on the screen with the focus when %s', async (_what, now, why) => {
    preload(queue([CARTS, MAIL]))
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'Half a thought' } })
    act(() => change(now))
    expect(screen.getByTestId('sitting-note').textContent).toBe(why)
    const field = screen.getByTestId<HTMLTextAreaElement>('sitting-words')
    expect([field.value, document.activeElement === field, inactive('sitting-save'), screen.getByTestId('sitting-save').title]).toEqual(['Half a thought', true, true, why])
    fireEvent.click(screen.getByTestId('sitting-save'))
    expect(sent('acceptance.sitting.answer')).toEqual([])
    // Beside Skip they are still there to be copied.
    await click('sitting-back-to-check')
    expect(screen.getByTestId('sitting-unsaved').textContent).toBe('Your words, not savedHalf a thought')
    expect(document.activeElement).toBe(screen.getByTestId('sitting-title'))
    // The place opens again, and is shown again before an answer.
    act(() => change(queue([CARTS, MAIL])))
    expect(inactive('sitting-yes')).toBe(true)
    await active('sitting-wrong')
    expect(screen.queryByTestId('sitting-unsaved')).toBeNull()
    await click('sitting-wrong')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('Half a thought')
  })

  it('an answer stays to be kept while the Tickets do not read; nothing says that the check changed', async () => {
    preload({ ...queue([]), unread: [{ projectId: DEMO, projectName: 'Demo shop', reason: 'git timed out' }] }, {}, { version: 1, checks: [{ ...carts!, ...WRONG }, mail!] })
    await show()
    await click('sitting-review')
    fireEvent.click(within(screen.getAllByTestId('sitting-summary-row')[0]!).getByRole('button', { name: 'Change' }))
    expect(screen.queryByTestId('sitting-changed')).toBeNull()
    expect(screen.getByTestId('sitting-given').textContent).toContain('Say 7 days')
    await click('sitting-keep')
    expect(kept.checks[0]).toMatchObject(WRONG)
    expect(sent('acceptance.sitting.answer')).toEqual([])
    // An item that waits no more did not change either: its answer is shown, and cannot be kept.
    act(() => change(queue([MAIL])))
    fireEvent.click(screen.getByRole('button', { name: 'Check 1, Something is wrong' }))
    expect([screen.queryByTestId('sitting-changed'), screen.queryByTestId('sitting-keep')]).toEqual([null, null])
    expect(screen.getByTestId('sitting-given').textContent).toContain('Say 7 days')
  })

  it('words typed while the answer is saved are not lost', async () => {
    let saved: ((result: IpcResult<unknown>) => void) | null = null
    preload(queue([CARTS, MAIL]), { 'acceptance.sitting.answer': () => new Promise((resolve) => (saved = resolve)) })
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'First' } })
    await click('sitting-save')
    await waitFor(() => expect(saved).not.toBeNull())
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'First, and more' } })
    kept = { ...kept, version: kept.version + 1, checks: kept.checks.map((each) => (each.item === 1 ? { ...each, ...WRONG, words: 'First', step: null } : each)) }
    saved!({ ok: true, value: kept })
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    fireEvent.click(screen.getByRole('button', { name: 'Check 1, Something is wrong' }))
    await active('sitting-wrong')
    await click('sitting-wrong')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('First, and more')
  })

  it('an item that moved keeps its answer and its words; one in its place gets neither', async () => {
    preload(queue([CARTS, MAIL]))
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'Half a thought' } })
    const NEW = row(3, 1, '(manual) Another check', text('Another check'))
    const MOVED = { ...CARTS, item: { ...CARTS.item, index: 2 } }
    act(() => change(queue([NEW, MOVED])))
    expect(title()).toBe('Carts are kept for 30 days')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('Half a thought')
    await click('sitting-save')
    await waitFor(() => expect(kept.checks[0]).toMatchObject({ text: CARTS.item.text, words: 'Half a thought' }))
    await click('sitting-later')
    expect(groups()['worfy can open these 2']!.map((each) => /Something is wrong|Text to read/u.exec(each)?.[0])).toEqual(['Text to read', 'Something is wrong'])
  })

  it('an item with other words says that it changed, shows the answer under the old ones, and is answered anew', async () => {
    preload(queue([CARTS, MAIL]), {}, { version: 1, checks: [{ ...carts!, ...WRONG }, { ...mail!, answer: 'skip' }] })
    await show()
    act(() => change(queue([row(3, 1, '(manual) Carts are kept for 7 days', text('Carts are kept for 7 days')), MAIL])))
    await click('sitting-review')
    const [first] = screen.getAllByTestId('sitting-summary-row')
    expect(first!.textContent).toContain('Carts are kept for 30 days')
    expect(first!.textContent).toContain('This check changed: look again')
    // Nothing else is answered: nothing can go.
    expect([screen.getByTestId('sitting-send').textContent, inactive('sitting-send'), screen.getByTestId('sitting-send').title]).toEqual(['Finish', true, 'No answer can go as it is: change it or skip its check'])
    fireEvent.click(within(first!).getByRole('button', { name: 'Change' }))
    expect(screen.getByTestId('sitting-changed').textContent).toBe('This check changed: look againBefore: “Carts are kept for 30 days”Something is wrong step 2Say 7 days')
    await active('sitting-wrong')
    await click('sitting-wrong')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('')
    await click('sitting-back-to-check')
    await click('sitting-yes')
    await waitFor(() => expect(kept.checks[0]).toMatchObject({ answer: 'yes', text: '(manual) Carts are kept for 7 days' }))
  })
})

describe('the way back to the list', () => {
  const [carts] = fresh([CARTS])

  it('Finish later and Back to the list put the focus on the heading of the view', async () => {
    preload(queue([CARTS, MAIL]))
    await begin()
    await click('sitting-later')
    const heading = screen.getByRole('heading', { name: 'Acceptance' })
    expect(document.activeElement).toBe(heading)
    await click('sitting-review')
    expect(document.activeElement).not.toBe(heading)
    await click('sitting-back')
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Acceptance' }))
  })

  it('an item asked for from elsewhere opens the list on it, and the words typed stay', async () => {
    const scrolled: string[] = []
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.key ?? '')
    }
    preload(queue([CARTS, MAIL]))
    await begin()
    await active('sitting-wrong')
    await click('sitting-wrong')
    fireEvent.change(screen.getByTestId('sitting-words'), { target: { value: 'Half a thought' } })
    const { focusAcceptance } = await import('../../src/renderer/acceptance/useAcceptance')
    scrolled.length = 0
    act(() => void expect(focusAcceptance({ projectId: DEMO, epic: 'shop', num: 3, item: 2 })).toBe(true))
    expect(screen.queryByTestId('sitting-check')).toBeNull()
    expect(screen.getByTestId('acceptance-pane').dataset.key).toBe(`${DEMO}\nshop\n3\n2`)
    expect(scrolled).toContain(`${DEMO}\nshop\n3\n2`)
    await click('sitting-continue')
    await active('sitting-wrong')
    await click('sitting-wrong')
    expect(screen.getByTestId<HTMLTextAreaElement>('sitting-words').value).toBe('Half a thought')
    // A row the queue does not have leaves the check where it is.
    act(() => void expect(focusAcceptance({ projectId: DEMO, epic: 'shop', num: 99 })).toBe(false))
    expect(screen.getByTestId('sitting-check')).toBeTruthy()
  })

  it('counts what was answered, not what was skipped', async () => {
    preload(queue([CARTS, MAIL]), {}, { version: 1, checks: [{ ...carts!, ...YES }, { ...fresh([MAIL])[0]!, answer: 'skip' }] })
    await show()
    expect((await screen.findByTestId('sitting-hero')).textContent).toContain('You answered 1 of 2 checks')
    act(() => keep({ checks: [{ ...carts!, ...YES }] }))
    expect(screen.getByTestId('sitting-hero').textContent).toContain('You answered 1 check')
  })

  it('names a Project whose kept answers did not read, and starts without its checks', async () => {
    preload(queue([CARTS]), {}, { unread: [{ projectId: DEMO, projectName: 'Demo shop', reason: 'EACCES' }] })
    await show()
    expect((await screen.findByTestId('sitting-unread')).textContent).toBe('The answers kept for Demo shop could not be read on this computer: EACCES. Its checks wait until they can be.')
    expect(screen.queryByTestId('sitting-start')).toBeNull()
  })

  it('a check that waits for its Ticket alone brings no strip', async () => {
    preload(queue([], [row(3, 1, CARTS.item.text, { state: 'later', why: 'Ticket 03 is in work' })]))
    await show()
    await screen.findAllByTestId('acceptance-group')
    expect(screen.queryByTestId('sitting-strip')).toBeNull()
  })
})

describe('a check of a screen, in the second window (ticket 06)', () => {
  const appOf = (title: string, data: string | null = 'data/long-talk'): AcceptanceReady => ({ ...shared(title), place: 'app', open: { view: 'session', session: 'Prices' }, data })
  const LIST = row(3, 1, '(manual) The list opens', appOf('The list opens'))
  const MENU = row(3, 2, '(manual) The menu opens', appOf('The menu opens'))
  const NONE: CheckCopyState = { check: null, state: null, build: 'fedcba9', left: null }
  /** main's second window: `now` is what it says of it. */
  let copy: CheckCopyState
  const now = (over: Partial<CheckCopyState>): void => {
    copy = { ...NONE, ...over }
    act(() => emit('checkCopy.changed', copy))
  }
  const open = (rows: AcceptanceRow[], over: Record<string, Handler> = {}): void => {
    copy = NONE
    preload(queue(rows), {
      'checkCopy.get': () => ({ ok: true, value: copy }),
      'checkCopy.open': (({ check }: { check: string }) => {
        now({ check, state: 'opening' })
        return { ok: true, value: copy }
      }) as Handler,
      ...over,
    })
  }
  const place = (): string => screen.getByTestId('sitting-window').textContent

  it('opens by its button, and is answered here once the view stands there', async () => {
    open([LIST])
    await begin()
    expect(place()).toBe('This check opens in a second worfyIts data is made up: none of your Projects and Sessions is in it.Open the check window')
    expect(sent('checkCopy.open')).toEqual([])
    expect([inactive('sitting-yes'), inactive('sitting-wrong'), inactive('sitting-skip')]).toEqual([true, true, false])
    await click('sitting-open-window')
    await waitFor(() => expect(place()).toContain('Opening…'))
    expect(sent('checkCopy.open')).toEqual([{ check: '3.1' }])
    fireEvent.click(screen.getByTestId('sitting-open-window'))
    expect([sent('checkCopy.open').length, inactive('sitting-yes')]).toEqual([1, true])
    now({ check: '3.1', state: 'shown' })
    await active('sitting-yes')
    expect(screen.getByTestId('sitting-prepared').textContent).toContain('A second worfy with the made-up data "long-talk"')
    await click('sitting-yes')
    await screen.findByTestId('sitting-summary')
    expect(sent('acceptance.sitting.answer')).toEqual([{ id: '3.1', version: 1, answer: { kind: 'yes', itemText: LIST.item.text, shown: 'long-talk', commit: 'fedcba9' } }])
  })

  it('closed by the person it has no answer, and opens again', async () => {
    open([LIST])
    await begin()
    now({ check: '3.1', state: 'closed' })
    expect(place()).toContain('The check window is closed')
    expect([title(), inactive('sitting-yes')]).toEqual(['The list opens', true])
    expect(screen.getByTestId('sitting-open-window').textContent).toBe('Open it again')
    await click('sitting-open-window')
    await waitFor(() => expect(sent('checkCopy.open')).toEqual([{ check: '3.1' }]))
  })

  it('an answer given there opens the next check here, and leaves alone a person who looks at another', async () => {
    open([LIST, MENU, MAIL])
    await begin()
    // The answers of the Sitting are main's: the view only goes on.
    act(() => keep({ checks: kept.checks.map((each) => (each.id === '3.1' ? { ...each, answer: 'yes' as const, shown: 'long-talk' } : each)) }))
    expect(title()).toBe('The list opens')
    now({ check: '3.2', state: 'opening', left: '3.1' })
    await waitFor(() => expect(title()).not.toBe('The list opens'))
    const next = title()
    now({ left: '3.1' })
    expect(title()).toBe(next)
  })

  it('goes with the checks: Finish later closes it, once', async () => {
    open([LIST])
    await begin()
    now({ check: '3.1', state: 'shown' })
    await click('sitting-later')
    await screen.findByTestId('acceptance-pane')
    await waitFor(() => expect(sent('checkCopy.close')).toHaveLength(1))
  })

  it('says why it did not open', async () => {
    open([LIST], { 'checkCopy.open': () => ({ ok: false, error: 'The check changed: look at it again' }) })
    await begin()
    await click('sitting-open-window')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await waitFor(() => expect(JSON.stringify(toasts.getState().toasts)).toContain('The check changed'))
    expect(place()).toContain('Open the check window')
  })
})

describe('the pause and the end', () => {
  const answeredBoth = (): Partial<SittingState> => {
    const [carts, mail] = fresh([CARTS, MAIL])
    return { version: 3, checks: [{ ...carts!, answer: 'yes' }, { ...mail!, answer: 'wrong', words: 'The button is grey', step: 1 }, ...fresh([WHOLE])] }
  }

  it('Finish later keeps the place: "You stopped at check 2 of 2", Review answers and Continue', async () => {
    preload(queue([CARTS, MAIL]))
    await begin()
    await active('sitting-yes')
    await click('sitting-yes')
    await waitFor(() => expect(title()).toBe('The mail reads well'))
    await click('sitting-later')
    const hero = screen.getByTestId('sitting-hero').textContent
    expect(hero).toContain('You stopped at check 2 of 2')
    expect(hero).toContain('1 answer is kept on this computer and not sent yet.')
    expect(screen.getByTestId('sitting-continue').textContent).toBe('Continue, 1 left')
    await click('sitting-continue')
    expect(title()).toBe('The mail reads well')
  })

  it('the summary says what the answers do, lets each be changed, and sends them once', async () => {
    preload(queue([CARTS, MAIL, WHOLE]), {}, answeredBoth())
    await show()
    await click('sitting-review')
    expect(screen.getByTestId('sitting-after').textContent).toBe('After you send: 1 check is closed, 1 rework Ticket is made from your words, 1 check stays in the list.')
    const rows = screen.getAllByTestId('sitting-summary-row')
    expect(rows.map((each) => within(each).getByRole('button').textContent)).toEqual(['Change', 'Change', 'Check now'])
    expect(rows[1]!.textContent).toContain('The button is grey')
    fireEvent.click(within(rows[0]!).getByRole('button'))
    expect(title()).toBe('Carts are kept for 30 days')
    fireEvent.click(screen.getByRole('button', { name: 'Check 2, Something is wrong' }))
    expect(title()).toBe('The mail reads well')
    await click('sitting-later')
    await click('sitting-review')
    expect(sent('acceptance.sitting.send')).toEqual([])
    const send = screen.getByTestId('sitting-send')
    expect(send.textContent).toBe('Send 2 answers')
    fireEvent.click(send)
    fireEvent.click(send)
    await waitFor(() => expect(screen.getByTestId('sitting-summary').dataset.sent).toBe('true'))
    expect(sent('acceptance.sitting.send')).toEqual([{ version: 3 }])
    expect(screen.getByTestId('sitting-summary').textContent).toContain('The agents have your 2 answers.')
    await click('sitting-back')
    expect(screen.getByTestId('acceptance-view')).toBeTruthy()
  })

  it.each([
    ['every answer went', { sent: 2, held: 0, refused: 0 }, null],
    ['one was refused', { sent: 1, held: 0, refused: 1 }, '1 answer went, 1 answer could not: the reason is in the list'],
  ])('a Send that ends after the person left the summary leaves them where they are: %s', async (_what, counts, toast) => {
    let done: ((result: IpcResult<unknown>) => void) | null = null
    preload(queue([CARTS, MAIL]), { 'acceptance.sitting.send': () => new Promise((resolve) => (done = resolve)) }, answeredBoth())
    await show()
    await click('sitting-review')
    await click('sitting-send')
    await waitFor(() => expect(done).not.toBeNull())
    await click('sitting-back')
    await act(async () => {
      kept = { ...kept, version: kept.version + 1, checks: counts.refused === 0 ? [] : kept.checks.slice(0, 1) }
      done!({ ok: true, value: { state: kept, ...counts } })
    })
    expect(screen.queryByTestId('sitting-summary')).toBeNull()
    expect(screen.getByTestId('acceptance-view')).toBeTruthy()
    const { toasts } = await import('../../src/renderer/toast/toasts')
    expect(toasts.getState().toasts.map((each) => (each as { text?: string }).text ?? null)).toEqual(toast === null ? [] : [toast])
  })

  it('a Change of a held answer that ends after the person left the summary opens nothing', async () => {
    let done: ((result: IpcResult<unknown>) => void) | null = null
    const [carts] = fresh([CARTS])
    const held = [{ ...carts!, answer: 'yes' as const }]
    preload(queue([CARTS, MAIL]), { 'acceptance.sitting.takeBack': () => new Promise((resolve) => (done = resolve)) }, { version: 1, held })
    await show()
    await click('sitting-review')
    fireEvent.click(within(screen.getByTestId('sitting-summary-row')).getByRole('button', { name: 'Change' }))
    await waitFor(() => expect(done).not.toBeNull())
    await click('sitting-back')
    await act(async () => {
      kept = { ...kept, version: 2, held: [], checks: held }
      done!({ ok: true, value: kept })
    })
    expect(screen.queryByTestId('sitting-check')).toBeNull()
    expect(screen.getByTestId('acceptance-view')).toBeTruthy()
  })

  it('answers that wait for Autopilot are named by Project, and one is taken back by Change', async () => {
    const [carts] = fresh([CARTS])
    const held = [{ ...carts!, answer: 'yes' as const }]
    preload(
      queue([CARTS, MAIL]),
      {
        'acceptance.sitting.takeBack': () => {
          kept = { ...kept, version: kept.version + 1, held: [], checks: held }
          return { ok: true, value: kept }
        },
      },
      { version: 1, held },
    )
    await show()
    expect((await screen.findByTestId('sitting-held')).textContent).toBe('1 answer of Demo shop goes when Autopilot stops')
    // The check whose answer waits is not offered again.
    expect(screen.getByTestId('sitting-start').textContent).toBe('Start checking, 1 check')
    await click('sitting-review')
    fireEvent.click(within(screen.getByTestId('sitting-summary-row')).getByRole('button', { name: 'Change' }))
    expect(await screen.findByTestId('sitting-check')).toBeTruthy()
    expect(title()).toBe('Carts are kept for 30 days')
  })
})
