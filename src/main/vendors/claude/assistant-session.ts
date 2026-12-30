// The Session of the Assistant on Claude Code (worfy-assistant ticket 10; ADR-0114, point 2 and boundary 1; spec, the
// Session of the Assistant). One Claude Code per wake and per message of the user, started here and closed after its
// result (src/main/assistant/session/runner.ts, chat.ts); the Assistant on Codex is not in this Epic.
//
// - Where: a folder of its own in worfy's data folder, outside every Project (assistantSessionDir), and no settings
//   file at all (`settingSources: []`): no Project's CLAUDE.md, hooks or settings load, nor the user's.
// - Its rules: the third kind of Session for the Harness, WORFY_SESSION_KIND=assistant
//   (ASSISTANT_SESSION_KIND). The Harness plugin of this build comes along, as in every Session of worfy; its rules
//   hook gives such a Session harness/hooks/rules/assistant.md.
// - Its tools: only those of `worfy-app` (src/main/mcp/app-server.ts). No built-in tool at all (`tools: []`) — so no
//   Bash, no file write, no web — and the tools that would be anyway are named in `disallowedTools` too. One MCP server,
//   worfy-app, in-process; the policy tier lets no other server in (`allowedMcpServers: []` cuts the user's servers and
//   the connectors of claude.ai; an SDK server is not cut by it), and none of the Harness plugin is passed. The tools of
//   worfy-app are allowed by name (`allowedTools`) under `dontAsk`, which denies every other tool without asking:
//   containment rests on `tools: []`, `dontAsk` and `allowedTools`. No canUseTool: under dontAsk Claude Code never
//   calls it. No `allowManagedPermissionRulesOnly` either: it makes Claude Code ignore allowedTools, and dontAsk then
//   denies every tool of worfy-app (test/contract/assistant-session-claude.test.ts runs the real Claude Code); with
//   `settingSources: []` no allow rule of a settings file loads anyway.
// - Its model: the strong one (ASSISTANT_SESSION_MODEL). Haiku 5.5 only sorts the text of outside sources (ticket 11).
// - Each automatic wake is a new Session: the id it is given, never `resume` or `continue`, and no transcript under
//   ~/.claude/projects (`persistSession: false`) — what the next Session must know is in the memory file.
// - The Chat with the user is one Session that goes on (`chat`; worfy-polish ticket 371, ADR-0114, the Amendment of
//   2026-12-24): its transcript is kept, and each message resumes it in a new process with these same options, so a new
//   build's tools, rules and model hold from the next message on. Here nothing of its rights differs from a wake's
//   Session: that is the Chat under «Only worfy's own data». With `freedom` in its spec it is a full Session, whose
//   options are assistant-chat-options.ts (worfy-polish ticket 556); a wake never has them.
//   `snapshot: false`: Claude Code would else send the system prompt it recorded at the start of the conversation, the
//   rules of an older build or the language the Guide had then. `idleCompaction: false`: Claude Code would else compact
//   by itself when a conversation is resumed after its prompt cache ran out; when to compact is worfy's rule (chat.ts).
//   A full context window is still compacted by Claude Code. The folder is the wakes' own, and no list of Sessions
//   shows it (src/main/storage/own-sessions.ts).
// - No attachment: a title or a note other people wrote may hold `@path`, and Claude Code would read that file into the
//   message though no tool is offered (attachments.ts).
// - No API key: it runs on the user's subscription, as every Session of worfy, and what it is told of the Limits reaches
//   the app's Limits (observedByLimits).
import type { Options, Query } from '@anthropic-ai/claude-agent-sdk'
import { APP_TOOL_NAMES, appToolUseName, WORFY_APP_SERVER_NAME } from '../../../shared/assistant/app-tools'
import { withoutApiKeys, type Env } from '../../agent/env'
import { exitedOrKilled } from '../../agent/session/process'
import type { ClaudeCodeProcess } from '../../agent/session/types'
import { assistantSessionDir } from '../../storage/own-sessions'
import { PLAIN_PROMPT_ENV } from './attachments'
import type { ChatFreedom } from './assistant-chat-options'
import { sdkServerConfig, type ClaudeMcpServer } from './mcp'
import { ONE_SHOT_DISALLOWED_TOOLS } from './one-shot'
import { ASSISTANT_SESSION_KIND, claudeExecutablePath, SESSION_KIND_VARIABLE, watchedSpawn, type RuntimeInfo } from './options'

