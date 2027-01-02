// The app in a Simulator with its made-up computers alone: the link, the Projects, a chat, the answers. The rest is in
// simulator.test.ts, which says how to run both.
import { beforeAll, expect, it } from 'vitest'
import { buildHands, hands } from './hands'

beforeAll(async () => {
  const { status, output } = await buildHands()
  expect(status, output).toBe(0)
})

it('says every state of the link with the made-up computers', async () => {
  const { status, output } = await hands('DemoTest')
  if (process.env.SHOTS !== undefined) process.stdout.write(`${output.split('\n').filter((line) => line.includes('PAIRING')).join('\n')}\n`)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 10 tests, with 0 failures')
})

it('shows the Projects of the made-up computers, their chats, and what can be done with Autopilot', async () => {
  const { status, output } = await hands('ProjectsTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 8 tests, with 0 failures')
})

/** The two slowest tests of ChatTest. A test of their own: on CI the whole class takes more than the twenty minutes a test has. */
const LONG = ['ChatTest/testALongChatBeginsAtItsEnd', 'ChatTest/testATableBeginsAtItsLeftWhateverWasDoneToAnother']

it('reads a chat of the made-up computers, and writes to it', async () => {
  const { status, output } = await hands('ChatTest', {}, LONG)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 13 tests, with 0 failures')
})

it('holds the end of a long chat of the made-up computers, and the left of a wide table', async () => {
  const { status, output } = await hands(LONG)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 2 tests, with 0 failures')
})

it('answers what waits at the made-up computers: a permission and a question, once, with Undo, and also when the app is left', async () => {
  const { status, output } = await hands('NeedsTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 9 tests, with 0 failures')
})
