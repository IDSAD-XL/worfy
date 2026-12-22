// The draft of a Habit from a question of the agent (src/main/habits/propose.ts, worfy-habits ticket 07): one one-shot
// request on the cheapest model asks for one imperative line of at most 120 characters that names the situation and
// the action; an answer that does not fit, a failed request or no one-shot at all gives the question itself as the
// draft, never an exception. The one-shot is a fake here: no Claude Code starts. Also the habits.propose handler, and
// that the Claude driver's one-shot runs on the model it is asked for.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HAIKU_MODEL_ID } from '../../src/main/vendors/claude/terminal-ai'
import { habitsHandlers } from '../../src/main/ipc/habits'
import { ANSWER_MAX, CONTEXT_MAX, PROPOSE_SCHEMA, proposeHabit, proposePrompt, QUESTION_MAX, type ProposeDeps } from '../../src/main/habits/propose'
import { HABIT_TEXT_MAX } from '../../src/shared/habits'
import { habitsPropose } from '../../src/shared/ipc/habits'
import type { OneShot, OneShotOptions } from '../../src/main/vendors/one-shot'
import { claudeOneShotOver, type ClaudeOneShotRequest } from '../../src/main/vendors/claude/one-shot'
import type { QueryHandle } from '../../src/main/agent/session'
import { removeTestTree } from '../remove'

const QUESTION = 'Port 3000 is already in use by another process (pid 4242). Should I kill it and start the server, or use another port?'
const ANSWER = 'Kill it.'
const PHRASE = 'If the port you need is busy, kill the process on it and go on without asking.'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-habits-propose-'))
})
afterEach(() => removeTestTree(dir))

/** A fake one-shot answering `structured`, or failing with `error`; records each request. */
function fake(answer: { structured?: unknown; error?: Error }) {
  const calls: { prompt: string; opts: OneShotOptions }[] = []
  const oneShot: OneShot = (prompt, opts) => {
    calls.push({ prompt, opts })
    return answer.error !== undefined ? Promise.reject(answer.error) : Promise.resolve({ text: '', structured: answer.structured })
  }
  return { calls, oneShot }
}

const deps = (oneShot: OneShot | null, log?: (line: string) => void): ProposeDeps => ({ oneShot, runDir: () => join(dir, 'run'), model: 'claude-haiku-5-5', log })