/**
 * The model the Assistant reasons on: the alias of the strongest one, as a Product Session's (PRODUCT_SESSION_MODEL).
 * Decided without the owner (ticket 10, result section).
 */
export const ASSISTANT_SESSION_MODEL = 'opus'
/**
 * The most turns one wake of the Assistant may take: reading items, threads and tails, a few proposals, an action,
 * the answer. A ceiling against a Session that loops, not a spend. Decided without the owner. The Chat has none: the
 * person sees what it does and may stop it (worfy-polish ticket 558).
 */
export const ASSISTANT_MAX_TURNS = 40

/** What one Session of the Assistant is started for. */
export interface AssistantSessionSpec {
  /** The id of the Session: a new one on each automatic wake, the conversation's for the Chat. */
  sessionId: string
  /** The wake it answers (AssistantWake.id). */
  wakeId: string
  /** The Session of the Chat, whose transcript is kept: `new` starts it, `resume` goes on with it. Absent: a wake's own. */
  chat?: 'new' | 'resume'
  /** The Chat may do everything (assistant-chat-options.ts). Absent: only worfy's own data, as a wake; read with `chat` alone. */
  freedom?: ChatFreedom
}

/** The part of a query of the SDK a Session of the Assistant uses: its messages, and how it ends. */
export interface AssistantQuery extends AsyncIterable<unknown> {
  close(): void
  /** Has Claude Code end its turn and the command that runs in it; its messages end after it. The Chat's alone. */
  interrupt?(): Promise<unknown>
  /** After close(): settles once the process has exited, or was given up on (exitedOrKilled). Never rejects. The Chat's alone. */
  exited?(): Promise<void>
}

/** Starts the Claude Code of one Session with `prompt` as its one message: claudeAssistantQuery, or a fake in tests. */
export type AssistantQueryStarter = (spec: AssistantSessionSpec, prompt: string) => Promise<AssistantQuery>

export interface AssistantSessionOptionsInput {
  cwd: string
  /** The agent environment (agentEnv); its API keys are taken out. */
  env: Env
  runtime: RuntimeInfo
  sessionId: string
  /** AssistantSessionSpec.chat. */
  chat?: AssistantSessionSpec['chat']
  /** The server `worfy-app` of this Session (worfyAppForSession). */
  server: ClaudeMcpServer
  /** worfy-app's instructions, appended to the system prompt. */
  instructions: string
  /** The folder of this build's Harness plugin (sessionHarnessPlugin); null with the old Harness: none. */
  harnessPlugin: string | null
  stderr?: ((data: string) => void) | undefined
}

const ALLOWED_TOOLS: readonly string[] = APP_TOOL_NAMES.map(appToolUseName)

/**
 * Has Claude Code write why it could not start as a `result` with `startup_failure_reason` (SDKStartupFailureReason:
 * `resume_target_not_found` among them), not on stderr alone.
 */
export const STARTUP_FAILURE_RESULTS = 'CLAUDE_CODE_STARTUP_FAILURE_RESULTS'

/**
 * What the Session of the Chat has beside the options of a wake's: which conversation, that it is kept, and that its
 * thinking comes with a text (worfy-polish ticket 579; options.ts, `thinkingSummaries`): its steps are in the chat.
 */
export function conversationOptions(input: AssistantSessionOptionsInput): Pick<Options, 'sessionId' | 'resume' | 'persistSession' | 'settings'> {
  if (input.chat === undefined) return { sessionId: input.sessionId, persistSession: false }
  return { ...(input.chat === 'resume' ? { resume: input.sessionId } : { sessionId: input.sessionId }), persistSession: true, settings: { idleCompaction: false, showThinkingSummaries: true } }
}

