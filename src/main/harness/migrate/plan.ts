// The rows of the move form (worfy-harness ticket 14, item 2), built from what is on disk: files of
// the old Harness in ~/.claude that the installed plugin carries under the same name, the sections
// of CLAUDE.md, the hook records of settings.json that run those files, the status line bridge of
// another build, the qmd group, the machine state and the Profiles. Each row says what it is, which
// choices it offers ("Remove" / "Keep") and which one is the default.
//
// What the old Harness is comes from Q19 of the epic: 3 agents, 7 skills, bin/ without three
// personal scripts, hooks/, the shared rules of CLAUDE.md. Everything else in ~/.claude is personal
// and never becomes a row. Nothing here writes; the plugin state comes from the installer (ticket
// 13) through the caller.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { HarnessState } from '../../../shared/ipc/harness'
import { isWindowsAbsolutePath } from '../../../shared/paths'
import type { ClaudeMdSection, MigrationChoice, MigrationGroup, MigrationPlan, MigrationProfile, MigrationRow } from '../../../shared/ipc/harness-migration'
import { realpathOrSelf } from '../../projects/real-path'
import { BRIDGE_ENTRY, bridgeCommand, bridgeFile, bridgeOf, samePath, splitCommand } from '../status-line'
import { commandTarget, hookRun, inside, namesFile, pathTarget } from './hook-command'
import { jsonText, profileToSchema2, readLegacyProfiles, rewriteHarnessPaths, type LegacyProfile } from './profiles'
import { parseJsonText } from '../../storage/json-text'

export { commandTarget, inside, splitCommand }

/**
 * Q19: the agents and skills of the old Harness. The plugin carries more (agents/critic.md since
 * worfy-product-session ticket 11, the skills of later epics); the move never offers those.
 */
export const HARNESS_AGENTS = ['implementer.md', 'reviewer.md', 'scout.md'] as const
export const HARNESS_SKILLS = ['epic-wave', 'ship-ticket', 'retro', 'qmd', 'overnight-fix-loop', 'continuous-audit', 'tickets-to-tasks'] as const
/**
 * Hooks of the old Harness that the plugin no longer carries under any name: the move still removes them
 * and their hook records. session-end.sh wrote the log of the /retro reminder, which the plugin dropped
 * (epic worfy-skills, ticket 02).
 */
export const RETIRED_HOOKS = ['session-end.sh'] as const
/**
 * Q19: bin/ of ~/.claude is the Harness's except the personal scripts of the owner. The list holds the
 * SHA-256 of each name in lower case, never the name: the repository is public (epic worfy-scrub, Q5).
 * isPersonalBin tells a name by it; PlanOptions.personalBin stands in for it (the tests' own names).
 */
export const PERSONAL_BIN = [
  '11fc0d6e3790776ae1850ceda4706986673f2aadee89ebfacb259c1a6bd93b98',
  'e57d7b20caf96028c6d1fa8d0ea9c3f8613a648e26202a3fdf2e959f66a6a23a',
  '527bab2531417f0e9e7c4346e4e7f1a7327db979e80f764c4aed73ffde75f768',
] as const

/** Whether `name` in bin/ of ~/.claude is a personal script: the SHA-256 of its lower case is on `list`. */
export function isPersonalBin(name: string, list: readonly string[] = PERSONAL_BIN): boolean {
  return list.includes(createHash('sha256').update(name.toLowerCase(), 'utf8').digest('hex'))
}

/** Q15: the qmd scripts; they go or stay with the qmd hook and the qmd record of .claude.json. */
export const QMD_BINS = ['qmd-mcp', 'qmd-refresh', 'qmd-sync-main'] as const
/** The file whose presence makes worfy see the old Harness (locate.ts); the move removes it last. */
export const LEGACY_MARKER = join('bin', 'epic-status')

/**
 * The headings of the shared rules of the old CLAUDE.md, as worfy-harness ticket 02 imported them
 * (harness/rules/global.md before ticket 05 moved the rules into hooks). A section with one of
 * these headings is the Harness's; it is removed by default when the plugin's rules carry it.
 */
