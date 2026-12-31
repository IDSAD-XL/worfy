// What hermes/check.mjs runs twice, in Hermes and in Node: the shared code of worfy over the same input. Every answer has to be
// the same. Metro bundles this file as it bundles the app. It has no React Native in it: the engine alone runs it.
import { agentTurns } from '../../src/shared/agent-turn/model'
import { asksGet } from '../../src/shared/ipc/asks'
import { claudeHomeTranscript } from '../../src/shared/ipc/claude-home'
import { linkPing, parseLinkAddress } from '../../src/shared/ipc/link'
import { projectsList } from '../../src/shared/ipc/projects'
import { CATEGORIES } from '../../src/shared/masking/categories'
import { findAllValues } from '../../src/shared/masking/pairs'
import { answerText } from '../../src/shared/polls/answer'
import { parseRound } from '../../src/shared/polls/round'
import { redactSecrets } from '../../src/shared/terminal-ai/redact'
import { runnableText } from '../../src/shared/terminal/snippet'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'

/** What check.mjs hands over, as JSON in the global INPUT. */
export interface Input {
  /** For Masking, the redaction of Terminal AI and Run. */
  texts: string[]
  /** Words a person has masked in their Project. */
  words: string[]
  /** Messages of an agent with a round of questions. */
  polls: string[]
  /** Transcripts of Claude Code, each its lines. */
  chats: string[][]
  addresses: string[]
}

export type Answers = Record<string, unknown[]>

/** An error is an answer too: Hermes may throw where Node does not. */
function answered(act: () => unknown): unknown {
  try {
    return act()
  } catch (error) {
    return `threw ${String(error)}`
  }
}

function chat(lines: string[]): unknown {
  const events = mainThreadEvents(parseTranscriptLines(lines))
  // As the app gets it: through the contract.
  const { events: read } = claudeHomeTranscript.output.parse({ found: true, events, cursor: { offset: 0, fileId: null }, reset: false, more: false })
  const turns = agentTurns(read)
  return { events: read.length, turns: turns.length, turnsText: JSON.stringify(turns) }
}

function poll(text: string): unknown {
  const round = parseRound(text)
  if (round.kind !== 'round') return round
  return { round, answer: answerText(round.questions.map(({ n, title }) => ({ n, title, given: { kind: 'yes' } }))) }
}

function answers({ texts, words, polls, chats, addresses }: Input): Answers {
  const categories = new Set(CATEGORIES)
  return {
    masking: texts.map((text) => answered(() => findAllValues(text, categories, words))),
    redaction: texts.map((text) => answered(() => redactSecrets(text))),
    run: texts.map((text) => answered(() => runnableText(text))),
    polls: polls.map((text) => answered(() => poll(text))),
    chats: chats.map((lines) => answered(() => chat(lines))),
    addresses: addresses.map((text) => answered(() => parseLinkAddress(text))),
    contract: [linkPing, asksGet, projectsList, claudeHomeTranscript].map(({ name, access, output }) => answered(() => [name, access, output.safeParse({ wrong: true }).success])),
  }
}

declare const INPUT: string
declare const print: (text: string) => void
print(JSON.stringify(answers(JSON.parse(INPUT) as Input)))
