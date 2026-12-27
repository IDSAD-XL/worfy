// A long epic in parts (worfy-jira ticket 03): the text of the Reader, after Masking, cut into requests of MAX_TEXT at most,
// and the answers put together by code. Nothing is left out: the parts hold all of the text, once.
//
// - A part has the epic and each issue of which it holds something, with the key and the title: a fact finds its story.
// - A long text is cut between lines where it can be, and never inside a placeholder (cutMasked).
// - An order found in one part is taken out of the facts of all of them (findingsOf goes over the merged answer).
import { cutMasked } from '../agent/session/masking'
import { echoes, MAX_TEXT, type ReaderAnswer, type ReaderInput, type ReaderIssue } from './reader'

/** The most parts: each is a request that costs. A text of less than so many times MAX_TEXT may still make more: an issue is cut at its texts. */
export const MAX_PORTIONS = 10

const sizeOf = (value: unknown): number => JSON.stringify(value).length

/** `text` in pieces of at most `max` characters. */
export function pieces(text: string, max: number): string[] {
  const found: string[] = []
  let rest = text
  while (rest.length > max) {
    // Empty when a bracket that begins no placeholder stands first: then there is nothing to keep whole.
    let cut = cutMasked(rest, max) || rest.slice(0, max)
    const line = cut.lastIndexOf('\n') + 1
    if (line > cut.length / 2) cut = cut.slice(0, line)
    found.push(cut)
    rest = rest.slice(cut.length)
  }
  return [...found, rest]
}

/** `input` in parts of at most `most` characters of JSON; itself when it fits into one. */
export function portionsOf(input: ReaderInput, most = MAX_TEXT): ReaderInput[] {
  if (sizeOf(input) <= most) return [input]
  // A character takes six at most in JSON: one piece always fits, with the head of its issue.
  const max = Math.floor(most / 8)
  const headOf = (issue: ReaderIssue): ReaderIssue => {
    const head: ReaderIssue = { ...issue, description: '', comments: [] }
    delete head.fields
    return head
  }
  const fresh = (): Required<ReaderInput> => ({ epic: headOf(input.epic), stories: [], pages: [] })
  const parts = [fresh()]
  let part = parts[0] ?? fresh()
  const base = sizeOf(part)
  let size = base

  /** The part that takes `cost` more characters. */
  const room = (cost: number): void => {
    if (size + cost > most && size > base) {
      part = fresh()
      parts.push(part)
      size = base
    }
    size += cost
  }
  /** Puts `piece` into the issue `of` of the part it fits into. */
  const put = (of: ReaderIssue, piece: unknown, add: (issue: ReaderIssue) => void): void => {
    const head = headOf(of)
    room(sizeOf(piece) + sizeOf(head) + 2)
    if (of === input.epic) return add(part.epic)
    let issue = part.stories.at(-1)
    if (issue?.key !== of.key) {
      issue = head
      part.stories.push(issue)
    }
    add(issue)
  }

  for (const issue of [input.epic, ...input.stories]) {
    for (const piece of pieces(issue.description, max)) put(issue, piece, (into) => (into.description += piece))
    for (const { name, text } of issue.fields ?? []) {
      for (const piece of pieces(text, max)) put(issue, { name, piece }, (into) => (into.fields ??= []).push({ name, text: piece }))
    }
    for (const comment of issue.comments) {
      for (const piece of pieces(comment.text, max)) put(issue, { ...comment, text: piece }, (into) => into.comments.push({ ...comment, text: piece }))
    }
  }
  for (const page of input.pages ?? []) {
    for (const text of pieces(page.text, max)) {
      room(sizeOf({ ...page, text }) + 1)
      part.pages.push({ ...page, text })
    }
  }
  return parts
}

/**
 * The answers about the parts of one epic as one answer. The goal is that of the first part that tells one and repeats no
 * order. Only so many quotes are kept (findingsOf), so they come in turn: the first of each part, then the second of each.
 */
export function merged(answers: readonly ReaderAnswer[]): ReaderAnswer {
  const suspicious = answers.flatMap((answer) => answer.suspicious)
  const orders = suspicious.map(({ quote }) => quote)
  const most = Math.max(0, ...answers.map(({ quotes }) => quotes.length))
  const facts = new Map(answers.flatMap((answer) => answer.facts).map((fact) => [JSON.stringify(fact), fact]))
  return {
    goal: answers.map(({ goal }) => goal).find((goal) => goal.trim() !== '' && !echoes(goal, orders)) ?? '',
    facts: [...facts.values()],
    quotes: Array.from({ length: most }, (_, at) => answers.flatMap(({ quotes }) => quotes.slice(at, at + 1))).flat(),
    suspicious,
  }
}
