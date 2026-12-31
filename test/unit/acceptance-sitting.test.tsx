// The Sitting in the Acceptance view (worfy-guided-acceptance ticket 03; Sitting.tsx, CheckPlace.tsx, SittingSummary.tsx, useSitting.ts): the strip
// with its three groups, one check after another, the three answers and the summary. main is a fake preload bridge that
// keeps a Sitting as src/main/acceptance/sitting.ts does. jsdom loads no picture: the test fires its load and its error.
// Every Project, Epic and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcceptanceGroupName, AcceptanceItemRow, AcceptanceReady, AcceptanceRecipe, AcceptanceRow, AcceptanceState, SittingCheck, SittingState } from '../../src/shared/ipc/acceptance'
import type { InvokeInput, IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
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
const fresh = (rows: readonly AcceptanceItemRow[]): SittingCheck[] => rows.map(({ ticket, item: { index } }) => ({ projectId: DEMO, projectName: 'Demo shop', epic: ticket.epic, num: ticket.num, item: index, answer: null, words: '', step: null, commit: null, problem: null }))

/** main: `rows` ready, and the Sitting of them once it begins. */
function preload(next: AcceptanceState, over: Record<string, Handler> = {}, begun: Partial<SittingState> = {}): void {
  state = next
  kept = { version: 0, checks: [], held: [], sending: false, ...begun }
  calls = []
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let id = 0
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const change = (sitting: Partial<SittingState>): IpcResult<unknown> => {
    kept = { ...kept, ...sitting, version: kept.version + 1 }
    emit('acceptance.sitting.changed', kept)
    return { ok: true, value: kept }
  }
  const rows = state.groups.flatMap((group) => group.rows).filter((each): each is AcceptanceItemRow => each.kind === 'item' && each.recipe?.state === 'ready')
  const answers: Record<string, Handler> = {
    'acceptance.get': () => ({ ok: true, value: state }),
    'acceptance.sitting.get': () => ({ ok: true, value: kept }),
    'acceptance.sitting.start': () => change({ checks: fresh(rows) }),
    'acceptance.sitting.answer': (({ num, item: index, version, answer }: InvokeInput<'acceptance.sitting.answer'>) => {
      if (version !== kept.version) return { ok: false, error: 'The answers changed in another window: look again' }
      const words = answer.kind === 'wrong' ? { words: answer.words, step: answer.step } : { words: '', step: null }
      return change({ checks: kept.checks.map((each) => (each.num === num && each.item === index ? { ...each, answer: answer.kind, ...words, problem: answer.kind === 'broken' ? answer.error : null } : each)) })
    }) as Handler,
    'acceptance.sitting.send': () => {
      const sent = kept.checks.filter(({ answer }) => answer === 'yes' || answer === 'wrong').length
      change({ checks: [] })
      return { ok: true, value: { state: kept, sent, held: 0, refused: 0 } }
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
    const SCREEN = row(5, 2, '(manual) The list opens', { state: 'cannot', title: 'The list opens', reason: 'app', why: 'worfy cannot open its own screens for a check yet' })
    const BROKEN = row(6, 1, '(manual) An empty search', { state: 'broken', title: null, file: 'shop/checks/06-1.json', step: 'look', error: 'look is missing' })
    preload(queue([CARTS, PC, BROKEN], [WHOLE, SCREEN]))
    await show()
    expect((await screen.findByTestId('sitting-start')).textContent).toBe('Start checking, 2 checks')
    expect(screen.getByTestId('sitting-hero').textContent).toContain('2 checks are ready for you')
    expect(groups()).toEqual({
      'worfy can open these 2': ['Carts are kept for 30 daysDemo shop · shop 03 · 1Text to read', 'The whole EpicDemo shop · shop 09 · 1The whole Epic'],
      'These need more than a screen 2': ['The tray icon staysDemo shop · shop 05 · 1Only Windows has the trayNeeds the PC', 'The list opensDemo shop · shop 05 · 2worfy cannot open its own screens for a check yetA screen of worfy'],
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
    expect(sent('acceptance.sitting.answer')).toEqual([{ projectId: DEMO, epic: 'shop', num: 3, item: 1, version: 1, answer: { kind: 'yes', itemText: CARTS.item.text, commit: COMMIT } }])
    // The second click of a double click lands on the button in the same place.
    fireEvent.click(screen.getByTestId('sitting-skip'), { detail: 2 })
    expect(sent('acceptance.sitting.answer')).toHaveLength(1)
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
    expect(sent('acceptance.sitting.answer')).toMatchObject([{ num: 3, item: 1, answer: { kind: 'broken', step: 'open.section', error: 'spec.md has no section "## Gone", or more than one' } }])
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
    preload(queue([WHOLE, CARTS]), { 'workflow.open': () => ({ ok: true, value: { root: '/projects/demo', epics: [], tickets, error: null, branchErrors: [], repoUrl: null } }) }, {})
    await show()
    await screen.findByTestId('sitting-start')
    expect(groups()['worfy can open these 2']!.map((each) => each.slice(0, 14))).toEqual(['Carts are kept', 'The whole Epic'])
    act(() => {
      kept = { ...kept, version: 1, checks: [{ ...fresh([CARTS])[0]!, answer: 'yes' }, ...fresh([WHOLE])] }
      emit('acceptance.sitting.changed', kept)
    })
    await click('sitting-continue')
    const list = await screen.findByTestId('sitting-epic')
    expect(within(list).getByRole('heading').textContent).toBe('2 checks of this Epic are still open')
    expect(within(list).getAllByTestId('sitting-epic-item').map((each) => each.textContent)).toEqual(['03 · 1Carts are kept for 30 daysYou answered it here: not sent yet', '03 · 3Accepted long agoAccepted', '05 · 1LaterTicket 05 is not done yet'])
    await active('sitting-yes')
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
