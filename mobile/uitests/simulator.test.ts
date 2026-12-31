// The app in a Simulator, by XCUITest (uitests/Tests): with its made-up computers, and with the real Link of worfy, which runs in
// this process on 127.0.0.1. macOS with Xcode only:
//
//   npm run simulator     (in mobile/) builds the app and puts it into the Simulator
//   npm run uitest        runs these tests on the app that is there
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import { homeHandlers } from '../../src/main/ipc/home'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { PushScheduler } from '../../src/main/push/scheduler'
import { LinkBench } from '../../test/contract/link-bench'
import { autopilotState, HomeStandIn } from '../../test/home-parts'
import { removeTestTree } from '../../test/remove'
import { OPEN_TEXT, sealPush } from '../../src/shared/phone-push'
import { madeUp, pushToSimulator, secretsOf } from '../scripts/push-check.mjs'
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
afterEach(async () => {
  await bench?.close()
  if (folder !== undefined) removeTestTree(folder)
  bench = folder = undefined
})

it('says every state of the link with the made-up computers', async () => {
  const { status, output } = await hands('DemoTest')
  if (process.env.SHOTS !== undefined) process.stdout.write(`${output.split('\n').filter((line) => line.includes('PAIRING')).join('\n')}\n`)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 9 tests, with 0 failures')
})

it('shows the Projects of the made-up computers, their chats, and what can be done with Autopilot', async () => {
  const { status, output } = await hands('ProjectsTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 8 tests, with 0 failures')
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

it('opens a sealed push while the app is closed, and a press leads to the thing it is about', async () => {
  const text = 'Which plan do you want?'
  const { desk, push } = await readable((stand) => {
    stand.add('lantern')
    stand.ask('lantern', { sessions: [{ id: 's1', title: 'Plans', requests: [{ requestId: 'r1', type: 'question', at: stand.now, text }], error: null, restart: null, product: null, poll: null }] })
  })
  await phone('testNotificationsAreAllowedByAPress', {}, 'PushTest')
  const { key, device } = await secretsOf({ simulator: SIMULATOR }, APP_ID)
  // Asked for one, a Simulator would go to Apple.
  expect(device).toBe('')
  simctl('terminate', SIMULATOR, APP_ID)

  const place = { computer: desk.service.machine.id, project: 'lantern', ask: 'session:s1:request:r1' }
  const sealed = await sealPush({ ...place, kind: 'answer', title: 'lantern on attic-desk', text, waits: 3, at: Date.now() }, Buffer.from(key, 'hex'))
  pushToSimulator(SIMULATOR, APP_ID, sealed)
  await phone('testAPushOpensTheThingItIsAbout', { TITLE: 'lantern on attic-desk', BODY: text }, 'PushTest')

  const broken = await madeUp(key, 1, { broken: true, place })
  pushToSimulator(SIMULATOR, APP_ID, broken)
  await phone('testAPushThatDoesNotOpenSaysOneLineAndOpensTheApp', { BODY: OPEN_TEXT, SEALED: broken.slice(0, 12) }, 'PushTest')
  push.dispose()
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
