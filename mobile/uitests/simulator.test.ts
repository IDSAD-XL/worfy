// The app in a Simulator, by XCUITest (uitests/Tests): with its made-up computer, and with the real Link of worfy, which runs in
// this process on 127.0.0.1. macOS with Xcode only:
//
//   npm run simulator     (in mobile/) builds the app and puts it into the Simulator
//   npm run uitest        runs these tests on the app that is there
//
// SIMULATOR is the name or the id of the Simulator, SHOTS a folder for pictures.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { LinkBench } from '../../test/contract/link-bench'
import { simulatorDestination } from '../scripts/install.mjs'

const UITESTS = import.meta.dirname
const SIMULATOR = process.env.SIMULATOR ?? 'iPhone 17'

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
  return { status, output: output.split('\n').filter((line) => /error:|Test Case|Executed|\*\*/.test(line)).join('\n') }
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

it('shows the made-up computer, its sheet and the first page', async () => {
  const { status, output } = await hands('DemoTest')
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 2 tests, with 0 failures')
})

it('is linked with a real LinkService and shows the name it answers to link.ping', async () => {
  bench = new LinkBench()
  const desk = await bench.machine('attic-desk', { platform: 'mac' })
  const code = await bench.codeOf(desk)
  const { status, output } = await hands('LinkTest', { ADDRESS: `127.0.0.1:${bench.portOf(desk)}`, CODE: code, NAME: 'attic-desk' })
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 1 test, with 0 failures')
  // What the phone said of itself reached worfy.
  expect(desk.service.linkedMachines()).toMatchObject([{ platform: 'ios' }])
  expect(bench.leakedSecrets([output])).toEqual([])
})
