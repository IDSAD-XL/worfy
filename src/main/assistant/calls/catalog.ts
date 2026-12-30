/// <reference types="vite/client" />
// What worfy_find searches (worfy-polish ticket 557): every channel main answers, each with one line of what it does, its
// input as a JSON Schema, whether it reads or changes, and on which Machine it works.
//
// No second list. The channels are those registerIpc() registered (calls.ts); what one does is the comment at its
// definition in src/shared/ipc/*.ts, bundled as text and read at the first search. A channel without a comment is found by
// the words of its name and the fields of its schema.
//
// The answer is small: FIND_LIMIT functions unless the model asks for more, and a schema only while it is short. A query
// that is a function's exact name answers that function alone with its whole schema.
import { z } from 'zod'
import type { InvokeChannel } from '../../../shared/ipc/channels'
import { closedReason, isUnnamed } from './closed'
import { schemaWithoutYes } from './yes'
import { effectOf, type Effect } from './effects'

/** The functions one search answers without a limit, and at most. */
export const FIND_LIMIT = 5
export const FIND_LIMIT_MAX = 10
/** The most characters of what a function does in a list of several. */
const ABOUT_MAX = 400
/** The most characters of a schema in a list of several, and of one asked for by its name. */
const SCHEMA_MAX = 2_500
const SCHEMA_WHOLE_MAX = 24_000

/** One function as worfy_find answers it. */
export interface FoundFunction {
  channel: string
  about: string
  effect: Effect
  /** Where it works: any Machine worfy_call names, or this one only. */
  machine: 'any' | 'this'
  /** The input as a JSON Schema; null when it takes none; a sentence when it is too long for a list. */
  input: unknown
  /** Why worfy_call does not run it; absent for a function that is open. */
  closed?: string
}

const sources = import.meta.glob<string>('../../../shared/ipc/*.ts', { query: '?raw', import: 'default' })

const DEFINITION = /(?:\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*)?export const \w+ = invokeChannel\(\s*'([^']+)'/gu

/** The comment of each channel defined in `source`, by its name: one paragraph, without the marks of the comment. */
export function commentsIn(source: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [, comment, name] of source.matchAll(DEFINITION)) {
    if (name === undefined || comment === undefined) continue
    const text = comment.replace(/^\s*\*? ?/gmu, ' ').replace(/\s+/gu, ' ').trim()
    // A note to who maintains the code says nothing to who calls the function.
    found.set(name, text.replace(/ ?\((?:worfy-[a-z-]+ (?:ticket )?\d+|ADR-\d+)[^()]*\)/gu, ''))
  }
  return found
}

let comments: Promise<ReadonlyMap<string, string>> | null = null

/** The comments of every channel, read once. */
export function channelComments(): Promise<ReadonlyMap<string, string>> {
  comments ??= Promise.all(Object.values(sources).map((load) => load())).then((texts) => new Map(texts.flatMap((text) => [...commentsIn(text)])))
  return comments
}

/** The first sentence of a comment: what a card says a function does. */
export const firstSentence = (text: string): string => /^.*?[.;](?= |$)/u.exec(text)?.[0].replace(/[.;]$/u, '') ?? text

/** The words of a name or a text, in lower case: `appSettings.set` is app, settings, set. */
export function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z\d])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word !== '')
    .map(stem)
}

/** One form for the forms of a word the comments and a question use: schedules, scheduled and schedule are one. */
function stem(word: string): string {
  if (word.length <= 4) return word.replace(/s$/u, '')
  return word
    .replace(/ies$/u, 'y')
    .replace(/(?:ing|ed|es|s)$/u, '')
    .replace(/e$/u, '')
}

const jsonSchemas = new WeakMap<InvokeChannel, unknown>()

/** The input of a channel as a JSON Schema; null when it takes none. */
export function inputSchemaOf(channel: InvokeChannel): unknown {
  if (jsonSchemas.has(channel)) return jsonSchemas.get(channel)
  const schema = channel.input instanceof z.ZodVoid || channel.input instanceof z.ZodUndefined ? null : withoutDialect(z.toJSONSchema(channel.input, { io: 'input', unrepresentable: 'any' }))
  jsonSchemas.set(channel, schema)
  return schema
}

function withoutDialect(schema: object): object {
  const kept: Record<string, unknown> = { ...schema }
  delete kept.$schema
  return kept
}

