// The tests of the app: the modules without React Native, in Node, with the vitest of the root (npm test in this folder). Those
// against worfy itself start real link services, so the setup of the root's contract tests stands here too.
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'
import { ms } from '../test/time-scale'

const root = join(import.meta.dirname, '..')

export default defineConfig({
  root,
  test: {
    name: 'mobile',
    environment: 'node',
    include: ['mobile/test/**/*.test.{ts,tsx}'],
    testTimeout: ms(15_000),
    globalSetup: ['test/global-setup-contract.ts'],
    setupFiles: ['test/setup-waits.ts', 'test/setup-no-remote-fetch.ts', 'test/setup-contract.ts'],
  },
})
