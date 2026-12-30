// Where the Assistant works, in Settings → Assistant (src/renderer/settings/AssistantHomeRow.tsx, AssistantSection.tsx;
// worfy-assistant-home ticket 05; ADR-0129): what each state of the pair shows, what a click asks before main does it, and
// the section of the Machine where the Assistant does not work — the settings of the other one, inactive, but for the two
// that are this Machine's own. The real renderer IPC client over a fake preload; why main holds a button is checked in
// test/unit/assistant-home.test.ts and test/contract/assistant-home-move.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAssistant } from '../../src/renderer/assistant/useAssistant'
import { acceptLinkState } from '../../src/renderer/machines/useMachines'
import AssistantSection from '../../src/renderer/settings/AssistantSection'
import { SettingsShownContext, SHOWN_WHOLE } from '../../src/renderer/settings/search'
import { acceptAppSettings } from '../../src/renderer/settings/useAppSettings'
import { PAIR_ROW } from '../../src/renderer/settings/useAssistantSettings'
import { toasts } from '../../src/renderer/toast/toasts'
import type { PairView } from '../../src/shared/assistant/pair'
import type { AssistantSettingsView, HomeChoice } from '../../src/shared/assistant/settings-view'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LinkState } from '../../src/shared/ipc/link'
import { defaultAppSettings, type AppSettings } from '../../src/shared/settings/app-settings'

const usage = { tokens: 0, calls: 0 }
const period = { from: 0, total: usage, sources: [], wakes: { count: 0, total: usage, byWake: [] }, conversation: usage, summary: usage }
const counters = { shown: 0, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }

const settingsView = (over: Partial<AssistantSettingsView> = {}): AssistantSettingsView => ({
  running: true,
  duties: [{ id: 'waits-for-user', title: 'Waits for you', projectId: null, projectName: null, sources: ['Session'], projects: 'all', enabled: true, thresholdMinutes: 15, actions: [{ action: 'pr-follow', mode: 'ask', allowed: ['ask', 'hand-over'] }], counters, paused: { at: 0, by: 'ignored' } }],
  projects: [{ id: 'p-shop', name: 'shop' }],
  pauseAfter: 5,
  rules: [{ id: 'rule-1', text: 'Do not show Slack mention items in shop', duty: 'source:slack', createdAt: 0 }],
  checks: [{ kind: 'slack', failures: 2, reason: null, nextAt: null, running: false, waitsForLimits: false }],
  jira: { sites: [{ id: 'cloud-a', name: 'acme.example.com', on: true, reason: null }], waiting: [] },
  wakesToday: 3,
  usage: { day: period, week: period, shares: [], estimate: true },
  ...over,
})

/** What the PC goes by; every value is another one than this Mac's own, which is the default. */
const THERE: HomeChoice = {
  assistant: { on: true, dailyWakeLimit: 50, chat: 'own-data' },
  assistantSchedule: { workHours: { days: ['sat'], windows: [{ from: 600, to: 1200 }] }, checks: { slack: { enabled: true, intervalMinutes: 60, sleepOutsideWorkHours: false } } },
}

const PC = { id: 'pc', name: 'PC' }
const paired = (over: Partial<NonNullable<PairView['pair']>> = {}): PairView => ({ self: 'Mac', on: over.here ?? true, pair: { machine: PC, here: true, version: 3, online: true, moving: null, problem: null, move: null, separate: null, ...over }, machines: [] })
const alone = (...machines: PairView['machines']): PairView => ({ self: 'Mac', on: true, pair: null, machines })
/** What the dialogs of paired() say of the pair they tell of. */
const seen = (here = true) => ({ machineId: 'pc', here, version: 3 })

type Answer = { ok: true; value: unknown } | { ok: false; error: string }

let answers: Record<string, () => Answer | Promise<Answer>>
let calls: { channel: string; input: unknown }[]
let revision = 1

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)