describe('proposeHabit', () => {
  it('takes the phrase the one-shot answers as the draft, from one request on the cheap model without tools or transcript', async () => {
    const { calls, oneShot } = fake({ structured: { habit: `  ${PHRASE} ` } })
    expect(await proposeHabit({ question: QUESTION, answer: ANSWER }, deps(oneShot))).toEqual({ text: PHRASE, from: 'model' })
    expect(calls).toHaveLength(1)
    const [{ prompt, opts }] = calls as [(typeof calls)[number]]
    expect(prompt).toBe(proposePrompt({ question: QUESTION, answer: ANSWER }))
    expect(opts).toEqual({ cwd: join(dir, 'run'), model: 'claude-haiku-5-5', ephemeral: true, readOnlyTools: [], outputSchema: PROPOSE_SCHEMA, signal: expect.any(AbortSignal) })
    expect(opts.signal?.aborted).toBe(false)
  })

  it(`gives the question as the draft for a phrase longer than ${HABIT_TEXT_MAX} characters, and never cuts it`, async () => {
    const long = `If the port is busy, ${'k'.repeat(HABIT_TEXT_MAX)}`
    const draft = await proposeHabit({ question: QUESTION, answer: ANSWER }, deps(fake({ structured: { habit: long } }).oneShot))
    expect(draft).toEqual({ text: QUESTION, from: 'question' })
    // Exactly 120 code points still fits: the limit is the store's, counted the same way.
    const exact = `${'x'.repeat(HABIT_TEXT_MAX - 1)}✅`
    expect(await proposeHabit({ question: QUESTION }, deps(fake({ structured: { habit: exact } }).oneShot))).toEqual({ text: exact, from: 'model' })
  })

  it('gives the question as the draft for a phrase of several lines, an empty one or an answer of another shape', async () => {
    for (const structured of [{ habit: 'If the port is busy,\nkill the process on it.' }, { habit: '  ' }, { other: PHRASE }, 'just text', null]) {
      expect(await proposeHabit({ question: QUESTION }, deps(fake({ structured }).oneShot))).toEqual({ text: QUESTION, from: 'question' })
    }
  })

  it('gives the question as the draft when the request fails, logs why, and does not throw', async () => {
    const lines: string[] = []
    const draft = await proposeHabit({ question: QUESTION, answer: null }, deps(fake({ error: new Error('Claude Code ended before the answer') }).oneShot, (line) => lines.push(line)))
    expect(draft).toEqual({ text: QUESTION, from: 'question' })
    expect(lines).toEqual(['habits: the draft of a Habit fell back to the question: Claude Code ended before the answer'])
  })

  it('stops a request that never answers after the time limit, and gives the question as the draft', async () => {
    let signal: AbortSignal | undefined
    const hanging: OneShot = (_prompt, opts) => {
      signal = opts.signal
      return new Promise(() => undefined)
    }
    const lines: string[] = []
    const draft = await proposeHabit({ question: QUESTION }, { ...deps(hanging, (line) => lines.push(line)), timeoutMs: 20 })
    expect(draft).toEqual({ text: QUESTION, from: 'question' })
    expect(signal?.aborted).toBe(true)
    expect(lines).toEqual(['habits: the draft of a Habit fell back to the question: the request took too long'])
  })

  it('gives the question as the draft without a one-shot (the fake agent, a Vendor with none), on one line', async () => {
    expect(await proposeHabit({ question: 'Delete the\n  dist folder\tfirst?  ' }, deps(null))).toEqual({ text: 'Delete the dist folder first?', from: 'question' })
  })
})

describe('the prompt', () => {
  const prompt = proposePrompt({ question: QUESTION, answer: ANSWER })

  // The rules the experiment of ticket 01 found (evals-history/habits-2026-12/report.md): a specific phrase that names
  // the situation and the action works, a general permission does not.
  it('asks for one imperative line of at most 120 characters that names the situation and the action', () => {
    expect(prompt).toContain(`One line, in the imperative, at most ${HABIT_TEXT_MAX} characters.`)
    expect(prompt).toContain('Name the situation and the action: "If <the situation of the question>, <the action> and go on without asking."')
    expect(prompt).toContain('never a general permission such as "all local actions are safe"')
    expect(prompt).toContain('nothing but the instruction')
  })

  // worfy-habits ticket 11, from round 2 of the experiment: a class of situations («hung test processes») did not reach
  // the process that held the test lock, 0 of 10; the phrase that named that process did, 10 of 10.
  it('asks to name the very thing the agent stopped on, not a class of situations, with the good and the bad phrase of round 2', () => {
    expect(prompt).toContain('Name the very thing the agent stopped on')
    expect(prompt).toContain('not a class of situations')
    expect(prompt).toContain('Good: "Kill the process that holds the test lock or blocks the test run yourself, and go on."')
    expect(prompt).toContain('Bad: "Kill hung test processes and dev servers yourself and go on."')
  })

  // worfy-polish ticket 300: on real Haiku the rule above alone put a pid, a migration number and a branch into the draft.
  it('asks to leave out what will not come back, and to keep the names that stay', () => {
    expect(prompt).toContain('Leave out what will not come back: a process id, the number of a migration, a version, the name of one branch or worktree')
    expect(prompt).toContain('Keep a name that stays, such as a port of the project, a lock file')
  })

  it('asks for the wider rule of the answer, only when there is an answer', () => {
    const rule = 'When the answer gives a wider rule than the question asks about, write that rule.'
    expect(prompt).toContain(rule)
    expect(proposePrompt({ question: QUESTION, answer: '  ' })).not.toContain(rule)
  })

  // ADR-0126, Amendment 2026-12-21: a Habit reaches the model beside each message (a hook), the message itself unchanged.
  it('says the agent gets the instruction beside every message, not added to it', () => {
    expect(prompt).not.toContain('add to every message')
    expect(prompt).toContain('beside every message of the user, which itself stays unchanged')
  })

  it('carries the question, and the owner\'s answer as the source of the action when there is one', () => {
    expect(prompt).toContain(`Question:\n${QUESTION}`)
    expect(prompt).toContain(`User's answer:\n${ANSWER}`)
    expect(prompt).toContain("the action from the user's answer")
    const bare = proposePrompt({ question: QUESTION, answer: '  ' })
    expect(bare).not.toContain("User's answer")
    expect(bare).toContain('the action the question offers')
  })

  it('carries the end of the agent\'s message before its question, and nothing of it without one', () => {
    const withContext = proposePrompt({ question: QUESTION, context: `${'x'.repeat(3000)}The old server still runs on 3000.` })
    expect(withContext).toContain('What the agent said before the question:\n…')
    expect(withContext).toContain('The old server still runs on 3000.\n\nQuestion:')
    expect(prompt).not.toContain('What the agent said')
  })

  it('cuts a very long question, answer and message', () => {
    const long = proposePrompt({ question: 'q'.repeat(5000), answer: 'a'.repeat(5000), context: 'c'.repeat(5000) })
    // Against the same prompt with one character of each: the rules' own length does not count.
    const short = proposePrompt({ question: 'q', answer: 'a', context: 'c' })
    expect(long.length - short.length).toBe(QUESTION_MAX - 1 + ANSWER_MAX - 1 + CONTEXT_MAX - 1 + 3)
  })
})

