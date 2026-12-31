// The phone in a Simulator beside a real window of worfy (window.spec.ts). A configuration of its own: the e2e tests of worfy
// need no Xcode, and this one needs a Mac with both.
import { defineConfig } from '@playwright/test'

// As playwright.config.ts of the root: the window takes no focus.
process.env.WORFY_QUIET_WINDOWS ??= '1'
process.env.WORFY_KEEP_PAINTING ??= '1'

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: 'window.spec.ts',
  outputDir: '../../test-results/window',
  workers: 1,
  // xcodebuild starts a Simulator, which alone takes minutes on a cold machine, and then once for each test of the phone.
  timeout: 20 * 60_000,
  reporter: [['list']],
})