/** The options of one Session of the Assistant; see the header. */
export function assistantSessionOptions(input: AssistantSessionOptionsInput): Options {
  const executable = claudeExecutablePath(input.runtime)
  return {
    cwd: input.cwd,
    env: { ...withoutApiKeys(input.env), ...PLAIN_PROMPT_ENV, [SESSION_KIND_VARIABLE]: ASSISTANT_SESSION_KIND, ...(input.chat === undefined ? {} : { [STARTUP_FAILURE_RESULTS]: '1' }) },
    model: ASSISTANT_SESSION_MODEL,
    ...conversationOptions(input),
    settingSources: [],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: input.instructions, ...(input.chat === undefined ? {} : { snapshot: false }) },
    tools: [],
    mcpServers: { [WORFY_APP_SERVER_NAME]: sdkServerConfig(input.server) },
    managedSettings: { allowManagedMcpServersOnly: true, allowedMcpServers: [] },
    allowedTools: [...ALLOWED_TOOLS],
    disallowedTools: [...ONE_SHOT_DISALLOWED_TOOLS],
    permissionMode: 'dontAsk',
    ...(input.chat === undefined ? { maxTurns: ASSISTANT_MAX_TURNS } : {}),
    ...(input.harnessPlugin === null ? {} : { plugins: [{ type: 'local' as const, path: input.harnessPlugin, skipMcpDiscovery: true }] }),
    ...(executable === undefined ? {} : { pathToClaudeCodeExecutable: executable }),
    ...(input.stderr === undefined ? {} : { stderr: input.stderr }),
  }
}

/**
 * A Claude Code of the Chat: the next one goes on with its transcript, so its process is watched to its real exit
 * (worfy-polish ticket 558). The SDK's close() alone tells nothing of it, and on Windows, which has no SIGTERM for a
 * process without a window, it takes the SDK 7 s to end one that runs on.
 */
function watchedChat(start: (watched: Pick<Options, 'spawnClaudeCodeProcess'>) => Query): AssistantQuery {
  const processes: ClaudeCodeProcess[] = []
  const query = start({ spawnClaudeCodeProcess: watchedSpawn((child) => void processes.push(child)) })
  return {
    [Symbol.asyncIterator]: () => query[Symbol.asyncIterator](),
    close: () => query.close(),
    interrupt: () => query.interrupt(),
    exited: async () => void (await Promise.all(processes.map((child) => exitedOrKilled(child, 'the chat with the Assistant')))),
  }
}

/**
 * Claude Code of one Session of the Assistant, through the Agent SDK, with its server `worfy-app`. Loaded at the call:
 * the SDK, the app and the server load much of main.
 */
export const claudeAssistantQuery: AssistantQueryStarter = async (spec, prompt) => {
  const [{ query }, { app }, { agentEnv }, { observedByLimits }, { existsSync, mkdirSync, realpathSync }, { dataRoot, harnessHome }, { currentHarness }, { sessionHarnessPlugin }, { worfyAppForSession }] = await Promise.all([
    import('@anthropic-ai/claude-agent-sdk'),
    import('electron'),
    import('../../agent/env'),
    import('../../agent/limits'),
    import('node:fs'),
    import('../../storage/paths'),
    import('../../harness/locate'),
    import('./options'),
    import('../../mcp/app-server'),
  ])
  const cwd = assistantSessionDir(dataRoot())
  mkdirSync(cwd, { recursive: true })
  const { chat, freedom } = spec
  const full = chat !== undefined && freedom !== undefined ? { chat, freedom } : null
  const { server, instructions } = await worfyAppForSession({ sessionId: spec.sessionId, ...(chat === undefined ? {} : { chat: true }), ...(full === null ? {} : { full: true }) })
  const input: AssistantSessionOptionsInput = {
    cwd,
    env: (await agentEnv()).env,
    runtime: { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch },
    sessionId: spec.sessionId,
    ...(chat === undefined ? {} : { chat }),
    server,
    instructions,
    harnessPlugin: sessionHarnessPlugin(currentHarness().kind),
  }
  if (full === null) {
    const options = assistantSessionOptions(input)
    return chat === undefined ? observedByLimits(query({ prompt, options })) : watchedChat((watched) => observedByLimits(query({ prompt, options: { ...options, ...watched } })))
  }
  const [{ assistantChatOptions }, { functionsForChat }] = await Promise.all([import('./assistant-chat-options'), import('../../assistant/calls/app')])
  // Claude Code compares a deny rule with the path it was given and with the real one.
  const known = (folder: string): string[] => [...new Set([folder, existsSync(folder) ? realpathSync.native(folder) : folder])]
  const functions = await functionsForChat(spec.wakeId)
  const options = assistantChatOptions({ ...input, ...full, functions, dataFolders: known(dataRoot()), harnessHomes: known(harnessHome()) })
  return watchedChat((watched) => observedByLimits(query({ prompt, options: { ...options, ...watched } })))
}
