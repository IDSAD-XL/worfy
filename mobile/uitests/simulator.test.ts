// The app in a Simulator, by XCUITest (uitests/Tests): with its made-up computers, and with the real Link of worfy, which runs in
// this process on 127.0.0.1. macOS with Xcode only:
//
//   npm run simulator     (in mobile/) builds the app and puts it into the Simulator
//   npm run uitest        runs these tests on the app that is there
//
// SIMULATOR is the name or the id of the Simulator, SHOTS a folder for pictures.
import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { LinkBench } from '../../test/contract/link-bench'
import { simulatorDestination } from '../scripts/install.mjs'

const UITESTS = import.meta.dirname
const SIMULATOR = process.env.SIMULATOR ?? 'iPhone 17'
/** Where npm run simulator built it. */
const APP = join(UITESTS, '..', 'build', 'xcode', 'Build', 'Products', 'Release-iphonesimulator', 'worfy.app')

/** Runs xcodebuild on uitests/; `given` reaches the tests in their environment, which it fills from TEST_RUNNER_<name>. */
async function xcodebuild(action: string[], given: Record<string, string> = {}): Promise<{ status: number | null; output: string }> {
  const env = { ...process.env, ...Object.fromEntries(Object.entries(given).map(([name, value]) => [`TEST_RUNNER_${name}`, value])) }
  const project = ['-project', join(UITESTS, 'Hands.xcodeproj'), '-scheme', 'Hands', '-destination', simulatorDestination(SIMULATOR),'-derivedDataPath', join(UITESTS, '..', 'build', 'uitests')]
  const child = spawn('xcodebuild', [...action, ...project], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (part) => (output += String(part)))
  child.stderr.on('data', (part) => (output += String(part)))
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  return { status, output: output.split('\n').filter((line) => /error:|Test Case|Executed|PAIRING|\*\*/.test(line)).join('\n') }
}

/** Runs one class of uitests/Tests. */
const hands = (only: string, given: Record<string, string> = {}) =>
  xcodebuild(['test-without-building', `-only-testing:HandsUITests/${only}`], { ...given, ...(process.env.SHOTS === undefined ? {} : { SHOTS: process.env.SHOTS }) })

// Apart from the tests: a pairing code lives two minutes, and a build may take longer.
beforeAll(async () => {
  const { status, output } = await xcodebuild(['build-for-testing'])
  expect(status, output).toBe(0)
})

let bench: LinkBench | undefined
afterEach(async () => {
  await bench?.close()
  bench = undefined
})

it('says every state of the link with the made-up computers', async () => {
  const { status, output } = await hands('DemoTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 8 tests, with 0 failures')
})

/** What `simctl` does to the app in the Simulator of these tests. */
function simctl(...args: string[]): void {
  const { status, stderr } = spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8' })
  expect(status, stderr).toBe(0)
}

it('is linked with a real LinkService, outlives a new installation, and is gone from the list of the computer after Forget', async () => {
  bench = new LinkBench()
  const desk = await bench.machine('attic-desk', { platform: 'mac' })
  const code = await bench.codeOf(desk)
  const given = { ADDRESS: `127.0.0.1:${bench.portOf(desk)}`, CODE: code, NAME: 'attic-desk' }
  const first = await hands('LinkTest/testTheAppIsLinkedAndFindsTheComputerAgain', given)
  expect(first.status, first.output).toBe(0)
  expect(first.output).toContain('Executed 1 test, with 0 failures')
  // What the phone said of itself reached worfy.
  const linked = desk.service.linkedMachines()
  expect(linked).toMatchObject([{ platform: 'ios' }])

  // iOS keeps the Keychain of an app that is deleted, and not its files.
  simctl('uninstall', SIMULATOR, 'com.example.worfy')
  simctl('install', SIMULATOR, APP)
  const second = await hands('LinkTest/testTheLinkOutlivesTheAppAndForgetEndsIt', given)
  expect(second.status, second.output).toBe(0)
  expect(second.output).toContain('Executed 1 test, with 0 failures')
  expect(desk.service.linkedMachines()).toEqual([])
  expect(bench.leakedSecrets([first.output, second.output])).toEqual([])
})