beforeEach(() => {
  toasts.setState({ toasts: [] })
  calls = []
  answers = {}
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      return Promise.resolve(answers[channel]?.() ?? { ok: false, error: 'not here' }) as never
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** An answer of main that comes when the test says so. */
function later(): { answer: Promise<Answer>; come(value: unknown): Promise<void> } {
  let give: (value: Answer) => void = () => undefined
  const answer = new Promise<Answer>((resolve) => {
    give = resolve
  })
  return {
    answer,
    come: (value) =>
      act(async () => {
        give({ ok: true, value })
        await answer
      }),
  }
}

/** Main says `assistant.changed`: the window reads anew. */
const changed = (): Promise<void> =>
  act(async () => {
    useAssistant.setState({ view: { ...useAssistant.getState().view } as never })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

interface Shown {
  pair: PairView | Promise<Answer>
  view?: AssistantSettingsView | Promise<Answer>
  own?: Partial<AppSettings>
  /** The label of the one row a search has found. */
  search?: string
}

async function mount({ pair, view = settingsView(), own = {}, search }: Shown): Promise<void> {
  const state: AppSettings = { ...defaultAppSettings(), ...own, revision: (revision += 1) }
  answers['appSettings.get'] = () => ({ ok: true, value: state })
  answers['appSettings.set'] = () => ({ ok: true, value: state })
  answers['assistant.settings'] = () => (view instanceof Promise ? view : { ok: true, value: view })
  answers['assistant.pair'] = () => (pair instanceof Promise ? pair : { ok: true, value: pair })
  answers['assistant.pairNotes'] = () => ({ ok: true, value: { notes: [] } })
  answers['assistant.pairChange'] = () => ({ ok: true, value: undefined })
  acceptAppSettings(state)
  render(
    <SettingsShownContext value={search === undefined ? SHOWN_WHOLE : { whole: false, shows: (...rows) => rows.some((row) => row.label === search) }}>
      <AssistantSection />
    </SettingsShownContext>,
  )
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

const home = () => screen.getByTestId('settings-assistant-pair-home')
const label = (row: HTMLElement) => row.querySelector('.w-setting-row__label')?.textContent
const reason = (row: HTMLElement) => row.querySelector('.w-setting-row__description')?.textContent
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const dialog = () => screen.getByTestId('assistant-pair-dialog')
/** The toasts. */
const said = () => toasts.getState().toasts.map(({ kind, text }) => [kind, text])
const lines = () => within(dialog()).getAllByRole('listitem').map((line) => line.textContent)

/** The state of the link last given: an older one is not taken (acceptLinkState). */
let linkRevision = 0
it('a search of Settings finds the row while a computer is linked, not for a phone alone (worfy-mobile ticket 02)', () => {
  const machine = (platform?: 'ios'): LinkState['linked'][number] => ({ id: platform ?? 'pc', name: 'One', state: 'online', certificateChanged: false, access: 'off', platform })
  const found = (linked: LinkState['linked']): boolean => {
    act(() => acceptLinkState({ revision: ++linkRevision, machine: null, problem: null, listening: true, addresses: [], bonjour: false, linking: { open: false, code: null, expiresAt: null, linked: null, failure: null }, linked, discovered: [], projectsAccess: false, keepAwake: true, tailscale: false }))
    return PAIR_ROW.available()
  }
  expect([found([]), found([machine('ios')]), found([machine('ios'), machine()]), found([])]).toEqual([false, false, true, false])
})

describe('the states of the pair', () => {
  it('no Linked machine: the section is as it was', async () => {
    await mount({ pair: alone() })
    expect(screen.queryByTestId('settings-assistant-pair')).toBeNull()
    expect(screen.getByRole('switch', { name: 'Assistant on this Mac' }).matches(':disabled')).toBe(false)
  })

  it('no pair: a row for each Linked machine, and the reason beside a button that does not work', async () => {
    await mount({ pair: alone({ ...PC, join: null }, { id: 'mini', name: 'Mini', join: 'Mini is offline' }) })
    const rows = screen.getAllByTestId('settings-assistant-pair-machine')
    expect(rows.map(label)).toEqual(['PC has its own Assistant', 'Mini has its own Assistant'])
    expect(rows.map(reason)).toEqual([undefined, 'Mini is offline'])
    expect(rows.map((row) => within(row).getByRole<HTMLButtonElement>('button', { name: 'Use one for both…' }).disabled)).toEqual([false, true])
  })

  it('a pair, the Assistant here', async () => {
    await mount({ pair: paired() })
    expect(label(home())).toBe('Assistant runs on this Mac, for this Mac and PC')
    expect([button('Move to PC').disabled, button('Separate…').disabled]).toEqual([false, false])
    expect(screen.queryByRole('button', { name: 'Run here' })).toBeNull()
  })

  it('a pair, the Assistant there', async () => {
    await mount({ pair: paired({ here: false }), view: settingsView({ home: { machine: 'PC', choice: THERE } }) })
    expect(label(home())).toBe('Assistant runs on PC, for this Mac and PC')
    expect([button('Run here').disabled, button('Separate…').disabled]).toEqual([false, false])
  })

  it.each([
    ['there', {}, 'Moving to PC', 'It takes a moment'],
    ['here', {}, 'Moving to this Mac', 'It takes a moment'],
    ['there', { online: false }, 'Moving to PC', 'It continues when PC is connected'],
    ['here', { online: false, problem: 'Update worfy on Mac' }, 'Moving to this Mac', 'It continues when PC is connected. Last try: Update worfy on Mac'],
    ['there', { problem: 'Update worfy on PC' }, 'Moving to PC', 'Last try: Update worfy on PC. worfy tries again by itself'],
  ] as const)('on its way %s, %o: how it goes on, and no button', async (moving, over, text, note) => {
    await mount({ pair: paired({ moving, here: false, move: 'held', separate: 'held', ...over }) })
    expect([label(home()), reason(home())]).toEqual([text, note])
    expect(within(home()).queryAllByRole('button')).toEqual([])
  })

  it('a move, how it goes on and its end are said by regions that were there before it', async () => {
    await mount({ pair: paired() })
    const regions = within(home()).getAllByRole('status')
    const say = async (pair: PairView): Promise<(string | null)[]> => {
      answers['assistant.pair'] = () => ({ ok: true, value: pair })
      await changed()
      expect(within(home()).getAllByRole('status')).toEqual(regions)
      return regions.map((region) => region.textContent)
    }
    expect(regions.map((region) => region.textContent)).toEqual(['Assistant runs on this Mac, for this Mac and PC', ''])
    expect(await say(paired({ here: false, moving: 'there', problem: 'Update worfy on PC' }))).toEqual(['Moving to PC', 'Last try: Update worfy on PC. worfy tries again by itself'])
    expect(await say(paired({ here: false, version: 4 }))).toEqual(['Assistant runs on PC, for this Mac and PC', ''])
  })

  // worfy-polish ticket 591.
  describe('a pair that was not made turned the Assistant off', () => {
    const off = (over: Partial<PairView> = {}): PairView => ({ ...alone({ ...PC, join: null }), self: 'PC', on: false, offFor: 'Mac', ...over })
    const row = () => screen.queryByTestId('settings-assistant-pair-off')

    it('says why, and turns it on by one click; the focus goes to the block, for the button is gone', async () => {
      await mount({ pair: off() })
      expect([label(row()!), reason(row()!)]).toEqual(['Assistant is off on this PC', 'Mac was to share its Assistant, so this one was turned off, but the two were not joined. It stays off until you turn it on or try again'])
      act(() => button('Turn on').focus())
      fireEvent.click(button('Turn on'))
      await waitFor(() => expect(sent('appSettings.set')).toEqual([{ assistant: { on: true } }]))
      answers['assistant.pair'] = () => ({ ok: true, value: alone({ ...PC, join: null }) })
      await changed()
      expect(row()).toBeNull()
      expect(document.activeElement).toBe(screen.getByRole('group', { name: PAIR_ROW.label }))
    })

    it('stays when main refuses, and a toast says why; what takes the row away later leaves the focus alone', async () => {
      await mount({ pair: off() })
      answers['appSettings.set'] = () => ({ ok: false, error: 'no space' })
      fireEvent.click(button('Turn on'))
      await waitFor(() => expect(said()).toEqual([['error', 'Turn on: no space']]))
      expect(row()).not.toBeNull()
      const elsewhere = document.activeElement
      answers['assistant.pair'] = () => ({ ok: true, value: alone({ ...PC, join: null }) })
      await changed()
      expect([row(), document.activeElement]).toEqual([null, elsewhere])
    })

    it('stands there also when no machine is linked any more', async () => {
      await mount({ pair: off({ machines: [], offFor: 'The other machine' }) })
      expect(reason(row()!)).toMatch(/^The other machine was to share/u)
    })
  })

  it('on a PC the texts say PC', async () => {
    await mount({ pair: { ...paired({ machine: { id: 'mac', name: 'Mac' } }), self: 'PC', machines: [] } })
    expect(label(home())).toBe('Assistant runs on this PC, for this PC and Mac')
    expect(screen.getByRole('switch', { name: 'Assistant on this PC' })).toBeDefined()
    expect(screen.getByRole('combobox', { name: 'Time zone' }).textContent).toContain('This PC\'s zone')
  })

  it('main says that something changed: the pair and the settings are asked again', async () => {
    await mount({ pair: paired() })
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ here: false }) })
    answers['assistant.settings'] = () => ({ ok: true, value: settingsView({ home: { machine: 'PC', choice: THERE } }) })
    await changed()
    expect(label(home())).toBe('Assistant runs on PC, for this Mac and PC')
    expect(screen.getByTestId('settings-assistant-home-note').textContent).toBe('Change these on PC')
  })

  it('an answer that comes after a newer one does not take its place', async () => {
    await mount({ pair: paired() })
    const [pair, view] = [later(), later()]
    answers['assistant.pair'] = () => pair.answer
    answers['assistant.settings'] = () => view.answer
    await changed()
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ here: false }) })
    answers['assistant.settings'] = () => ({ ok: true, value: settingsView({ home: { machine: 'PC', choice: THERE } }) })
    await changed()
    await pair.come(paired())
    await view.come(settingsView())
    expect(label(home())).toBe('Assistant runs on PC, for this Mac and PC')
    expect(screen.getByTestId('settings-assistant-home-note').textContent).toBe('Change these on PC')
  })

  it.each(['PC is offline', 'Update worfy on PC', 'PC gives this Mac read-only access: Settings → Machines there'])('held: «%s» stands beside inactive buttons, once', async (why) => {
    await mount({ pair: paired({ move: why, separate: why }) })
    expect(reason(home())).toBe(why)
    expect([button('Move to PC').disabled, button('Separate…').disabled]).toEqual([true, true])
  })

  it('a move that works beside an end that does not: only that button is inactive', async () => {
    await mount({ pair: paired({ separate: 'PC gives this Mac read-only access: Settings → Machines there' }) })
    expect(reason(home())).toBe('PC gives this Mac read-only access: Settings → Machines there')
    expect([button('Move to PC').disabled, button('Separate…').disabled]).toEqual([false, true])
  })

  it('a third Machine: why, and no button', async () => {
    await mount({ pair: { ...paired(), machines: [{ id: 'mini', name: 'Mini', join: 'This Mac already shares its Assistant with PC' }] } })
    const row = screen.getByTestId('settings-assistant-pair-machine')
    expect([label(row), reason(row)]).toEqual(['Mini has its own Assistant', 'This Mac already shares its Assistant with PC'])
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('a search for another setting hides the row, and one for the row leaves no tab', async () => {
    await mount({ pair: alone({ ...PC, join: null }), search: 'Work days' })
    expect(screen.getByTestId('settings-assistant-pair').hidden).toBe(true)
    cleanup()
    await mount({ pair: alone({ ...PC, join: null }), search: PAIR_ROW.label })
    expect(screen.getByTestId('settings-assistant-pair').hidden).toBe(false)
    expect(screen.queryAllByRole('tab')).toEqual([])
  })
})

