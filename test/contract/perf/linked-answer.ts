// The Subagents of a Session of thousands of them, as the transcript index gives them to main before Masking (worfy-polish
// ticket 619): 3000 files, 25 000 signals and 60 MB of text, the size of the Session that held the main thread 15 to 17
// seconds at each read for a Linked machine. Made in memory: the read of the files is the index's work, in its worker.
// The texts are made up: reports of words with paths, commands and hashes between them, most a few kilobytes long and
// some a hundred, and in one of forty a value the detectors find.
import type { SubagentFile, SubagentSignal } from '../../../src/shared/transcript/subagents'
import { PlaceholderTable } from '../../../src/shared/masking/placeholders'
import { random } from './heavy-user'

export interface LinkedAnswerOptions {
  /** The same seed makes the same answer. */
  seed: number
  agents: number
  /** The signals of the Session and of its Subagents together, about. */
  signals: number
  /** The characters of all the texts together, about. */
  characters: number
}

/** The size of the ticket. */
export const LINKED_ANSWER: LinkedAnswerOptions = { seed: 619, agents: 3000, signals: 25_000, characters: 60_000_000 }

const WORDS = ['ticket', 'review', 'branch', 'merge', 'gate', 'lint', 'tests', 'canvas', 'session', 'agent', 'the', 'and', 'of', 'was', 'тикет', 'ревью', 'ветка', 'проверка', 'готово', 'красный', 'зелёный', 'код', 'выхода', 'исправлено']
const PIECES = ['`src/main/ipc/index.ts:120`', '`pnpm test` exit 0', 'commit 4f0c2d9be1', 'https://example.com/pull/12', '**Done.**', '- item 3: `readAll()`', 'PR #42', '`{ "ok": true }`']
const AT = Date.parse('2026-12-05T06:00:00.000Z')

/** The `n`th made-up value of the detectors' form. */
const secret = (n: number): string => `gh${'p'}_${`Zq4W${n.toString(36).padStart(5, '0')}`.repeat(4).slice(0, 36)}`

export interface LinkedAnswer {
  signals: SubagentSignal[]
  files: SubagentFile[]
}

export function linkedAnswer({ seed, agents, signals, characters }: LinkedAnswerOptions = LINKED_ANSWER): LinkedAnswer {
  const next = random(seed)
  const pick = (of: readonly string[]): string => of[Math.floor(next() * of.length)]!
  let secrets = 0
  const paragraph = (): string => {
    const words = Array.from({ length: 40 + Math.floor(next() * 40) }, () => (next() < 0.08 ? pick(PIECES) : pick(WORDS)))
    return `${words.join(' ')}.`
  }
  const paragraphs = Array.from({ length: 2000 }, paragraph)
  /** A text of about `length` characters; no two are the same. */
  const text = (length: number, n: number): string => {
    const parts = [`Report ${n}`]
    for (let size = 0; size < length; size += parts.at(-1)!.length + 2) parts.push(pick(paragraphs))
    if (next() < 1 / 40) parts.push(`Signed in with ${secret(secrets++)} there.`)
    return parts.join('\n\n')
  }
  // Each Subagent has a last answer and its report in the Session's signals; the rest of the signals are its own calls.
  const own = Math.max(0, Math.round(signals / agents) - 3)
  const average = characters / (agents * 2)
  const sizeOf = (): number => (next() < 0.01 ? average * 8 : average * (0.4 + next() * 1.05))
  const files: SubagentFile[] = []
  const ofSession: SubagentSignal[] = []
  for (let n = 0; n < agents; n++) {
    const agentId = `a${n.toString(16).padStart(8, '0')}`
    const toolUseId = `toolu_${agentId}`
    const at = AT + n * 5_000
    const description = `Review the ${pick(WORDS)} of ${n}`
    ofSession.push(
      { kind: 'call', toolUseId, parentToolUseId: null, at, subagentType: 'worfy:reviewer', description, name: null, model: null, background: true },
      { kind: 'result', toolUseId, at: at + 500, text: `Async agent launched successfully.\nagentId: ${agentId}`, isError: false, launched: true },
      { kind: 'finished', toolUseId, agentId, at: at + 4_000, status: 'completed', summary: `Agent "${description}" completed`, result: text(sizeOf(), n) },
    )
    files.push({
      agentId,
      meta: { agentType: 'worfy:reviewer', description, toolUseId, spawnDepth: 1, requestShape: 'background' },
      transcript: true,
      firstAt: at + 1_000,
      lastAt: at + 4_000,
      changedAt: at + 4_000,
      model: 'claude-opus-5-5',
      finalText: text(sizeOf(), n),
      ended: true,
      signals: Array.from({ length: own }, (_, k): SubagentSignal => ({ kind: 'result', toolUseId: `${toolUseId}-${k}`, at: at + 1_000 + k, text: `Step ${k}: ${pick(PIECES)}`, isError: false, launched: false })),
      workflow: null,
    })
  }
  return { signals: ofSession, files }
}

/** The table such a Session has: `values` made-up names, addresses, hosts, words and keys. */
export function linkedTable(values: number): PlaceholderTable {
  const table = new PlaceholderTable()
  for (let n = 0; n < values; n++) {
    if (n % 5 === 0) table.placeholderFor('EMAIL', `person${n}@example.com`)
    else if (n % 5 === 1) table.placeholderFor('HOST', `host-${n}.example.com`)
    else if (n % 5 === 2) table.placeholderFor('NAME', `Client Number${n}`)
    else if (n % 5 === 3) table.placeholderFor('WORD', `Codeword${n}`)
    else table.placeholderFor('API_KEY', `gh${'p'}_${`Known${n}x`.repeat(6).slice(0, 36)}`)
  }
  return table
}
