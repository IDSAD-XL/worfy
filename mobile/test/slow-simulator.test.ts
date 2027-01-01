// Which failed test of the Simulator runs once more (mobile/uitests/slow-simulator.ts).
import { expect, it } from 'vitest'
import { SLOW_SIMULATOR } from '../uitests/slow-simulator'

const output = (...errors: string[]): string =>
  ["Test Case '-[HandsUITests.OverviewTest testA]' started.", ...errors.map((error) => `/w/Hands.swift:8: error: -[HandsUITests.OverviewTest testA] : ${error}`), '** TEST EXECUTE FAILED **: expected 65 to be +0'].join('\n')
const LAUNCH = 'Failed to launch com.example.worfy: Timed out attempting to launch app.'
const QUERY = 'Failed to get matching snapshots: Timed out while evaluating UI query.'
const FAULT = 'failed - It says Sent and not You answered: Yes'

it('a test the Simulator did not answer in time runs again', () => {
  for (const errors of [[LAUNCH], [QUERY], [LAUNCH, QUERY]]) expect(SLOW_SIMULATOR.test(output(...errors))).toBe(true)
})

it('one that found a fault does not, beside it either, nor one that did not run', () => {
  for (const errors of [[FAULT], [LAUNCH, FAULT], [FAULT, QUERY], []]) expect(SLOW_SIMULATOR.test(output(...errors))).toBe(false)
  expect(SLOW_SIMULATOR.test("xcodebuild: error: Unable to find a device matching the provided destination specifier")).toBe(false)
})
