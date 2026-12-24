// `@path` in a prompt worfy writes (worfy-polish ticket 371). Claude Code reads the file or folder such a mention names
// and attaches it to the message by itself: with no tool offered, past a deny of Read and past canUseTool. In a message
// the person types that is a feature; in one worfy puts together — a title of a pull request, a note of the memory, the
// screen of a terminal — anyone could name a file of this Mac there, and it would go to the model past Masking.
//
// So each Claude Code whose prompt worfy writes starts with this variable: the Session of the Assistant (its Chat, its
// wakes) and the single requests (one-shot.ts, narrator.ts with the Assistant's Summary, terminal-ai.ts,
// connector-check.ts). None of them counts on an attachment: the paths a request is about are in its text, and it reads
// them with its tools, where read-guard.ts sees them. A Session with the person at its field keeps attachments.
// A single request that reads the person's settings (one-shot.ts) follows an `env` there over this one: a person who set
// the variable to 0 in ~/.claude/settings.json has attachments in it.
//
// CLAUDE_CODE_DISABLE_ATTACHMENTS (https://code.claude.com/docs/en/env-vars) turns off every attachment of Claude Code,
// `@server:resource` and its lists of skills and of tools that changed among them; what a hook adds, a slash command and
// a structured answer still come (test/contract/assistant-session-claude.test.ts runs the real one).

/** The variables of a Claude Code that takes `@path` of its prompt as plain text. */
export const PLAIN_PROMPT_ENV: Readonly<Record<string, string>> = Object.freeze({ CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' })
