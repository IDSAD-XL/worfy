// The app in a Simulator, by XCUITest (uitests/Tests): with its made-up computers, and with the real Link of worfy, which runs in
// this process on 127.0.0.1. macOS with Xcode only:
//
//   npm run simulator     (in mobile/) builds the app and puts it into the Simulator
//   npm run uitest        runs these tests on the app that is there
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import { homeHandlers } from '../../src/main/ipc/home'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { PushScheduler } from '../../src/main/push/scheduler'
import { OPEN_TEXT } from '../../src/shared/phone-push'
import { LinkBench } from '../../test/contract/link-bench'
import { autopilotState, HomeStandIn } from '../../test/home-parts'
import { removeTestTree } from '../../test/remove'
import { madeUp, secretsOf } from '../scripts/push-check.mjs'
import { asks, chatDesk, says } from '../test/chat-desk'
import { buildHands, hands, SIMULATOR } from './hands'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

/** Where npm run simulator built it. */
const APP = join(import.meta.dirname, '..', 'build', 'xcode', 'Build', 'Products', 'Release-iphonesimulator', 'worfy.app')
const APP_ID = 'com.example.worfy'

beforeAll(async () => {
  const { status, output } = await buildHands()
  expect(status, output).toBe(0)
})

let bench: LinkBench | undefined
let folder: string | undefined
const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) stop()
  await bench?.close()
  if (folder !== undefined) removeTestTree(folder)
  bench = folder = undefined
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

it('reads a chat of the made-up computers, writes to it, and holds its end', async () => {
  const { status, output } = await hands('ChatTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 14 tests, with 0 failures')
})

it('answers what waits at the made-up computers: a permission and a question, once, with Undo, and also when the app is left', async () => {
  const { status, output } = await hands('NeedsTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 9 tests, with 0 failures')
})

it('shows what waits on all made-up computers in one list, two presses from the first answer, and goes from one to the next', async () => {
  const { status, output } = await hands('OverviewTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 9 tests, with 0 failures')
})

it('goes back from every page by a sign without words, which iOS draws once, and with the finger from the edge', async () => {
  const { status, output } = await hands('BackTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 2 tests, with 0 failures')
})

/** What `simctl` does to the app in the Simulator of these tests. */
function simctl(...args: string[]): void {
  const { status, stderr } = spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8' })
  expect(status, stderr).toBe(0)
}

/** Runs one test of a class, which has to pass, and gives what it printed. */
async function phone(test: string, given: Record<string, string>, of = 'LinkTest'): Promise<string> {
  const { status, output } = await hands(`${of}/${test}`, given)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 1 test, with 0 failures')
  return output
}

/** A real LinkService with the Projects of `add`, linked with the app, which may read them. */
async function readable(add: (stand: HomeStandIn) => void) {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-uitest-')))
  const stand = new HomeStandIn(folder)
  add(stand)
  const push = new PushScheduler()
  const registry = new ClientRegistry(() => [])
  bench = new LinkBench({ ipcModules: { './home.ts': () => Promise.resolve(homeHandlers(push, () => stand.parts())) }, addClient: (client) => registry.add(client) })
  const desk = await bench.machine('attic-desk', { platform: 'mac' })
  desk.service.settings.set({ projectsAccess: true })
  new RemoteCalls(desk.service)
  const code = await bench.codeOf(desk)
  await phone('testTheAppIsLinkedAndFindsTheComputerAgain', { ADDRESS: `127.0.0.1:${bench.portOf(desk)}`, CODE: code, NAME: 'attic-desk', WORDS: 'Access is off' })
  desk.service.settings.setLevel(desk.service.linkedMachines()[0]!.id, 'read')
  return { desk, push }
}

it('reads the Projects of a real LinkService, and has them from its own file once the computer is gone', async () => {
  const { desk, push } = await readable((stand) => stand.add('lantern', { autopilot: autopilotState('lantern') }))
  await phone('testAProjectIsListed', { ROW: 'lantern, Works, Autopilot' })
  await desk.service.stop()
  await phone('testAProjectIsListed', { ROW: 'lantern, attic-desk is not connected, Autopilot' })
  push.dispose()
})

/** Hands the Simulator a push for the app, as if it had come from Apple. */
function deliver(payload: object): void {
  const file = join(folder!, 'push.json')
  writeFileSync(file, JSON.stringify(payload))
  simctl('push', SIMULATOR, APP_ID, file)
}

