// The notices of worfy's own that quote a text of another side: the name of an MCP server, the command of a call
// (worfy-polish ticket 511). The event carries that text as it came: Masking reads it before a Linked machine does, and
// does not know a word of Own words beside a hidden character once that is spelled out as \uXXXX. Whoever shows such a
// notice spells the hidden characters out, after Masking (shownNotice); one that asks a permission: codex-request.ts.
// The event says with a field that it quotes: Masking changes any word of the text, those of worfy's own included.
import { visible } from '../visible'
import type { AgentEvent } from './events'

type Notice = Extract<AgentEvent, { type: 'notice' }>

/** The event of a notice that quotes: `text` is one of the two below. */
export const quotingNotice = (text: string): Notice => ({ type: 'notice', kind: 'notification', text, quotes: true })

/** An MCP server of a Codex Session asked the person for input. */
export const mcpInputNotice = (server: string): string => `The MCP server ${server} asked for input, which worfy does not show here: the request was declined.`

/** The call a person allowed was not started. */
export const notStartedNotice = (call: string): string =>
  `worfy did not start "${call}", though you allowed it: it could not save its record of this Session to the disk. Another program may hold the file, or the disk is full. Nothing was run, and the turn goes on: the agent can ask for it again.`

/** The text of a notice as a window shows it: one that quotes on one line with nothing hidden, any other as it is. */
export const shownNotice = ({ text, quotes }: Pick<Notice, 'text' | 'quotes'>): string => (quotes === true ? visible(text) : text)
