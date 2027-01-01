// The tests in a Simulator (npm run uitest). A configuration of its own: npm test in mobile/ needs no Mac.
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'
import { SLOW_SIMULATOR } from './slow-simulator'

export default defineConfig({
  root: join(import.meta.dirname, '..', '..'),
  test: {
    name: 'uitest',
    environment: 'node',
    include: ['mobile/uitests/*.test.ts'],
    // They share one Simulator.
    fileParallelism: false,
    retry: { count: 1, condition: SLOW_SIMULATOR },
    // Each test by its name as it ends: a run that is cut off says how far it came.
    reporters: ['verbose'],
    // xcodebuild starts a Simulator, which alone takes minutes on a cold machine. A test that ran out of its time would leave its
    // xcodebuild behind, and the next one would press in the same Simulator.
    testTimeout: 20 * 60_000,
    hookTimeout: 10 * 60_000,
    globalSetup: ['test/global-setup-contract.ts'],
    setupFiles: ['test/setup-contract.ts'],
  },
})