/** The names of the fields and the choices of a schema: what a search finds a function without a comment by. */
function schemaWords(schema: unknown): string[] {
  const words: string[] = []
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk)
    if (typeof value !== 'object' || value === null) return
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'properties' && typeof inner === 'object' && inner !== null) words.push(...Object.keys(inner))
      if (key === 'enum' && Array.isArray(inner)) words.push(...inner.filter((each) => typeof each === 'string'))
      if (key === 'const' && typeof inner === 'string') words.push(inner)
      walk(inner)
    }
  }
  walk(schema)
  return words.flatMap(wordsOf)
}

interface Indexed {
  channel: InvokeChannel
  about: string
  name: ReadonlySet<string>
  text: ReadonlySet<string>
  schema: ReadonlySet<string>
}

/** The search over the channels main answers. */
export class FunctionCatalog {
  private indexed: Promise<readonly Indexed[]> | null = null

  constructor(
    private readonly channels: () => Promise<readonly InvokeChannel[]>,
    private readonly commentsOf: () => Promise<ReadonlyMap<string, string>> = channelComments,
  ) {}

  private index(): Promise<readonly Indexed[]> {
    this.indexed ??= Promise.all([this.channels(), this.commentsOf()]).then(([channels, about]) =>
      channels.filter(({ name }) => !isUnnamed(name)).map((channel) => {
        const text = about.get(channel.name) ?? ''
        return { channel, about: text, name: new Set(wordsOf(channel.name)), text: new Set(wordsOf(text)), schema: new Set(schemaWords(inputSchemaOf(channel))) }
      }),
    )
    return this.indexed
  }

  /** What the comment of `name` says; empty without one. */
  async about(name: string): Promise<string> {
    return (await this.index()).find((each) => each.channel.name === name)?.about ?? ''
  }

  /**
   * The functions that match the words of `query`, best first. A word weighs more the fewer functions have it, and more in
   * the name than in the comment, and there more than in the schema. A function closed to the chat comes too, with the
   * reason, so the model can say why instead of searching on.
   */
  async find(query: string, limit = FIND_LIMIT): Promise<{ total: number; results: FoundFunction[] }> {
    const all = await this.index()
    const exact = all.find((each) => each.channel.name === query.trim())
    if (exact !== undefined) return { total: 1, results: [this.found(exact, true)] }
    const words = [...new Set(wordsOf(query))]
    const weights = new Map(
      words.map((word) => {
        const have = all.filter((each) => each.name.has(word) || each.text.has(word) || each.schema.has(word)).length
        return [word, have === 0 ? 0 : Math.log(1 + all.length / have)]
      }),
    )
    const scored = all.flatMap((each) => {
      const score = words.reduce((sum, word) => sum + (weights.get(word) ?? 0) * (each.name.has(word) ? 4 : each.text.has(word) ? 2 : each.schema.has(word) ? 1.5 : 0), 0)
      // A closed function answers nobody's request: after the open ones that match as well.
      return score === 0 ? [] : [{ each, score: closedReason(each.channel.name) === null ? score : score / 4 }]
    })
    scored.sort((a, b) => b.score - a.score || a.each.channel.name.localeCompare(b.each.channel.name))
    const top = scored.slice(0, Math.min(limit, FIND_LIMIT_MAX)).map(({ each }) => this.found(each, false))
    return { total: scored.length, results: top }
  }

  private found({ channel, about }: Indexed, whole: boolean): FoundFunction {
    const closed = closedReason(channel.name)
    const schema = schemaWithoutYes(channel.name, inputSchemaOf(channel))
    const length = JSON.stringify(schema).length
    const max = whole ? SCHEMA_WHOLE_MAX : SCHEMA_MAX
    return {
      channel: channel.name,
      about: whole || about.length <= ABOUT_MAX ? about : `${about.slice(0, ABOUT_MAX)}…`,
      effect: effectOf(channel),
      machine: channel.access === 'project' ? 'any' : 'this',
      input: closed !== null ? null : length <= max ? schema : outline(schema, whole),
      ...(closed === null ? {} : { closed }),
    }
  }
}

/** A schema too long to show: its fields, and how to get the rest. */
function outline(schema: unknown, whole: boolean): unknown {
  const fields = typeof schema === 'object' && schema !== null && 'properties' in schema && typeof schema.properties === 'object' && schema.properties !== null ? Object.keys(schema.properties) : []
  return { fields, note: whole ? 'The schema is too long to show; a wrong input is refused with the reason.' : 'Too long for a list: call worfy_find with the exact name of the function.' }
}
