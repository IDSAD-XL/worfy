// What a call of a model costs (worfy-insights ticket 09), in microdollars: 1 000 000 are one dollar. The owner pays, so the most a
// call can cost is taken out of the month before it, in one statement of the database (`reserve` in ./store.ts).
import { MAX_TOKENS, SONNET, type Model, type Request, type Usage } from './anthropic'

/**
 * Dollars for a million tokens, which is microdollars for one, as of 2026-12-28:
 * https://platform.claude.com/docs/en/about-claude/pricing. Haiku costs more for more than 100 000 tokens of input: no request
 * here is that long (FILES_CHARS_MAX in ./sources.ts).
 */
const PRICES: Readonly<Record<Model, { input: number; output: number }>> = {
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
}

/** A month by UTC. The same limit stands at Anthropic for the workspace of the key (README.md). */
export const MONTH_MAX = 50_000_000
export const CALLS_PER_DAY = 20

/** A token of source has two and a half characters or more; with two the reserve is above any real price. */
const BYTES_PER_TOKEN = 2

export const costOf = (model: Model, { input, output }: Usage): number => Math.ceil(input * PRICES[model].input + output * PRICES[model].output)

/** With less than this left of the month nothing is asked: the answer alone may cost it. */
export const CALL_MIN = costOf(SONNET, { input: 0, output: MAX_TOKENS })

/** The most a request can cost. */
export const reserveOf = (request: Request): number =>
  costOf(request.model, { input: new TextEncoder().encode(JSON.stringify(request)).length / BYTES_PER_TOKEN, output: request.max_tokens })