describe('what a click asks', () => {
  it('«Use one for both…»: whose Assistant takes over and what it uses; main joins that Machine after «yes»', async () => {
    await mount({ pair: alone({ ...PC, join: null }) })
    fireEvent.click(button('Use one for both…'))
    expect(lines()).toEqual(["This Mac's Assistant takes over. PC's own turns off, and its rules are put aside", 'Uses the Claude login and connectors of this Mac'])
    expect(sent('assistant.pairChange')).toEqual([])
    fireEvent.click(button('Use one for both'))
    await waitFor(() => expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull())
    expect(sent('assistant.pairChange')).toEqual([{ op: 'join', machineId: 'pc' }])
  })

  it('«Use one for both…» while the Assistant is off here: that none works after it', async () => {
    await mount({ pair: { ...alone({ ...PC, join: null }), on: false } })
    fireEvent.click(button('Use one for both…'))
    expect(lines()[0]).toBe("PC's own turns off, and its rules are put aside. This Mac's Assistant is off, so none works until you turn it on here")
  })

  it('a second click before main has answered asks nothing more', async () => {
    await mount({ pair: paired() })
    const asked = later()
    answers['assistant.pairChange'] = () => asked.answer
    fireEvent.click(button('Separate…'))
    fireEvent.click(button('Separate'))
    expect(button('Separate').disabled).toBe(true)
    fireEvent.click(button('Separate'))
    expect(sent('assistant.pairChange')).toHaveLength(1)
    await asked.come({})
    expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull()
  })

  it.each<[string, string, PairView, PairView]>([
    ['the Assistant moved', 'Move to PC', paired(), paired({ here: false, version: 4 })],
    ['it moved there and back', 'Move to PC', paired(), paired({ version: 5 })],
    ['the pair ended', 'Separate…', paired(), alone({ ...PC, join: null })],
    ['there is a pair now', 'Use one for both…', alone({ ...PC, join: null }), paired()],
    ['the Machine is not linked any more', 'Use one for both…', alone({ ...PC, join: null }), alone()],
  ])('the dialog closes when the pair changes under it: %s', async (_what, name, before, after) => {
    await mount({ pair: before })
    fireEvent.click(button(name))
    // The same pair, with another reason beside it, is no reason to close it.
    answers['assistant.pair'] = () => ({ ok: true, value: before.pair === null ? { ...before, on: false } : { ...before, pair: { ...before.pair, online: false, move: 'PC is offline' } } })
    await changed()
    expect(dialog()).toBeDefined()
    answers['assistant.pair'] = () => ({ ok: true, value: after })
    await changed()
    expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull()
    expect(sent('assistant.pairChange')).toEqual([])
    // Not without a word.
    expect(said()).toEqual([['info', `The question was closed: ${after.pair === null && before.pair === null ? 'the machine is not linked any more' : 'where the Assistant works has changed'}`]])
  })

  it('after the person’s own move the row has the focus, and nothing is said of the dialog: it closed with that move', async () => {
    await mount({ pair: paired() })
    const asked = later()
    answers['assistant.pairChange'] = () => asked.answer
    const click = async (): Promise<void> => {
      act(() => button('Move to PC').focus())
      fireEvent.click(button('Move to PC'))
      const yes = within(dialog()).getByRole<HTMLButtonElement>('button', { name: 'Move to PC' })
      await waitFor(() => expect(yes.disabled).toBe(false))
      fireEvent.click(yes)
    }
    await click()
    // The pair changes before main has answered the click, and the button goes.
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ here: false, moving: 'there', version: 4 }) })
    await changed()
    expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('group', { name: PAIR_ROW.label }))
    await asked.come({})
    expect(said()).toEqual([])
    // That click is over: the next dialog is closed by somebody else.
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ version: 5 }) })
    await changed()
    fireEvent.click(button('Move to PC'))
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ version: 6 }) })
    await changed()
    expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull()
    expect(said()).toEqual([['info', 'The question was closed: where the Assistant works has changed']])
  })

  it('the pair changed first, and main refuses the click: a toast says so, for the dialog is gone', async () => {
    await mount({ pair: paired() })
    let refuse: (answer: Answer) => void = () => undefined
    answers['assistant.pairChange'] = () => new Promise<Answer>((resolve) => (refuse = resolve))
    fireEvent.click(button('Separate…'))
    fireEvent.click(button('Separate'))
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ version: 5 }) })
    await changed()
    await act(async () => refuse({ ok: false, error: 'Look at it again' }))
    await waitFor(() => expect(said()).toEqual([['error', 'Look at it again']]))
  })

  it('after a refusal the click is over: Cancel gives the focus back to its button, and a change later is told of', async () => {
    await mount({ pair: paired() })
    answers['assistant.pairChange'] = () => ({ ok: false, error: 'PC is offline' })
    act(() => button('Separate…').focus())
    fireEvent.click(button('Separate…'))
    fireEvent.click(button('Separate'))
    await within(dialog()).findByRole('alert')
    fireEvent.click(button('Cancel'))
    expect(document.activeElement).toBe(button('Separate…'))
    fireEvent.click(button('Separate…'))
    fireEvent.click(button('Separate'))
    await within(dialog()).findByRole('alert')
    answers['assistant.pair'] = () => ({ ok: true, value: paired({ version: 5 }) })
    await changed()
    expect(said()).toEqual([['info', 'The question was closed: where the Assistant works has changed']])
  })

  it('a move: the login there, what stays on screen, and what the two Machines keep apart', async () => {
    await mount({ pair: paired() })
    answers['assistant.pairNotes'] = () => ({ ok: true, value: { notes: ['On PC the chat may do everything: files, commands, the web'] } })
    fireEvent.click(button('Move to PC'))
    const yes = within(dialog()).getByRole<HTMLButtonElement>('button', { name: 'Move to PC' })
    // Not before main has said what differs.
    expect(yes.disabled).toBe(true)
    await waitFor(() => expect(yes.disabled).toBe(false))
    expect(lines()).toEqual(['Uses the Claude login and connectors of PC', 'The chat stays on screen; the Assistant remembers its notes, not every word', 'On PC the chat may do everything: files, commands, the web'])
    fireEvent.click(yes)
    await waitFor(() => expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull())
    expect(sent('assistant.pairChange')).toEqual([{ op: 'move', seen: seen() }])
  })

  it('«Run here» names this Mac', async () => {
    await mount({ pair: paired({ here: false }), view: settingsView({ home: { machine: 'PC', choice: THERE } }) })
    fireEvent.click(button('Run here'))
    expect(lines()[0]).toBe('Uses the Claude login and connectors of this Mac')
    const yes = within(dialog()).getByRole<HTMLButtonElement>('button', { name: 'Run here' })
    await waitFor(() => expect(yes.disabled).toBe(false))
    fireEvent.click(yes)
    await waitFor(() => expect(sent('assistant.pairChange')).toEqual([{ op: 'move', seen: seen(false) }]))
  })

  it.each([
    [false, "It stays on PC. This Mac's own Assistant is off until you turn it on"],
    [true, "It stays on this Mac. PC's own Assistant is off until you turn it on"],
  ])('«Separate…», the Assistant here: %s', async (here, text) => {
    await mount({ pair: paired({ here }), view: settingsView(here ? {} : { home: { machine: 'PC', choice: THERE } }) })
    fireEvent.click(button('Separate…'))
    expect(lines()).toEqual([text])
    fireEvent.click(button('Separate'))
    await waitFor(() => expect(sent('assistant.pairChange')).toEqual([{ op: 'separate', seen: seen(here) }]))
  })

  it('Cancel asks main nothing; a refusal of main stays in the window', async () => {
    await mount({ pair: paired() })
    fireEvent.click(button('Separate…'))
    fireEvent.click(button('Cancel'))
    expect(screen.queryByTestId('assistant-pair-dialog')).toBeNull()
    expect(sent('assistant.pairChange')).toEqual([])
    answers['assistant.pairChange'] = () => ({ ok: false, error: 'PC is offline' })
    fireEvent.click(button('Separate…'))
    fireEvent.click(button('Separate'))
    expect((await within(dialog()).findByRole('alert')).textContent).toBe('PC is offline')
  })
})

