#!/usr/bin/env node
// Step 0 of the spike: makes the four folders of the two accounts — two Claude Code folders (CLAUDE_CONFIG_DIR) and
// two Codex folders (CODEX_HOME) — and starts each new Codex folder's config.toml with
// mcp_oauth_credentials_store = "file", as worfy does for a folder it makes (owner's decision 20). A folder that is
// there already is left as it is. Prints the folders, the home folder as ~.
//
//   SPIKE_OWNER_PRESENT=1 node spike/prepare.mjs
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { LABELS, folderOf, note, requireOwner, verdict } from './lib.mjs'

requireOwner('prepare.mjs')
for (const vendor of ['claude', 'codex']) {
  for (const label of LABELS) {
    const folder = folderOf(vendor, label)
    const fresh = !existsSync(folder)
    mkdirSync(folder, { recursive: true })
    if (vendor === 'codex' && fresh) writeFileSync(join(folder, 'config.toml'), 'mcp_oauth_credentials_store = "file"\n')
    note(`${vendor} ${label}: ${folder} (${fresh ? 'made now' : 'was there'})`)
  }
}
process.exit(verdict('[spike] prepare', 'PASS', 'four folders ready'))
