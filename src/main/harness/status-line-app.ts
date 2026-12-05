// The status line bridge of the running app (worfy-harness-standalone ticket 04): where its copy in the
// Harness home is, where it is copied from, and the refresh at each start. Kept apart from
// src/main/ipc/first-run.ts, whose top level reads worfy's data folder: src/main/index.ts imports this
// module before it sets the build kind (setBuildKind), so this one computes nothing when it is imported.
import { join } from 'node:path'
import { app } from 'electron'
import { claudeHome, harnessHome } from '../storage/paths'
import { bridgeFile, refreshBridge } from './status-line'

/**
 * The Limits bridge (worfy-windows ticket 13) in the Harness home, where "Set up…" and the move form copy
 * it from the app's Resources; a dev build has none of its own. The "Limits from terminal" row, its
 * action and the refresh at start read these.
 */
export function limitsBridgeDeps(): { settingsFile: string; bridge: string | null; source: string | null; platform: NodeJS.Platform } {
  return {
    settingsFile: join(claudeHome(), 'settings.json'),
    bridge: app.isPackaged ? bridgeFile(process.platform, harnessHome()) : null,
    source: app.isPackaged ? process.resourcesPath : null,
    platform: process.platform,
  }
}

/**
 * At the start of a packaged build: the copy of the bridge in the Harness home that the user's
 * `statusLine` runs is brought up to this build's (refreshBridge). Never throws.
 */
export function refreshLimitsBridge(): void {
  if (refreshBridge(limitsBridgeDeps())) console.info('[status-line] the status line bridge in the Harness home was updated to this build')
}
