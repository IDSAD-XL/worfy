// The Chat of the Assistant as a full Session of Claude Code (worfy-polish ticket 556; ADR-0114, the Amendment of
// 2026-12-28): what the person asks for in the chat, it can look up and do. The automatic wakes, and the Chat under «Only
// worfy's own data», keep the options of assistant-session.ts, which this file does not touch.
//
// - Tools: every built-in one, the user's settings, skills and MCP servers (`settingSources: ['user']`), the connectors of
//   claude.ai, the whole Harness plugin with its MCP server, worfy-app, and worfy-functions: every function the buttons of
//   worfy have, a change by a card with Accept (src/main/mcp/calls-server.ts; ticket 557). No Project's settings load: the folder is
//   the Assistant's own. The folders of this Machine's Projects are open beside it (`additionalDirectories`).
// - Rights: `bypassPermissions`, as an ordinary Session has them there. What Claude Code asks about even so (an `rm` whose
//   target it cannot tell before the command runs) goes to the person through canUseTool (chatCanUseTool): Allow or Deny,
//   never remembered. Without an answer the call does not start.
// - What is left out, as the chat has no place for it: questions with options and plans (CHAT_DISALLOWED_TOOLS) — the
//   model asks in its text — and work behind the answer (CHAT_ENV): a Claude Code of the Chat ends with its answer, so a
//   command in the background or a timer of its own would be lost without a word.
// - The files where worfy and its Harness keep their keys and tokens are denied by path (secretFileRules), for Read and Edit of Claude
//   Code; a shell command that reads them is not caught, as in any Session.
// - `@path` in the prompt stays text here too (attachments.ts): the prompt carries what other people wrote. The switch is a
//   narrower one, since the wide one takes the lists of skills and tools away as well
//   (test/contract/assistant-session-claude.test.ts runs the real Claude Code).
// - No `maxTurns` (worfy-polish ticket 558): an answer takes as many turns as its work, and is closed when it falls
//   silent (src/main/assistant/session/silence.ts) or by the person's Stop.
// - Its rules: WORFY_SESSION_KIND=assistant-chat, harness/hooks/rules/assistant-chat.md.
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { WORFY_APP_SERVER_NAME, WORFY_FUNCTIONS_SERVER_NAME } from '../../../shared/assistant/app-tools'
import { withoutApiKeys } from '../../agent/env'
import type { CanUseToolHandler } from '../../agent/session/types'
import { guardVariables, type PermissionAsker } from '../session'
import { ASSISTANT_SESSION_MODEL, conversationOptions, STARTUP_FAILURE_RESULTS, type AssistantSessionOptionsInput } from './assistant-session'
import { sdkServerConfig, type ClaudeMcpServer } from './mcp'
import { claudeExecutablePath, pluginMcpServers, SESSION_KIND_VARIABLE, toolUseHooks } from './options'
import { claudeCanUseTool } from './session'

/** The kind of Session the Chat is for the Harness when it may do everything (KINDS of harness/hooks/inject-rules.mjs). */
export const ASSISTANT_CHAT_SESSION_KIND = 'assistant-chat'

/**
 * The commands of gh that print its token: it would stand in the conversation. A flag may come after another one, so
 * `*` stands for what is between; Claude Code compares each command of a line on its own.
 */
export const GH_TOKEN_RULES: readonly string[] = Object.freeze(['Bash(gh auth token:*)', 'Bash(gh auth status *--show-token*)', 'Bash(gh auth status -t*)', 'Bash(gh auth status * -t*)'])

/** How long a question of Claude Code waits for the person. Decided without the owner. */
export const CHAT_QUESTION_WAIT_MS = 5 * 60_000

/** What the model reads when nobody answered in time. */
export const CHAT_QUESTION_UNANSWERED =
  'Nobody answered this question in the chat of worfy, so the call was not started. Do not try it another way. End your answer now: name the command that waits and ask the user to write to you when they want it done; when they do, call it again and worfy asks once more.'