export const IMPORTED_CLAUDE_MD_HEADINGS = [
  'Workflow: orchestrator + subagents',
  'Standing authorization',
  'Project profile',
  'Default loop',
  'Answering, not exploring',
  'Plain language',
  'Phase 0 — map before touching anything',
  'Delegate by default',
  'Your own hands — a closed list',
  'Quota',
  'Long output: filter first, delegate second',
  'Subagent contract',
  'Evidence before "green"',
  'Phase 2 — review before reporting',
  'Phase 3 — state, then report',
  'Context hygiene',
] as const

/**
 * Imported sections the plugin carries without a heading of the same name: the intro of
 * "Workflow: orchestrator + subagents" opens the plugin's orchestrator rules (ticket 05).
 */
const CARRIED_BY_INTRO: Readonly<Record<string, string>> = {
  'Workflow: orchestrator + subagents': join('hooks', 'rules', 'orchestrator.md'),
}
/** Imported sections that stay personal, with why (ticket 05: the plugin does not consent for the user). */
const PERSONAL_RULES: Readonly<Record<string, string>> = {
  'Standing authorization':
    "the user's own consent to spawn subagents without asking: the plugin does not give it on the user's behalf, so it stays in the personal CLAUDE.md",
}

export const QMD_WARNING =
  'The installed plugin does not register qmd yet: until it does, Claude Code sessions have no qmd, and agents search with grep over the qmd.fallback_grep of the Profile.'
export const RUNNING_SESSIONS_WARNING =
  'Claude Code sessions that are already running started with the old hooks and keep them: restart them after the move.'
const NOT_IN_PLUGIN = 'not in the plugin: stays in ~/.claude'

export interface PlanOptions {
  claudeHome: string
  harnessHome: string
  /** Claude Code's .claude.json (claudeJsonPath()). */
  claudeJson: string
  /** What `$HOME` and `~` mean in the commands of settings.json: the HOME Claude Code runs with. */
  userHome: string
  /**
   * The bridge the status line runs: bridgeFile() of src/main/harness/status-line.ts in the Harness home
   * (worfy-harness-standalone ticket 04); null in a dev build.
   */
  bridgeScript: string | null
  /**
   * The folder the move copies `bridgeScript` from into the Harness home (placeBridge()): the packaged
   * app's Resources. Unset or null: nothing is copied, and `bridgeScript` has to be there already.
   */
  bridgeSource?: string | null
  /** The system the status line command is written for; that of this process by default. */
  platform?: NodeJS.Platform
  /** Whether this run may move (moveOffered()). */
  offered: boolean
  /** The environment of `git` (HOME of the sandbox in tests); process.env by default. */
  env?: NodeJS.ProcessEnv
  /** The SHA-256 list of the personal scripts of bin/ (isPersonalBin); PERSONAL_BIN by default. */
  personalBin?: readonly string[]
  /** The installer's state of the plugin; undefined when not asked (the version chip's offer). */
  pluginState?: HarnessState
}

/**
 * Claude Code's .claude.json: `$CLAUDE_CONFIG_DIR/.claude.json` when that variable is set, else
 * `~/.claude.json` (the Claude Code binary of the SDK 0.3.289 reads it so). A WORFY_CLAUDE_HOME
 * sandbox gives Claude Code CLAUDE_CONFIG_DIR = that folder (claudeCommandEnv), so it is inside it.
 */
export function claudeJsonPath(env: Readonly<Record<string, string | undefined>>, claudeHome: string, home: string = homedir()): string {
  if (env.WORFY_CLAUDE_HOME) return join(claudeHome, '.claude.json')
  if (env.CLAUDE_CONFIG_DIR) return join(resolve(env.CLAUDE_CONFIG_DIR), '.claude.json')
  return join(home, '.claude.json')
}

/** A hook record of settings.json: `hooks[event][group].hooks[index]`. */
export interface HookRef {
  event: string
  group: number
  index: number
  command: string
}

