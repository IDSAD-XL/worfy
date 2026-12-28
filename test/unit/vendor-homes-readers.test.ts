// Every reader of transcripts, live processes and Session history goes through the list of Claude Code and Codex
// folders of the Machine (src/main/storage/vendor-homes.ts, worfy-polish ticket 234, ADR-0124). A reader that builds its
// own `~/.claude` again — a registry of one Claude home, a path under claudeHome()'s projects/ or sessions/, CODEX_HOME
// of worfy's process — fails here. claudeHome() and codexHomeOf() stay only where one folder is meant, each file with
// its reason; a new caller needs a reason of its own, or the list.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..')
const MAIN = join(ROOT, 'src', 'main')

const HARNESS = 'finds the Harness, its Profiles, the Gate registry or the gh account of a Project (ADR-0040): one Claude home'
const SETTINGS = 'reads the configuration of the Claude Code account (settings.json, skills, plugins, MCP servers): the Epic worfy-accounts'
const INSTALL = 'installs or moves the Harness into the Claude home whose `claude` runs it: one folder'

/** The files that still call claudeHome(), and why one folder is meant there. */
const ONE_CLAUDE_HOME: Readonly<Record<string, string>> = {
  'src/main/storage/paths.ts': 'defines claudeHome() and harnessHome()',
  'src/main/agent/app-orchestrators.ts': HARNESS,
  'src/main/agent/session/quiet-signs.ts': HARNESS,
  'src/main/assistant/session/facts-app.ts': HARNESS,
  'src/main/autopilot/chat-confirm.ts': HARNESS,
  'src/main/github/account-git-app.ts': HARNESS,
  'src/main/ipc/actions.ts': HARNESS,
  'src/main/ipc/agent.ts': HARNESS,
  'src/main/ipc/autopilot-prepare.ts': HARNESS,
  'src/main/ipc/autopilot.ts': HARNESS,
  'src/main/ipc/changes.ts': HARNESS,
  'src/main/ipc/checks.ts': HARNESS,
  'src/main/ipc/code-stories-setting.ts': HARNESS,
  'src/main/ipc/eco-mode.ts': HARNESS,
  'src/main/ipc/first-run.ts': HARNESS,
  'src/main/ipc/gate-queue.ts': HARNESS,
  'src/main/ipc/getting-started.ts': HARNESS,
  'src/main/ipc/integrations.ts': HARNESS,
  'src/main/ipc/pipeline.ts': HARNESS,
  'src/main/ipc/plan-preset.ts': HARNESS,
  'src/main/ipc/pr-inbox.ts': HARNESS,
  'src/main/ipc/pr-review.ts': HARNESS,
  'src/main/ipc/pr-search.ts': HARNESS,
  'src/main/ipc/profile-edit.ts': HARNESS,
  'src/main/ipc/project-instructions.ts': HARNESS,
  'src/main/ipc/projects.ts': HARNESS,
  'src/main/ipc/runs.ts': HARNESS,
  'src/main/ipc/stories.ts': HARNESS,
  'src/main/ipc/ticket-path.ts': HARNESS,
  'src/main/ipc/update.ts': HARNESS,
  'src/main/ipc/work-track.ts': HARNESS,
  'src/main/ipc/workflow.ts': HARNESS,
  'src/main/mcp/app-server.ts': HARNESS,
  'src/main/mcp/canvas-server.ts': HARNESS,
  'src/main/projects/store.ts': HARNESS,
  'src/main/schedules/app.ts': HARNESS,
  'src/main/vendors/codex/mcp.ts': HARNESS,
  'src/main/vendors/codex/session.ts': HARNESS,
  'src/main/workflow/folder.ts': HARNESS,
  'src/main/harness/install.ts': INSTALL,
  'src/main/ipc/harness.ts': INSTALL,
  'src/main/ipc/harness-migration.ts': INSTALL,
  'src/main/claude-home/user-model.ts': SETTINGS,
  'src/main/harness/status-line-app.ts': SETTINGS,
  'src/main/vendors/claude/query.ts': `${SETTINGS}; the folders a Product Session never writes`,
  'src/main/usage/transcript-index/protocol.ts': 'the folder of a stand-in index that is no TranscriptIndex (a test): the app gives the index its list',
}

/** The files that still call codexHomeOf(), and why one folder is meant there. */
const ONE_CODEX_HOME: Readonly<Record<string, string>> = {
  'src/main/ipc/harness.ts': INSTALL,
  'src/main/first-run/vendor-checks.ts': 'the folder of the first Codex account, whose MCP sign-ins Health check reads (worfy-accounts ticket 10): one folder',
  'src/main/ipc/vendors.ts': 'the folder of the first Codex account, whose settings Add account copies (worfy-accounts ticket 04): one folder',
  'src/main/vendors/codex/mcp.ts': SETTINGS,
}

/** The TypeScript files of src/main, by their path from the repository root, with their lines that are not comments. */
function sources(): Map<string, string[]> {
  const files = new Map<string, string[]>()
  for (const name of readdirSync(MAIN, { recursive: true, encoding: 'utf8' })) {
    if (!name.endsWith('.ts')) continue
    const path = join(MAIN, name)
    const code = readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    files.set(relative(ROOT, path).split('\\').join('/'), code)
  }
  return files
}

const callersOf = (files: Map<string, string[]>, call: RegExp): string[] =>
  [...files].filter(([, lines]) => lines.some((line) => call.test(line))).map(([file]) => file).sort()

describe('the readers of the Claude Code and Codex folders (worfy-polish ticket 234)', () => {
  const files = sources()

  it('make no registry, archive registry or gate reader of one Claude home', () => {
    const bypass = /new ClaudeHomeRegistry\(\{\s*home:|archiveRegistry\(\{\s*home:|new GateReader\(\{ home: claudeHome\(\) \}\)/
    expect(callersOf(files, bypass)).toEqual([])
  })

  it("build no path under projects/ or sessions/ of claudeHome() or of worfy's CODEX_HOME", () => {
    expect(callersOf(files, /join\(claudeHome\([^)]*\), '(projects|sessions)'/)).toEqual([])
    expect(callersOf(files, /existsSync\(codexHomeOf\(/)).toEqual([])
  })

  it('call claudeHome() only where one folder is meant, each file with its reason', () => {
    expect(callersOf(files, /\bclaudeHome\(/)).toEqual(Object.keys(ONE_CLAUDE_HOME).sort())
  })

  it('call codexHomeOf() only where one folder is meant, each file with its reason', () => {
    expect(callersOf(files, /\bcodexHomeOf\(/)).toEqual(Object.keys(ONE_CODEX_HOME).sort())
  })
})