/** The tools of a screen the chat does not have (questions with options, plans to approve), and those that work on after the answer. */
export const CHAT_DISALLOWED_TOOLS: readonly string[] = Object.freeze(['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'ScheduleWakeup', 'Monitor', 'Workflow'])

/**
 * The variables of a Claude Code that ends with its answer and takes `@path` of its prompt as text. Its shell returns to
 * the Assistant's folder after each command: the hooks of the Harness go by the folder it stands in, and a chat left in a
 * Project's folder would be held by the gate of another Session's work there (harness/hooks/stop.mjs).
 */
export const CHAT_ENV: Readonly<Record<string, string>> = Object.freeze({
  CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  CLAUDE_CODE_DISABLE_CRON: '1',
  CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
})

/** What a Session of the Chat may do beside reading worfy's own data. */
export interface ChatFreedom {
  /** Who answers what Claude Code asks about. */
  asker: PermissionAsker
  /** The folders of this Machine's Projects. */
  directories: readonly string[]
  /** Why a call may not run, asked before each one; null: it may. Absent: nothing is refused here. */
  refuse?: ((tool: string, input: unknown) => string | null) | undefined
}

export interface AssistantChatOptionsInput extends AssistantSessionOptionsInput {
  chat: NonNullable<AssistantSessionOptionsInput['chat']>
  freedom: ChatFreedom
  /** The server `worfy-functions` of this turn (src/main/assistant/calls/app.ts). */
  functions: ClaudeMcpServer
  /** worfy's data folder, by every path it is known by (its real one too). */
  dataFolders: readonly string[]
  /** The Harness home, by every path it is known by: its `secrets` folder holds keys the evals and the scheduled runs use. */
  harnessHomes: readonly string[]
}

/** Where worfy keeps keys, tokens and what Masking took out, under its data folder; `*`: the copies set aside too. */
const SECRET_FILES: readonly string[] = [
  // The key of this Machine and the tokens of its Linked machines (src/main/link/secrets.ts).
  'link/secrets.json*',
  // The tokens of the Integrations (src/main/integrations/store.ts).
  'integrations/secrets.json*',
  // The real values behind the placeholders of Masking (src/main/masking/store.ts), and of the Epics from Jira.
  'masking/store.json*',
  'jira/epics/*/placeholders.json*',
]

/** `path` as a rule of Claude Code names an absolute one: `//Users/…`, on Windows `//c/Users/…`. */
function rulePath(path: string, platform: NodeJS.Platform): string {
  const posix = platform === 'win32' ? path.replace(/\\/gu, '/').replace(/^([A-Za-z]):/u, (_all, drive: string) => `/${drive.toLowerCase()}`) : path
  // A character the pattern or the rule gives a meaning of its own stands for itself as any one character.
  return `/${posix.replace(/[\\*?![\]{}()]/gu, '?')}`
}

const denied = (path: string): string[] => ['Read', 'Edit'].map((tool) => `${tool}(${path})`)

/**
 * The deny rules over the secrets of worfy and its Harness: each file, the temporary one it is written through
 * (`.<name>…`), and the `secrets` folder of the Harness home whole.
 */
export function secretFileRules(dataFolders: readonly string[], harnessHomes: readonly string[], platform: NodeJS.Platform): string[] {
  const files = dataFolders.flatMap((folder) =>
    SECRET_FILES.flatMap((file) => {
      const at = file.lastIndexOf('/') + 1
      return [file, `${file.slice(0, at)}.${file.slice(at)}`].flatMap((name) => denied(`${rulePath(folder, platform)}/${name}`))
    }),
  )
  return [...files, ...harnessHomes.flatMap((home) => denied(`${rulePath(home, platform)}/secrets/**`))]
}

/**
 * canUseTool of the Chat: what Claude Code asks about in spite of `bypassPermissions`. The person sees Allow and Deny,
 * for this one call. With no answer in `waitMs` the call is refused and the model is told what to do, so that it ends
 * its answer instead of holding the messages behind it.
 */
export function chatCanUseTool(asker: PermissionAsker, waitMs: number = CHAT_QUESTION_WAIT_MS): CanUseToolHandler {
  const once: PermissionAsker = { ...asker, ask: (request) => asker.ask({ ...request, remember: null, options: request.options.filter((option) => option.kind !== 'allow_always') }) }
  const ask = claudeCanUseTool(once)
  return async (tool, input, options) => {
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(), waitMs)
    try {
      const answer = await ask(tool, input, { ...options, signal: AbortSignal.any([options.signal, late.signal]) })
      return answer.behavior === 'deny' && late.signal.aborted ? { behavior: 'deny', message: CHAT_QUESTION_UNANSWERED } : answer
    } finally {
      clearTimeout(timer)
    }
  }
}

/** The options of one Claude Code of the Chat that may do everything; see the header. */
export function assistantChatOptions(input: AssistantChatOptionsInput): Options {
  const executable = claudeExecutablePath(input.runtime)
  const conversation = conversationOptions(input)
  const plugin = input.harnessPlugin
  const { refuse } = input.freedom
  return {
    cwd: input.cwd,
    env: { ...withoutApiKeys(input.env), ...guardVariables(false), ...CHAT_ENV, [SESSION_KIND_VARIABLE]: ASSISTANT_CHAT_SESSION_KIND, [STARTUP_FAILURE_RESULTS]: '1' },
    model: ASSISTANT_SESSION_MODEL,
    ...conversation,
    settings: {
      ...(typeof conversation.settings === 'object' ? conversation.settings : {}),
      permissions: { deny: [...secretFileRules(input.dataFolders, input.harnessHomes, input.runtime.platform), ...GH_TOKEN_RULES] },
    },
    settingSources: ['user'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: input.instructions, snapshot: false },
    mcpServers: { ...(plugin === null ? {} : pluginMcpServers(plugin, (message) => console.warn(message))), [WORFY_APP_SERVER_NAME]: sdkServerConfig(input.server), [WORFY_FUNCTIONS_SERVER_NAME]: sdkServerConfig(input.functions) },
    additionalDirectories: [...input.freedom.directories],
    disallowedTools: [...CHAT_DISALLOWED_TOOLS],
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    canUseTool: chatCanUseTool(input.freedom.asker),
    // Claude Code asks canUseTool about nothing under `bypassPermissions`; a refusal of the hook holds there too.
    ...(refuse === undefined
      ? {}
      : {
          hooks: toolUseHooks(undefined, (tool, given) => {
            const reason = refuse(tool, given)
            return reason === null ? { allow: true } : { allow: false, reason }
          }),
        }),
    // The hooks are steps of the answer the person sees, as in an ordinary Session.
    includeHookEvents: true,
    ...(plugin === null ? {} : { plugins: [{ type: 'local' as const, path: plugin, skipMcpDiscovery: true }] }),
    ...(executable === undefined ? {} : { pathToClaudeCodeExecutable: executable }),
    ...(input.stderr === undefined ? {} : { stderr: input.stderr }),
  }
}
