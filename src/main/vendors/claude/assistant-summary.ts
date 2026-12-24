// The request for the text of the Assistant's Summary on Claude Code (worfy-polish ticket 370): the narrator's path
// (narrator.ts) with words of its own — one cold query() to Haiku under the user's own login, no tools, no MCP servers,
// no settings of the user or a Project, one turn, no Session and no transcript. src/main/assistant/summary/ decides when
// to ask and what to send.
//
// What it cost is the Assistant's: `spent` gets it for the usage ledger (noteCall), and it never goes to the turns that
// are not the Assistant's (noteOneTurnResult), or it would count twice. `spent` is called once for each request that
// started: with zeros when no result came to read the usage from.
//
// Under WORFY_AGENT=fake the requests go to the fake agent, which plays test/fixtures/agent-scripts/
// <WORFY_SUMMARY_SCRIPT or "assistant-summary">.jsonl.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CallUsage } from '../../../shared/assistant/budget'
import { sdkMessageToEvents } from '../../../shared/vendors/claude/events'
import { FakeReleases, fakeQueryFactory } from '../../agent/fake-query'
import type { QueryFactory } from '../../agent/session'
import { claudeHaikuQuery, haikuRequest, narratorDir, NARRATOR_MODEL, type HaikuWords } from './narrator'

/** The most the answer may take, in tokens, thinking included: the text is a few short paragraphs. */
export const SUMMARY_MAX_OUTPUT_TOKENS = 8192

export interface SummaryRequest {
  /** What the model is told of its job: worfy's own words, never a text of a Session or of other people. */
  instructions: string
  /** What goes on in worfy, as data. */
  digest: string
}

/** What a request cost, for the Assistant's usage ledger. */
export interface SummarySpend {
  model: string
  usage: CallUsage
  costUsd: number
}

/** One request for the text. Rejects when none comes; `signal` stops it. */
export type SummaryAsk = (request: SummaryRequest, signal: AbortSignal, spent: (spend: SummarySpend) => void) => Promise<string>

const NO_USAGE: CallUsage = Object.freeze({ inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 })

/** The requests over `start`, which makes the query of one request from its words. */
export const summaryAskOver =
  (start: (words: HaikuWords) => QueryFactory, cwd: string): SummaryAsk =>
  async ({ instructions, digest }, signal, spent) => {
    let started = false
    let told = false
    const tell = (usage: CallUsage, costUsd: number): void => {
      told = true
      spent({ model: NARRATOR_MODEL, usage, costUsd })
    }
    const query = start({ systemPrompt: instructions, maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS })
    const noted: QueryFactory = async (request) => {
      const made = await query(request)
      started = true
      return made
    }
    try {
      return await haikuRequest(noted, cwd, digest, signal, (result) => {
        const event = sdkMessageToEvents(result).find((each) => each.type === 'result')
        if (event?.type === 'result') tell(event.usage, event.costUsd)
      })
    } finally {
      if (started && !told) tell(NO_USAGE, 0)
    }
  }

/** The app's requests: Haiku through the SDK, or the fake agent under WORFY_AGENT=fake. */
export function summaryAskFromEnv(dataDir: string, appPath: string, env: NodeJS.ProcessEnv = process.env): SummaryAsk {
  const cwd = narratorDir(dataDir)
  if (env.WORFY_AGENT !== 'fake') return summaryAskOver(claudeHaikuQuery, cwd)
  const log = env.WORFY_AGENT_LOG
  const fake = fakeQueryFactory({
    scriptsDir: env.WORFY_AGENT_SCRIPTS ?? join(appPath, 'test', 'fixtures', 'agent-scripts'),
    script: env.WORFY_SUMMARY_SCRIPT ?? 'assistant-summary',
    record: log ? (call) => appendFileSync(log, `${JSON.stringify({ assistantSummary: true, ...call })}\n`) : undefined,
    releases: new FakeReleases(),
  })
  return summaryAskOver(() => fake, cwd)
}
