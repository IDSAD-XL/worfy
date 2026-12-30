// What a live block of the Assistant can reach (worfy-live-blocks ticket 08): the text of a block is the model's, which may
// have read anything, so no channel of main is called with anything from it. A block names tasks; the calls are those of
// the cards of the tab Waits, about tasks the view has. Every button is pressed, and the calls main gets are compared.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AssistantPanel } from '../../src/renderer/assistant/AssistantPanel'
import { useAssistant, type AssistantTab } from '../../src/renderer/assistant/useAssistant'
import type { AssistantView } from '../../src/shared/assistant/window'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { parseLiveBlock } from '../../src/shared/live-blocks/parse'
import { listOf, REF, said, taskItem, taskView } from '../unit/assistant-live-view'

interface Call {
  channel: string
  input: unknown
}
let calls: Call[]

beforeEach(() => {
  calls = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      return Promise.resolve({ ok: true, value: channel === 'assistantChanges.open' ? { cards: [] } : { rule: null } })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})
afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const open = { kind: 'url' as const, url: 'https://example.com/of-the-view' }
const SEEN = taskView({
  items: [taskItem({ open }), taskItem({ id: 'core-b', ref: REF.b, title: 'Answer the letter', open })],
  snoozed: [taskItem({ id: 'core-c', ref: REF.c, title: 'Read the report', open, state: 'snoozed', snoozedUntil: null })],
  past: [{ ref: 'item-dddddddddddddddd', title: 'Pay the invoice' }],
})

/** Draws `view` on `tab` and hands over every button of its tasks. */
function buttonsOf(view: AssistantView, tab: AssistantTab): HTMLElement[] {
  cleanup()
  useAssistant.setState({ view, tab, focus: null, closed: [], gone: [], prepare: null, busy: [] })
  render(<AssistantPanel view={view} />)
  const places = tab === 'chat' ? screen.getAllByTestId('live-tasks') : screen.getAllByTestId('assistant-item')
  return places.flatMap((place) => within(place).queryAllByRole('button'))
}

/** What main is asked for, and what Prepare opens, by a press on each of those buttons, each in a panel of its own. */
async function pressed(view: AssistantView, tab: AssistantTab): Promise<string[]> {
  const heard: string[] = []
  const { length } = buttonsOf(view, tab)
  for (let at = 0; at < length; at += 1) {
    const button = buttonsOf(view, tab)[at]!
    calls = []
    await act(async () => void fireEvent.click(button))
    if (button.dataset.action === 'snooze') await act(async () => void fireEvent.click(screen.getByTestId('assistant-snooze-hour')))
    heard.push(JSON.stringify({ calls, prepare: useAssistant.getState().prepare }))
  }
  return heard.sort()
}

it('the buttons of the tasks ask main for what those of the tab Waits do, and for nothing else', async () => {
  const chat = taskView({ ...SEEN, conversation: [said('m1', 'assistant', listOf(REF.b, 'item-dddddddddddddddd', REF.c, REF.unknown, REF.a))] })
  const inChat = await pressed(chat, 'chat')
  expect(inChat).toEqual(await pressed(SEEN, 'waits'))
  const asked = inChat.flatMap((each) => (JSON.parse(each) as { calls: Call[] }).calls)
  expect([...new Set(asked.map(({ channel }) => channel))].sort()).toEqual(['assistant.item', 'assistant.rate', 'assistant.snooze', 'shell.openExternal'])
  // By the core's id, which no block has.
  expect(JSON.stringify(asked)).not.toMatch(/item-[a-d0]{16}/u)
})

it('a block that names no task of the view has no button, whatever stands in place of the ids', () => {
  const texts = ['core-a', 'assistant.apply', 'https://example.com/evil', 'javascript:alert(1)', '../../secret', '<button>Dismiss</button>', '[Open](https://example.com/evil)', REF.unknown]
  const view = taskView({ ...SEEN, conversation: [said('m1', 'assistant', listOf(...texts)), ...texts.map((text, at) => said(`n${at}`, 'assistant', listOf(text)))] })
  expect(buttonsOf(view, 'chat')).toEqual([])
  for (const place of screen.getAllByTestId('live-tasks')) {
    expect(place.textContent).toBe('These tasks are not here any more')
    expect(place.querySelectorAll('a, input, img, iframe')).toHaveLength(0)
  }
})

it('no other component is read, and what draws a block calls no channel by itself', () => {
  for (const other of ['Button("Dismiss")', 'Link("https://example.com")', 'Poll(["a"])', 'Action("assistant.apply")', 'Tasks(["a"], "assistant.apply")']) {
    expect(parseLiveBlock(`root = Blocks([one])\none = ${other}`).kind, other).toBe('broken')
  }
  const folder = join(process.cwd(), 'src/renderer/live-blocks')
  const files = readdirSync(folder).filter((name) => /\.tsx?$/u.test(name))
  expect(files).toContain('Tasks.tsx')
  // A component that needs a channel gets a test of its own here first.
  for (const file of files) expect(readFileSync(join(folder, file), 'utf8'), file).not.toMatch(/\/ipc'|\binvoke\b|openExternal/u)
})
