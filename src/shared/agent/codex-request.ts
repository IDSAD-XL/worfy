// What Codex asks permission for with `commandExecution` when it is not to run the command named (worfy-polish ticket
// 295): input to a command that runs already, or network access without a command; and a call of an MCP tool that nothing
// names (`mcpToolCall`, ticket 414). The input is the one approvalAsk and mcpToolAsk of
// src/main/vendors/codex/approvals.ts put. Its card, its Ask, its notification and the Orchestrator's status block all
// say it with these words, the hidden characters spelled out, so a request reads the same wherever it is answered.
import { visible, visibleLines } from '../visible'

type Mask = (text: string) => string

/** The network access a request asks for, as Codex names it. */
export interface NetworkAccess {
  host: string
  protocol: string
}

export const STDIN_WORDS = 'Input to a running command'

/** Network access in words. The host is masked apart from them, and spelled out after: a placeholder has nothing hidden. */
export const networkWords = ({ host, protocol }: NetworkAccess, mask: Mask = (text) => text): string => `Network access to ${visible(mask(host))} (${visible(protocol)})`

const fieldsOf = (input: unknown): Record<string, unknown> => (typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {})

/** Whether the request is about input to a command that runs already: a boolean, so a Linked machine gets the value as it is (Masking changes texts). */
export const isStdin = (toolName: string, input: unknown): boolean => toolName === 'commandExecution' && fieldsOf(input)['stdin'] === true

/** The network access a request names, with a command or without one; null for none, or one of another form. */
export function networkOf(toolName: string, input: unknown): NetworkAccess | null {
  const { host, protocol } = fieldsOf(fieldsOf(input)['network'])
  return toolName === 'commandExecution' && typeof host === 'string' ? { host, protocol: String(protocol) } : null
}

const MCP_CALL = 'Codex wants to call '

/** The title of a request to call a tool of an MCP server, with the names as Codex gave them: Masking reads them before a Linked machine does. */
export const mcpCallTitle = (server: string, tool: string | undefined): string => `${MCP_CALL}${tool === undefined ? 'a tool' : `the tool ${tool}`} of the MCP server ${server}`

/** Whether `title` is one of mcpCallTitle: whoever shows it, or Codex's own question beside it, spells out all its hidden characters, a line break too, once it is masked. */
export const isMcpCallTitle = (title: string | null): title is string => title?.startsWith(MCP_CALL) === true

export interface CodexRequestWords {
  /** What is asked for, without a word of the agent's: for a note that must not quote it. The name of an MCP server goes through `mask`. */
  name: (mask: Mask) => string
  /** The same with the input or the host, which goes through `mask`. */
  words: (mask: Mask) => string
}

/** The words of a request that is not to run its command, or of a call of an MCP tool worfy cannot name: its server, not the arguments; null for any other, which its reader names by its tool and command. */
export function codexRequestWords(toolName: string, input: unknown): CodexRequestWords | null {
  const { command, server } = fieldsOf(input)
  if (toolName === 'mcpToolCall' && typeof server === 'string') {
    const said = (mask: Mask): string => `A tool of the MCP server ${visible(mask(server))}`
    return { name: said, words: said }
  }
  if (isStdin(toolName, input)) return { name: () => STDIN_WORDS, words: (mask) => (typeof command === 'string' ? `${STDIN_WORDS}: ${visibleLines(mask(command))}` : STDIN_WORDS) }
  const network = networkOf(toolName, input)
  if (typeof command === 'string' || network === null) return null
  return { name: () => 'Network access', words: (mask) => networkWords(network, mask) }
}
