// Runs the XCUITests of uitests/Tests in a Simulator, for the tests that give them a worfy. macOS with Xcode only.
//
// SIMULATOR is the name or the id of the Simulator, SHOTS a folder for pictures.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { simulatorDestination } from '../scripts/install.mjs'

export const SIMULATOR = process.env.SIMULATOR ?? 'iPhone 17'

/** Runs xcodebuild on uitests/; `given` reaches the tests in their environment, which it fills from TEST_RUNNER_<name>. */
async function xcodebuild(action: string[], given: Record<string, string> = {}, begun: (end: () => void) => void = () => undefined): Promise<{ status: number | null; output: string }> {
  const env = { ...process.env, ...Object.fromEntries(Object.entries(given).map(([name, value]) => [`TEST_RUNNER_${name}`, value])) }
  const project = ['-project', join(import.meta.dirname, 'Hands.xcodeproj'), '-scheme', 'Hands', '-destination', simulatorDestination(SIMULATOR), '-derivedDataPath', join(import.meta.dirname, '..', 'build', 'uitests')]
  const child = spawn('xcodebuild', [...action, ...project], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  begun(() => void child.kill())
  let output = ''
  child.stdout.on('data', (part) => (output += String(part)))
  child.stderr.on('data', (part) => (output += String(part)))
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  return { status, output: output.split('\n').filter((line) => /error:|Test Case|Executed|PAIRING|\*\*/.test(line)).join('\n') }
}

/** Apart from the tests: a pairing code lives two minutes, and a build may take longer. */
export const buildHands = () => xcodebuild(['build-for-testing'])

/**
 * Runs one class of uitests/Tests, or one test of it: `LinkTest/testForgetEndsTheLink`; `without` are tests of it that do not run.
 * One that a test ran out of its time for ends with it: it would press on in the Simulator of the next one.
 */
export const hands = (only: string | readonly string[], given: Record<string, string> = {}, without: readonly string[] = []) =>
  xcodebuild(
    ['test-without-building', ...[only].flat().map((one) => `-only-testing:HandsUITests/${one}`), ...without.map((one) => `-skip-testing:HandsUITests/${one}`)],
    { ...given, ...(process.env.SHOTS === undefined ? {} : { SHOTS: process.env.SHOTS }) },
    onTestFinished,
  )
