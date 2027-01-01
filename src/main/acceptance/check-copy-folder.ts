// The folder of one Check copy (worfy-guided-acceptance ticket 06), `<Project data folder>/check-copy/<id>/`, and what is laid
// out in it before the copy starts: worfy's own data with one Project, and what Claude Code would have kept of its Sessions.
// Everything the copy reads and writes lies here, and the folder is removed with the copy (check-copy.ts). Each check gets one of
// its own, also when two are over the same data.
//
//   data/     WORFY_DATA_DIR: projects.json and the Layout of the Project
//   claude/   WORFY_CLAUDE_HOME: the transcripts of the Sessions
//   codex/    CODEX_HOME, empty
//   home/     the home folder of the copy, empty
//   project/  the Project: the files of `project/` of the recipe's data, with a repository worfy makes itself
//   agent/    the scripts of the stand-in agent
//   ask.json, answer.json  the talk of the two copies (src/shared/ipc/check-copy.ts)
//   picture.png            the window as it was when "Something is wrong" was pressed, until it is sent
//
// The files come from the data folder of a Check recipe (recipe-data.ts): made-up, small, and never run from.
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import nativePath from 'node:path'
import type { RecipeData, RecipeTalkLine } from '../../shared/acceptance/recipe'
import { projectDirName } from '../claude-home/project-dir'

export interface CopyFolder {
  root: string
  data: string
  claude: string
  codex: string
  home: string
  project: string
  agent: string
  ask: string
  answer: string
  picture: string
  /** The path of a program the copy does not have. */
  absent: (program: string) => string
}

/** The folder of a Project's Check copies below its data folder. */
export const CHECK_COPIES = 'check-copy'

export function copyFolder(root: string, paths: Pick<typeof nativePath, 'join'> = nativePath): CopyFolder {
  const at = (...parts: string[]): string => paths.join(root, ...parts)
  return {
    root,
    data: at('data'),
    claude: at('claude'),
    codex: at('codex'),
    home: at('home'),
    project: at('project'),
    agent: at('agent'),
    ask: at('ask.json'),
    answer: at('answer.json'),
    picture: at('picture.png'),
    // Below a folder nothing makes: a program written into the home folder of the copy is not found either.
    absent: (program) => at('absent', program),
  }
}

/** The id of the made-up Project, as worfy makes one: a name and the eight signs of a hash. */
export const SAMPLE_PROJECT = { id: 'sample-0000000a', name: 'Sample project' }

/** The stand-in script of a copy whose data names none. */
export const OWN_SCRIPT = 'check-copy'

/** What the stand-in agent of a copy answers to every message. */
const NO_MODEL = 'This is a check copy of worfy: no model answers here.'

function ownScript(): string {
  const message = (record: Record<string, unknown>, n: number): string => JSON.stringify({ ...record, session_id: '{{session}}', uuid: `00000000-0000-4000-8000-00000000000${n}` })
  return `${[
    JSON.stringify({ fake: 'wait_message' }),
    message({ type: 'system', subtype: 'init', cwd: '{{cwd}}', tools: [], mcp_servers: [], model: MODEL, permissionMode: 'default', slash_commands: [], apiKeySource: 'none' }, 1),
    message({ type: 'assistant', message: { id: 'msg_check_copy', model: MODEL, type: 'message', role: 'assistant', content: [{ type: 'text', text: NO_MODEL }], stop_reason: null }, parent_tool_use_id: null }, 2),
    message(
      { type: 'result', subtype: 'success', is_error: false, result: NO_MODEL, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 0, num_turns: 1, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, permission_denials: [], stop_reason: 'end_turn' },
      3,
    ),
  ].join('\n')}\n`
}

const MODEL = 'claude-opus-4-1'
/** Between two rounds of a talk that is said several times over. */
const ROUND_PAUSE_S = 30

export interface TalkPlace {
  sessionId: string
  cwd: string
  title: string
  /** When the talk ended, in ms. */
  endedAt: number
  repeat: number
}

/** The ids a talk gives its calls and Subagents: they differ in each round, as Claude Code never uses one twice. */
function idsOf(lines: readonly RecipeTalkLine[]): Set<string> {
  const ids = new Set<string>()
  for (const { content, agent } of lines) {
    if (agent !== undefined) ids.add(agent)
    if (typeof content === 'string') continue
    for (const block of content as { type?: unknown; id?: unknown }[]) if (block?.type === 'tool_use' && typeof block.id === 'string') ids.add(block.id)
  }
  return ids
}

/** `value` with `change` applied to each string in it. */
function eachString(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((each) => eachString(each, change))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, eachString(each, change)]))
  return value
}

