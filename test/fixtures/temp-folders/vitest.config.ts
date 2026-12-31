// The config of test/contract/temp-folders-check.test.ts: it runs left.fixture.test.ts alone, with the setup file of the
// main config under test (test/setup-temp-folders.ts). The fixture lies outside the `include` of every project of the main
// vitest.config.ts, so `pnpm test` never runs its failing file. The root is the repository and the reporter is named, as in
// test/fixtures/failures-reporter/vitest.config.ts.
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: join(import.meta.dirname, '..', '..', '..'),
  test: {
    include: ['test/fixtures/temp-folders/left.fixture.test.ts'],
    setupFiles: ['test/setup-temp-folders.ts'],
    reporters: ['default'],
    retry: 0,
  },
})