/** What a row does when it is removed; apply.ts carries it out. */
export type Operation =
  | { kind: 'file'; rel: string }
  /** `targets`: the files of the Claude home the hook runs, or may run. A row offering only "Keep" has this operation too. */
  | { kind: 'hook'; hook: HookRef; targets: string[] }
  | { kind: 'status-line'; command: string }
  | { kind: 'qmd'; bins: string[]; hooks: HookRef[]; mcp: boolean }
  | { kind: 'claude-md'; start: number; end: number }
  | { kind: 'state'; from: string; to: string; merge: boolean }
  | { kind: 'profile'; profile: LegacyProfile; to: string }

export interface BuiltPlan {
  view: MigrationPlan
  /** Row id → its operation; rows offering only "Keep" have none, but for the hooks. */
  operations: Map<string, Operation>
  /** Whether anything of the old Harness is there for a move to take. */
  legacyFound: boolean
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function readJson(path: string): { text: string; json: Json } | null {
  const text = readText(path)
  if (text === null) return null
  try {
    const json = parseJsonText(text)
    return isObject(json) ? { text, json } : null
  } catch {
    return null
  }
}

const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const listDir = (path: string): string[] => (isDir(path) ? readdirSync(path).filter((name) => name !== '.DS_Store').sort() : [])

/**
 * The bridge of another build that a status line command runs, with the text after it; null when
 * the form offers no status line row. On macOS as before worfy-windows ticket 13: only the sh entry
 * counts, and the row is there when the file it names (expanded, resolved) is not `bridgeScript` —
 * so a relative path in a development build (`bridgeScript` null) shows none. On Windows either form
 * counts (status-line.ts), compared as Windows compares paths.
 */
export function otherBuildBridge(command: string, { platform, bridgeScript, userHome }: { platform: NodeJS.Platform; bridgeScript: string | null; userHome: string }): { bridge: string; rest: string } | null {
  const found = bridgeOf(command)
  if (found === null) return null
  const target = pathTarget(found.bridge, userHome)
  if (platform !== 'win32') {
    if ((found.bridge.split('/').at(-1) ?? '') !== BRIDGE_ENTRY) return null
    return target === bridgeScript ? null : found
  }
  // A Windows path is read as one on any host (tests run on macOS and Linux too).
  const windowsTarget = isWindowsAbsolutePath(found.bridge) ? found.bridge : target
  const ours = windowsTarget !== null && bridgeScript !== null && samePath(platform, windowsTarget, bridgeScript)
  return ours ? null : found
}

/** A path for the form: under the user's home folder it starts with `~`. */
function shown(path: string): string {
  const home = homedir()
  return path === home || path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path
}

/**
 * The `##` and `###` sections of a markdown text: the line each starts at, and the line it ends
 * before — the next heading of any level (`#` to `######`), so an H1 or an H4 after a section, and
 * what follows it, never belong to that section. Fenced code is skipped.
 */
export function markdownSections(text: string): { heading: string; start: number; end: number }[] {
  const lines = text.split('\n')
  const headings: { heading: string; level: number; start: number }[] = []
  let fence: string | null = null
  lines.forEach((line, index) => {
    const marker = /^\s*(```+|~~~+)/.exec(line)?.[1]
    if (marker !== undefined) {
      if (fence === null) fence = marker[0] ?? null
      else if (marker[0] === fence) fence = null
      return
    }
    if (fence !== null) return
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (match !== null) headings.push({ heading: match[2] ?? '', level: match[1]?.length ?? 0, start: index })
  })
  return headings.flatMap((section, i) =>
    section.level === 2 || section.level === 3 ? [{ heading: section.heading, start: section.start, end: headings[i + 1]?.start ?? lines.length }] : [],
  )
}

/** The `##`/`###` headings of the plugin's rules (hooks/rules/*.md): what the plugin now says itself. */
function pluginRuleHeadings(pluginDir: string): Set<string> {
  const out = new Set<string>()
  const dir = join(pluginDir, 'hooks', 'rules')
  for (const name of listDir(dir)) {
    if (!name.endsWith('.md')) continue
    for (const { heading } of markdownSections(readText(join(dir, name)) ?? '')) out.add(heading)
  }
  return out
}

/** Whether the plugin's .mcp.json registers a server named qmd. */
function pluginRegistersQmd(pluginDir: string): boolean {
  const mcp = readJson(join(pluginDir, '.mcp.json'))?.json
  const servers = mcp && isObject(mcp.mcpServers) ? mcp.mcpServers : mcp
  return isObject(servers) && 'qmd' in servers
}

interface RowInput {
  id: string
  group: MigrationGroup
  label: string
  detail?: string | null
  note?: string | null
  /** Whether "Remove" is offered; without it the row offers only "Keep". */
  removable: boolean
  defaultChoice?: MigrationChoice
}

function row(input: RowInput): MigrationRow {
  return {
    id: input.id,
    group: input.group,
    label: input.label,
    detail: input.detail ?? null,
    note: input.note ?? null,
    choices: input.removable ? ['remove', 'keep'] : ['keep'],
    defaultChoice: input.removable ? (input.defaultChoice ?? 'remove') : 'keep',
  }
}

/** The hook records of settings.json, in file order. */
export function hookRecords(settings: Json | undefined): HookRef[] {
  const hooks = settings?.hooks
  if (!isObject(hooks)) return []
  const out: HookRef[] = []
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    groups.forEach((group: unknown, groupIndex) => {
      const entries = isObject(group) && Array.isArray(group.hooks) ? group.hooks : []
      entries.forEach((entry: unknown, index) => {
        if (isObject(entry) && typeof entry.command === 'string') out.push({ event, group: groupIndex, index, command: entry.command })
      })
    })
  }
  return out
}

export const hookId = (hook: HookRef): string => `hook:${hook.event}:${hook.group}:${hook.index}:${hook.command}`

/** Builds the rows of the form from the disk; see the header of this file. */
export function buildPlan(options: PlanOptions): BuiltPlan {
  const { claudeHome, harnessHome, claudeJson, userHome } = options
  const pluginDir = join(harnessHome, 'plugin')
  const operations = new Map<string, Operation>()
  const rows: MigrationRow[] = []
  const add = (value: MigrationRow, operation?: Operation): void => {
    rows.push(value)
    if (operation !== undefined && value.choices.includes('remove')) operations.set(value.id, operation)
  }

  // Files and folders of the old Harness that the plugin carries under the same name.
  const fileRows = new Map<string, MigrationRow>()
  for (const dir of ['agents', 'skills', 'bin', 'hooks'] as const) {
    for (const name of listDir(join(claudeHome, dir))) {
      if (dir === 'bin' && (isPersonalBin(name, options.personalBin) || (QMD_BINS as readonly string[]).includes(name))) continue
      const rel = join(dir, name)
      // The plugin's hooks are Node scripts now: an old hooks/<name>.sh is the plugin's hooks/<name>.mjs.
      // A retired hook counts as the plugin's: the Harness file goes, with nothing in its place.
      const inPlugin =
        existsSync(join(pluginDir, dir, name)) ||
        (dir === 'hooks' && name.endsWith('.sh') && existsSync(join(pluginDir, dir, `${name.slice(0, -3)}.mjs`))) ||
        (dir === 'hooks' && (RETIRED_HOOKS as readonly string[]).includes(name))
      // An agent or skill is the Harness's only by the names of Q19. One the plugin got later (the critic,
      // connect-project, the copied skills) is the user's own in ~/.claude, even under a name the plugin carries.
      const harness =
        dir === 'agents' ? (HARNESS_AGENTS as readonly string[]).includes(name) : dir === 'skills' ? (HARNESS_SKILLS as readonly string[]).includes(name) : true
      if (!harness) continue
      const value = row({ id: `file:${rel}`, group: 'files', label: shown(join(claudeHome, rel)), removable: inPlugin, note: inPlugin ? null : NOT_IN_PLUGIN })
      fileRows.set(rel, value)
      add(value, { kind: 'file', rel })
    }
  }
  const readme = join('profiles', 'README.md')
  if (existsSync(join(claudeHome, readme)) && existsSync(join(pluginDir, readme))) {
    const value = row({ id: `file:${readme}`, group: 'files', label: shown(join(claudeHome, readme)), removable: true })
    fileRows.set(readme, value)
    add(value, { kind: 'file', rel: readme })
  }

  // CLAUDE.md by sections.
  const claudeMdPath = join(claudeHome, 'CLAUDE.md')
  const claudeMdText = readText(claudeMdPath)
  let claudeMd: MigrationPlan['claudeMd'] = null
  if (claudeMdText !== null) {
    const pluginHeadings = pluginRuleHeadings(pluginDir)
    const lines = claudeMdText.split('\n')
    const sections: ClaudeMdSection[] = markdownSections(claudeMdText).map(({ heading, start, end }, index) => {
      const imported = (IMPORTED_CLAUDE_MD_HEADINGS as readonly string[]).includes(heading)
      const personal = PERSONAL_RULES[heading]
      const intro = CARRIED_BY_INTRO[heading]
      const carried = imported && personal === undefined && (pluginHeadings.has(heading) || (intro !== undefined && existsSync(join(pluginDir, intro))))
      const id = `claude-md:${index}:${heading}`
      const value = {
        ...row({
          id,
          group: 'claude-md',
          label: heading,
          removable: true,
          defaultChoice: carried ? 'remove' : 'keep',
          note: personal ?? (imported && !carried ? "a rule of the old Harness that the plugin's rules do not carry: stays by default" : null),
        }),
        text: lines.slice(start, end).join('\n'),
        start,
        end,
      }
      operations.set(id, { kind: 'claude-md', start, end })
      return value
    })
    claudeMd = { path: shown(claudeMdPath), text: claudeMdText, sections }
  }

  // settings.json: hook records that run a file of the first group, and the status line. A command may
  // name the Claude home by its own path or, when ~/.claude is a link, by the folder it leads to.
  const claudeHomes = [...new Set([claudeHome, realpathOrSelf(claudeHome)])]
  const relOf = (target: string | null): string | null => (target === null ? null : (claudeHomes.map((home) => inside(home, target)).find((rel) => rel !== null) ?? null))
  const settings = readJson(join(claudeHome, 'settings.json'))
  const qmdBins = QMD_BINS.map((name) => join('bin', name)).filter((rel) => existsSync(join(claudeHome, rel)))
  const removable = [...[...fileRows].filter(([, file]) => file.choices.includes('remove')).map(([rel]) => rel), ...qmdBins]
  const qmdHooks: HookRef[] = []
  for (const hook of hookRecords(settings?.json)) {
    const { steps, substitutes } = hookRun(hook.command, userHome)
    const entries = steps
      .filter((step) => !step.idle)
      .map((step) => {
        const [dir = '', name = ''] = relOf(step.target)?.split(sep) ?? []
        return join(dir, name)
      })
    const isQmd = (rel: string): boolean => QMD_BINS.some((name) => rel === join('bin', name))
    const harness = entries.filter((rel) => removable.includes(rel) || isQmd(rel))
    // What the command does besides running Harness files leaves settings.json with them.
    const own = substitutes || harness.length < entries.length || steps.some((step) => step.loads)
    if (!own && harness.length > 0 && harness.every(isQmd)) {
      qmdHooks.push(hook)
      continue
    }
    // What else the command may run: only a file the move can take matters.
    const named = substitutes || steps.some((step) => !step.sure) ? removable.filter((rel) => namesFile(hook.command, rel, claudeHomes, userHome)) : []
    const stays = entries.map((rel) => fileRows.get(rel)).find((file) => file !== undefined)
    if (harness.length === 0 && stays === undefined && named.length === 0) continue
    const list = (rels: string[]): string => [...new Set(rels)].map((rel) => shown(join(claudeHome, rel))).join(', ')
    const value = row({
      id: hookId(hook),
      group: 'hooks',
      label: hook.command,
      detail: `${hook.event}: ${JSON.stringify((settings?.json.hooks as Record<string, { hooks: unknown[] }[]>)[hook.event]?.[hook.group]?.hooks[hook.index])}`,
      removable: harness.length > 0,
      defaultChoice: own ? 'keep' : 'remove',
      note:
        harness.length > 0
          ? own
            ? `does more than run ${list(harness)}: Remove takes the whole command with it. To keep the rest, change the command in settings.json first`
            : null
          : named.length > 0
            ? `names ${list(named)}, and worfy cannot tell what the whole command does: keep what it names, or change this hook in settings.json first`
            : `runs ${stays?.label ?? ''}, which is not in the plugin`,
    })
    add(value)
    operations.set(value.id, { kind: 'hook', hook, targets: [...new Set([...harness, ...named])] })
  }

  const statusLine = settings?.json.statusLine
  if (isObject(statusLine) && typeof statusLine.command === 'string') {
    // A bridge of another build (otherBuildBridge); this build's is left alone.
    const platform = options.platform ?? process.platform
    const found = otherBuildBridge(statusLine.command, { platform, bridgeScript: options.bridgeScript, userHome })
    if (found !== null) {
      const bridge = options.bridgeScript
      // The bridge in the Harness home, or the app's copy the move puts there.
      const sourceDir = options.bridgeSource ?? null
      const source = sourceDir === null ? null : bridgeFile(platform, sourceDir)
      const reason =
        bridge === null
          ? 'a development build: it has no status line bridge of its own'
          : existsSync(bridge) || (source !== null && existsSync(source))
            ? null
            : `this build has no ${source ?? bridge}`
      const command = bridge === null ? null : bridgeCommand(platform, bridge, found.rest)
      add(
        row({
          id: 'status-line',
          group: 'status-line',
          label: statusLine.command,
          detail: reason === null ? `becomes: ${command ?? ''}` : null,
          removable: reason === null,
          note: reason,
        }),
        command === null ? undefined : { kind: 'status-line', command },
      )
    }
  }

  // The qmd group: three scripts, the hook and the record in .claude.json go or stay together.
  const claudeJsonText = readText(claudeJson)
  let qmdRecord = false
  if (claudeJsonText !== null) {
    try {
      const parsed: unknown = JSON.parse(claudeJsonText)
      const qmd = isObject(parsed) && isObject(parsed.mcpServers) ? parsed.mcpServers.qmd : undefined
      if (isObject(qmd) && typeof qmd.command === 'string') {
        const rel = relOf(commandTarget(qmd.command, userHome))
        qmdRecord = rel !== null && rel.startsWith(join('bin', 'qmd-'))
      }
    } catch {
      qmdRecord = false
    }
  }
  if (qmdBins.length > 0 || qmdHooks.length > 0 || qmdRecord) {
    const members = [
      ...qmdBins.map((rel) => shown(join(claudeHome, rel))),
      ...qmdHooks.map((hook) => `${hook.event} hook: ${hook.command}`),
      ...(qmdRecord ? [`mcpServers.qmd in ${shown(claudeJson)}`] : []),
    ]
    add(
      row({
        id: 'qmd',
        group: 'qmd',
        label: 'qmd of the old Harness',
        detail: members.join('\n'),
        removable: true,
        note: pluginRegistersQmd(pluginDir) ? null : QMD_WARNING,
      }),
      { kind: 'qmd', bins: qmdBins, hooks: qmdHooks, mcp: qmdRecord },
    )
  }

  // The machine state: Gate registry, Gate markers and worktree locks move into the Harness home.
  const registryRel = join('gate', 'config.json')
  const registryText = readText(join(claudeHome, registryRel))
  const states: { id: string; from: string; to: string; merge: boolean }[] = [
    { id: 'state:gate-config', from: registryRel, to: join('gate', 'config.json'), merge: false },
    { id: 'state:gate-state', from: join('gate', 'state'), to: join('gate', 'state'), merge: true },
    { id: 'state:worktree-sessions', from: 'worktree-sessions', to: 'worktree-sessions', merge: true },
  ]
  for (const state of states) {
    if (!existsSync(join(claudeHome, state.from))) continue
    const taken = !state.merge && existsSync(join(harnessHome, state.to))
    add(
      row({
        id: state.id,
        group: 'state',
        label: `${shown(join(claudeHome, state.from))} → ${shown(join(harnessHome, state.to))}`,
        removable: !taken,
        note: taken ? `${shown(join(harnessHome, state.to))} is already there` : state.merge ? 'files already in the target stay as they are' : null,
      }),
      { kind: 'state', from: state.from, to: state.to, merge: state.merge },
    )
  }

  // Profiles of schema 1 → <harnessHome>/projects/<p>/, schema 2.
  const homes = { claudeHome, harnessHome }
  const profiles: MigrationProfile[] = readLegacyProfiles(claudeHome, registryText, userHome, options.env).map((profile) => {
    const to = join('projects', profile.name)
    const taken = existsSync(join(harnessHome, to))
    const id = `profile:${profile.name}`
    const files = [
      { path: shown(join(profile.dir, 'profile.json')), before: profile.jsonText, after: jsonText(profileToSchema2(profile.json, profile.fields, homes)) },
      ...(profile.rules === null ? [] : [{ path: shown(join(profile.dir, 'rules.md')), before: profile.rules, after: rewriteHarnessPaths(profile.rules, homes) }]),
    ]
    const value: MigrationProfile = {
      ...row({
        id,
        group: 'profiles',
        label: `${shown(profile.dir)} → ${shown(join(harnessHome, to))}`,
        removable: !taken,
        note: taken ? `${shown(join(harnessHome, to))} is already there` : null,
      }),
      name: profile.name,
      fields: profile.fields,
      modeReason: profile.modeReason,
      files,
      carried: profile.carried,
    }
    if (!taken) operations.set(id, { kind: 'profile', profile, to })
    return value
  })

  const missing: string[] = []
  if (!options.offered) missing.push('a development build on the real ~/.claude does not move the Harness: start the packaged app, or set WORFY_CLAUDE_HOME to a sandbox')
  const plugin = options.pluginState
  if (plugin !== undefined) {
    if (plugin.kind === 'not-installed') missing.push('the plugin worfy is not installed: install it first from the version chip in the footer')
    else if (plugin.kind === 'outdated') missing.push('the plugin worfy is not the version of this build: update or replace it first from the version chip in the footer')
    else if (plugin.kind === 'error') missing.push(`the plugin worfy reports an error (${plugin.step}): ${plugin.reason}`)
    else if (!plugin.enabled) missing.push('the plugin worfy is disabled in Claude Code: enable it first')
  }
  const legacyFound =
    rows.some((value) => value.choices.includes('remove')) ||
    (claudeMd?.sections.some((section) => section.defaultChoice === 'remove') ?? false) ||
    profiles.some((value) => value.choices.includes('remove'))
  if (!legacyFound) missing.push('nothing of the old Harness is left in ~/.claude')

  const warnings = rows.some((value) => value.group === 'hooks') || qmdHooks.length > 0 ? [RUNNING_SESSIONS_WARNING] : []

  return {
    view: {
      offered: options.offered,
      available: missing.length === 0 && plugin !== undefined,
      missing,
      claudeHome,
      harnessHome,
      claudeJson,
      rows,
      claudeMd,
      profiles,
      warnings,
    },
    operations,
    legacyFound,
  }
}

/** Whether the version chip offers the form: anything of the old Harness that a move would take. Runs no `claude`. */
export function hasLegacyHarness(options: Omit<PlanOptions, 'pluginState'>): boolean {
  return buildPlan(options).legacyFound
}