/** The transcript of a talk as Claude Code keeps it, and those of its Subagents by their ids. */
export function transcriptOf(lines: readonly RecipeTalkLine[], place: TalkPlace): { own: string; agents: ReadonlyMap<string, string> } {
  const { sessionId, cwd, title, endedAt, repeat } = place
  const ids = idsOf(lines)
  const round = Math.max(0, ...lines.map(({ at }) => at)) + ROUND_PAUSE_S
  const startedAt = endedAt - (round * repeat - ROUND_PAUSE_S) * 1000
  const own: string[] = []
  const agents = new Map<string, string[]>()
  let n = 0
  let said = 0
  for (let i = 0; i < repeat; i += 1) {
    for (const line of lines) {
      n += 1
      // A message of the person is text; a list from `user` holds the results of calls.
      if (line.type === 'user' && line.agent === undefined && typeof line.content === 'string') said += 1
      const inRound = (text: string): string => (ids.has(text) && i > 0 ? `${text}_${i + 1}` : text.replaceAll('{{n}}', String(said)))
      const agentId = line.agent === undefined ? undefined : inRound(line.agent)
      const record = JSON.stringify({
        type: line.type,
        isSidechain: agentId !== undefined,
        timestamp: new Date(startedAt + (i * round + line.at) * 1000).toISOString(),
        cwd,
        sessionId,
        entrypoint: 'sdk-ts',
        gitBranch: 'main',
        uuid: `${sessionId}-${n}`,
        message: { role: line.type, content: eachString(line.content, inRound), ...(line.type === 'assistant' ? { id: `msg_${n}`, model: MODEL } : {}) },
        ...(line.result === undefined ? {} : { toolUseResult: eachString(line.result, inRound) }),
        ...(agentId === undefined ? {} : { agentId }),
      })
      if (agentId === undefined) own.push(record)
      else agents.set(agentId, [...(agents.get(agentId) ?? []), record])
    }
  }
  own.push(JSON.stringify({ type: 'custom-title', customTitle: title, sessionId }))
  const text = (records: readonly string[]): string => `${records.join('\n')}\n`
  return { own: text(own), agents: new Map([...agents].map(([id, records]) => [id, text(records)])) }
}

/** The files of the recipe's data by their path below its folder, `/` between the parts, and what they say. */
export interface CopyData {
  files: ReadonlyMap<string, Uint8Array>
  data: RecipeData
}

export interface LaidOut {
  /** The Node of each Session by its title. */
  nodes: ReadonlyMap<string, string>
  /** The stand-in script of the copy's Sessions. */
  script: string
}

/** How long ago a talk ended when the data does not say. */
const MINUTES_AGO = 10

/** Writes what the copy starts with. `folder.root` exists, and nothing is in it. */
export async function layOut(folder: CopyFolder, { files, data }: CopyData, now: number): Promise<LaidOut> {
  const { join, dirname } = nativePath
  for (const each of [folder.data, folder.claude, folder.codex, folder.home, folder.project, folder.agent]) await mkdir(each, { recursive: true, mode: 0o700 })
  const write = async (file: string, content: string | Uint8Array): Promise<void> => {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
  }
  await write(join(folder.agent, `${OWN_SCRIPT}.jsonl`), ownScript())
  for (const [name, bytes] of files) {
    const [top, ...rest] = name.split('/')
    if (top === 'project') await write(join(folder.project, ...rest), bytes)
    // The one script the rules of the recipe have read (readRecipeScript), and no other file of agent/.
    if (name === `agent/${data.script}.jsonl`) await write(join(folder.agent, ...rest), bytes)
  }

  const transcripts = join(folder.claude, 'projects', projectDirName(folder.project))
  const nodes: { id: string; title: string; node: object }[] = []
  let column = 0
  for (const { title, kind, lines, repeat = 1, minutes_ago: minutes = MINUTES_AGO } of data.sessions) {
    const sessionId = lines.length === 0 ? undefined : randomUUID()
    if (sessionId !== undefined) {
      const { own, agents } = transcriptOf(lines, { sessionId, cwd: folder.project, title, endedAt: now - minutes * 60_000, repeat })
      await write(join(transcripts, `${sessionId}.jsonl`), own)
      for (const [id, text] of agents) await write(join(transcripts, sessionId, 'subagents', `agent-${id}.jsonl`), text)
    }
    const said = sessionId === undefined ? {} : { sessionId }
    if (kind === 'orchestrator') {
      nodes.push({ id: 'orch', title, node: { id: 'orch', kind: 'orchestrator', x: 40, y: 40, w: 420, h: 260, locked: true, data: said } })
      continue
    }
    const id = `session-${nodes.length + 1}`
    const place = { x: 520 + (column % 3) * 400, y: 40 + Math.floor(column / 3) * 280, w: 360, h: 240 }
    column += 1
    nodes.push({ id, title, node: { id, kind: 'session', ...place, data: { origin: 'worfy', vendor: 'claude', ...(kind === 'product' ? { kind } : {}), ...said } } })
  }
  await write(join(folder.data, SAMPLE_PROJECT.id, 'layout.json'), JSON.stringify({ nodes: nodes.map(({ node }) => node), viewport: { x: 20, y: 40, zoom: 0.8 } }))
  await write(join(folder.data, 'projects.json'), JSON.stringify({ projects: [{ ...SAMPLE_PROJECT, path: folder.project, localOnly: true }], activeId: SAMPLE_PROJECT.id }))
  return { nodes: new Map(nodes.map(({ id, title }) => [title, id])), script: data.script ?? OWN_SCRIPT }
}

/** Runs git and waits for its end; rejects when it fails. */
export type CopyGit = (args: readonly string[], options: { cwd: string; env: Record<string, string> }) => Promise<void>

export const copyGit: CopyGit = (args, { cwd, env }) =>
  new Promise((resolve, reject) => {
    execFile('git', [...args], { cwd, env, windowsHide: true, timeout: 60_000 }, (error, _stdout, stderr) => (error === null ? resolve() : reject(new Error(`git ${args[0]} failed: ${stderr.trim() || error.message}`))))
  })

/**
 * Makes the repository of the made-up Project, in the environment of the copy: with no configuration of the person or of the
 * system, and with no template, so no hook is there to run.
 */
export async function makeRepository(folder: CopyFolder, copyEnv: Readonly<Record<string, string>>, git: CopyGit = copyGit): Promise<void> {
  const env = { ...copyEnv, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }
  const run = (...args: string[]): Promise<void> => git(args, { cwd: folder.project, env })
  await run('init', '--quiet', '--template=', '--initial-branch=main')
  await run('add', '--all')
  await run('-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '--message', 'Sample files')
}
