import { createContext, type ReactNode } from 'react'

// Run at a code block (CodeBlock.tsx, worfy-polish ticket 208): what a chat whose blocks may be run puts around its
// Markdown. The renderer of Markdown knows neither shells nor Sessions: the Session's chat gives the button and the
// terminal (session/SnippetTerminal.tsx). Without both contexts no block has Run: documents, comments of pull requests,
// a message that still streams.

/** A block that may be run: which one it is in its Session, and the text its Run gives to the shell. */
export interface Snippet {
  id: string
  command: string
}

export interface SnippetRun {
  /** The Run button, beside Copy. */
  button: (snippet: Snippet) => ReactNode
  /** The block's terminal, under it; draws nothing before the first Run. */
  terminal: (snippet: Snippet) => ReactNode
}

export const SnippetRunContext = createContext<SnippetRun | null>(null)

/** The message the Markdown is of: a name that stays the same when the chat is opened again. */
export const SnippetMessageContext = createContext<string | null>(null)