describe('the section where the Assistant does not work', () => {
  const there = { pair: paired({ here: false }), view: settingsView({ home: { machine: 'PC', choice: THERE } }) }
  /** What the section itself, not the rows of the pair, lets the person press. */
  const active = () =>
    [...screen.getByRole('tabpanel').querySelectorAll<HTMLElement>('button, [role="combobox"], [role="switch"], input')].filter((each) => !each.matches(':disabled')).map((each) => each.getAttribute('aria-label') ?? each.textContent)

  it('shows what PC goes by, not this Mac, and says where to change it', async () => {
    await mount({ ...there, own: { assistant: { on: false, chat: 'everything', dailyWakeLimit: 5 } } })
    expect(screen.getByTestId('settings-assistant-home-note').textContent).toBe('Change these on PC')
    expect(screen.getByRole('switch', { name: 'Assistant on PC' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('switch', { name: 'Assistant on this Mac' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'What the chat may do' }).textContent).toContain('Only worfy’s own data')
    expect(screen.getByRole('button', { name: 'Sat' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Mon' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('combobox', { name: 'Work hours from' }).textContent).toContain('10:00')
    expect(screen.getByRole('combobox', { name: 'Time zone' }).textContent).toContain('The zone of PC')
    expect(screen.getByRole('switch', { name: 'Slack check' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('combobox', { name: 'Slack interval' }).textContent).toMatch(/hour|60/)
    expect(screen.getByRole('switch', { name: 'Slack sleeps outside work hours' }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('tab', { name: 'Usage and limits' }))
    expect(screen.getByRole('combobox', { name: 'Daily limit of automatic wakes' }).textContent).toContain('50 a day')
    expect(screen.getByTestId('settings-assistant-wake-limit').textContent).toContain('Today: 3 of 50')
  })

  it('only «In the window» and «System notifications» are this Mac’s own and active', async () => {
    await mount({ ...there, own: { assistant: { inWindow: 'none', systemNotices: false } } })
    expect(active()).toEqual(['In the window', 'System notifications'])
    expect(screen.getByRole('combobox', { name: 'In the window' }).textContent).toContain('None: the list only')
    fireEvent.click(screen.getByRole('switch', { name: 'System notifications' }))
    await waitFor(() => expect(sent('appSettings.set')).toEqual([{ assistant: { systemNotices: true } }]))
    // The period of the usage changes only what is shown.
    fireEvent.click(screen.getByRole('tab', { name: 'Usage and limits' }))
    expect(active()).toEqual(['Today', 'This week'])
    fireEvent.click(screen.getByRole('tab', { name: 'Duties' }))
    expect(screen.getByRole('button', { name: 'Resume' }).matches(':disabled')).toBe(true)
    expect(active()).toEqual([])
    fireEvent.click(screen.getByRole('tab', { name: 'Memory' }))
    expect(screen.getByRole('button', { name: 'Delete' }).matches(':disabled')).toBe(true)
    expect(active()).toEqual([])
  })

  it('the settings of PC could not be read: why, and none of this Mac’s own in their place', async () => {
    await mount({ pair: paired({ here: false, move: 'PC is offline', separate: 'PC is offline' }), view: settingsView({ home: { machine: 'PC', reason: 'PC is offline' } }), own: { assistant: { on: true } } })
    expect(screen.getByTestId('settings-assistant-home-note').textContent).toBe('The settings of PC cannot be shown now: PC is offline')
    expect(screen.getAllByRole('switch').map((each) => each.getAttribute('aria-label'))).toEqual(['System notifications'])
    expect(screen.getAllByRole('combobox').map((each) => each.getAttribute('aria-label'))).toEqual(['In the window'])
    expect(screen.queryAllByRole('tab')).toEqual([])
  })

  it('until the settings of PC are here, this Mac’s own switch is not offered', async () => {
    const view = later()
    await mount({ ...there, view: view.answer })
    expect(screen.getByTestId('settings-assistant-home-note').textContent).toBe('Reading the settings of PC…')
    expect(screen.queryByTestId('settings-assistant-switch')).toBeNull()
    await view.come(there.view)
    expect(screen.getByRole('switch', { name: 'Assistant on PC' }).matches(':disabled')).toBe(true)
  })

  it('until main says whose Assistant it is, nothing of it can be changed; when it cannot say, all can', async () => {
    const pair = later()
    await mount({ pair: pair.answer })
    expect(active()).toEqual(['In the window', 'System notifications'])
    await pair.come(alone())
    expect(active()).toContain('Assistant on this Mac')
    cleanup()
    await mount({ pair: Promise.resolve({ ok: false, error: 'not here' }) })
    expect(active()).toContain('Assistant on this Mac')
  })

  it('a list open while the Assistant moves away closes', async () => {
    await mount({ pair: paired() })
    fireEvent.click(screen.getByRole('combobox', { name: 'Slack interval' }))
    expect(screen.getByRole('listbox')).toBeDefined()
    answers['assistant.pair'] = () => ({ ok: true, value: there.pair })
    answers['assistant.settings'] = () => ({ ok: true, value: there.view })
    await changed()
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

it('the classes of the row have their rules in the sheet', () => {
  const sheet = readFileSync(join(import.meta.dirname, '../../src/renderer/settings/assistant-settings.css'), 'utf8')
  for (const name of ['w-asst-pair', 'w-asst-pair__buttons', 'w-asst-pair__lines', 'w-asst-pair__error', 'w-asst-set__held']) expect(sheet).toContain(`.${name} {`)
})