// A Simulator does not start the extension of the app for a push of simctl (iOS 27.3). So the first push here is as the extension leaves
// one (PushNotice.swift, held by PushTests.swift), and the second is one it was not started for.
it('opens the closed app at the thing a pressed push is about, and at Overview for the general line', async () => {
  const text = 'Which plan do you want?'
  const { desk, push } = await readable((stand) => {
    stand.add('lantern')
    const asks = (id: string, title: string, at: number, words: string) => ({ id, title, requests: [{ requestId: 'r1', type: 'question' as const, at, text: words }], error: null, restart: null, product: null, poll: null })
    stand.ask('lantern', { sessions: [asks('s1', 'Plans', stand.now - 60_000, text), asks('s2', 'Colours', stand.now, 'Which colour has the lamp?')] })
  })
  await phone('testNotificationsAreAllowedByAPress', {}, 'PushTest')
  // The key of the phone, as scripts/push-check.mjs gets it, which also sees that its file is gone. No token: a Simulator would go to Apple.
  const { key, device } = await secretsOf({ simulator: SIMULATOR }, APP_ID)
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  expect(device).toBe('')
  simctl('terminate', SIMULATOR, APP_ID)

  for (const test of ['testAPushOpensTheThingItIsAbout', 'testAPushLeadsFromAnotherPageToTheThing', 'testAPushTakesNobodyFromWhatTheyType']) {
    deliver({ aps: { alert: { title: 'lantern on attic-desk', body: text }, badge: 3 }, computer: desk.service.machine.id, project: 'lantern', ask: 'session:s1:request:r1', kind: 'answer' })
    await phone(test, { TITLE: 'lantern on attic-desk', BODY: text }, 'PushTest')
  }

  deliver({ aps: { alert: { body: OPEN_TEXT }, 'mutable-content': 1 }, text: await madeUp(key, 1, { broken: true }) })
  await phone('testAPushThatDidNotOpenLeadsToOverview', { BODY: OPEN_TEXT }, 'PushTest')
  push.dispose()
})

it('writes to a chat of a real LinkService, once, and reads what the agent answers', async () => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-uitest-')))
  const desk = await chatDesk(folder, stops)
  bench = desk.bench
  const id = '0d6f4c9e-1111-4222-8333-00000000000a'
  desk.run(id)
  desk.show([{ nodeId: 'node-mails', sessionId: id, sdkSessionId: id, title: 'Words of the mails' }])
  desk.write(id, asks('Which mails have no words yet?'), says('Three of them.'))
  desk.onSend = (text) => desk.both(id, asks(text), says('The first one is written.'))
  const code = await bench.codeOf(desk.machine)
  await phone('testTheAppIsLinkedAndFindsTheComputerAgain', { ADDRESS: `127.0.0.1:${bench.portOf(desk.machine)}`, CODE: code, NAME: 'desk', WORDS: 'Access is off' })
  desk.machine.service.settings.setLevel(desk.machine.service.linkedMachines()[0]!.id, 'all')
  await phone('testAChatIsWrittenTo', { PROJECT: 'returns-shop', CHAT: 'Words of the mails, ', BEFORE: 'Three of them.', SAY: 'Write the first one', ANSWER: 'The first one is written.' })
  expect(desk.sent).toEqual(['Write the first one'])
})

it('is linked with a real LinkService, outlives a new installation, and is gone from the list of the computer after Forget', async () => {
  bench = new LinkBench()
  const desk = await bench.machine('attic-desk', { platform: 'mac' })
  const code = await bench.codeOf(desk)
  const given = { ADDRESS: `127.0.0.1:${bench.portOf(desk)}`, CODE: code, NAME: 'attic-desk', WORDS: 'Connected' }
  const outputs: string[] = []
  const run = async (test: string): Promise<void> => void outputs.push(await phone(test, given))
  await run('testTheAppIsLinkedAndFindsTheComputerAgain')
  // What the phone said of itself reached worfy.
  expect(desk.service.linkedMachines()).toMatchObject([{ platform: 'ios' }])

  // iOS keeps the Keychain of an app that is deleted, and not its files.
  simctl('uninstall', SIMULATOR, APP_ID)
  simctl('install', SIMULATOR, APP)
  await run('testTheLinkOutlivesTheApp')
  expect(desk.service.linkedMachines()).toHaveLength(1)
  await run('testForgetEndsTheLink')
  expect(desk.service.linkedMachines()).toEqual([])
  expect(bench.leakedSecrets(outputs)).toEqual([])
})
