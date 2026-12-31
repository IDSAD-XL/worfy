// The tests in a Simulator (npm run uitest). A configuration of its own: npm test in mobile/ needs no Mac.
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: join(import.meta.dirname, '..', '..'),
  test: {
    name: 'uitest',
    environment: 'node',
    include: ['mobile/uitests/simulator.test.ts'],
    // xcodebuild starts a Simulator, which alone takes minutes on a cold machine.
    testTimeout: 10 * 60_000,
    hookTimeout: 10 * 60_000,
    globalSetup: ['test/global-setup-contract.ts'],
    setupFiles: ['test/setup-contract.ts'],
  },
})
