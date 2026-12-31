// The app in a Simulator, by XCUITest (uitests/Tests): with its made-up computers, and with the real Link of worfy, which runs in
// this process on 127.0.0.1. macOS with Xcode only:
//
//   npm run simulator     (in mobile/) builds the app and puts it into the Simulator
//   npm run uitest        runs these tests on the app that is there
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { LinkBench } from '../../test/contract/link-bench'
import { buildHands, hands, SIMULATOR } from './hands'

/** Where npm run simulator built it. */
const APP = join(import.meta.dirname, '..', 'build', 'xcode', 'Build', 'Products', 'Release-iphonesimulator', 'worfy.app')

beforeAll(async () => {
  const { status, output } = await buildHands()
  expect(status, output).toBe(0)
})

let bench: LinkBench | undefined
afterEach(async () => {
  await bench?.close()
  bench = undefined
})

it('says every state of the link with the made-up computers', async () => {
  const { status, output } = await hands('DemoTest')
  if (process.env.SHOTS !== undefined) process.stdout.write(`${output.split('\n').filter((line) => line.includes('PAIRING')).join('\n')}\n`)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 9 tests, with 0 failures')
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
  const given = { ADDRESS: `127.0.0.1:${bench.portOf(desk)}`, CODE: code, NAME: 'attic-desk', WORDS: 'Connected' }
  const outputs: string[] = []
  const run = async (test: string): Promise<void> => {
    const { status, output } = await hands(`LinkTest/${test}`, given)
    outputs.push(output)
    expect(status, output).toBe(0)
    expect(output).toContain('Executed 1 test, with 0 failures')
  }
  await run('testTheAppIsLinkedAndFindsTheComputerAgain')
  // What the phone said of itself reached worfy.
  expect(desk.service.linkedMachines()).toMatchObject([{ platform: 'ios' }])

  // iOS keeps the Keychain of an app that is deleted, and not its files.
  simctl('uninstall', SIMULATOR, 'com.example.worfy')
  simctl('install', SIMULATOR, APP)
  await run('testTheLinkOutlivesTheApp')
  expect(desk.service.linkedMachines()).toHaveLength(1)
  await run('testForgetEndsTheLink')
  expect(desk.service.linkedMachines()).toEqual([])
  expect(bench.leakedSecrets(outputs)).toEqual([])
})