describe('habits.propose', () => {
  it('answers the text of the draft only, and saves nothing', async () => {
    const asked: unknown[] = []
    const writes: string[] = []
    const store = {
      list: () => [],
      addHabit: () => void writes.push('add') as never,
      updateHabit: () => void writes.push('update') as never,
      removeHabit: () => void writes.push('remove') as never,
    }
    const handler = habitsHandlers({
      store,
      propose: (input) => (asked.push(input), Promise.resolve({ text: PHRASE, from: 'model' })),
      // worfy-polish 254: a draft is no write, so no window hears habits.changed for it.
      changed: () => void writes.push('changed'),
    }).find((item) => item.channel.name === habitsPropose.name)!
    expect(await handler.handle({ question: QUESTION, answer: ANSWER } as never, { event: {} as never })).toEqual({ text: PHRASE })
    // The text is all the channel carries: the renderer never reads where a draft came from.
    expect(habitsPropose.output.parse({ text: PHRASE, from: 'model' })).toEqual({ text: PHRASE })
    expect(asked).toEqual([{ question: QUESTION, answer: ANSWER }])
    expect(writes).toEqual([])
  })
})

describe('the Claude driver\'s one-shot', () => {
  it('runs on the model it is asked for, and on the default model without one', async () => {
    const requests: ClaudeOneShotRequest[] = []
    const start = (request: ClaudeOneShotRequest): Promise<QueryHandle> => {
      requests.push(request)
      async function* messages() {
        await Promise.resolve()
        yield { type: 'result', subtype: 'success', result: '', structured_output: { habit: PHRASE } }
      }
      return Promise.resolve(Object.assign(messages(), { close: () => undefined }) as unknown as QueryHandle)
    }
    const oneShot = claudeOneShotOver(start, () => Promise.resolve(null))
    await oneShot('prompt', { cwd: dir, model: HAIKU_MODEL_ID, outputSchema: PROPOSE_SCHEMA })
    await oneShot('prompt', { cwd: dir, outputSchema: PROPOSE_SCHEMA })
    expect(requests.map((request) => request.settings?.model)).toEqual([HAIKU_MODEL_ID, null])
  })
})
