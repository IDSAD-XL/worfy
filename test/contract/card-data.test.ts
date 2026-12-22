// A Card's data on disk (audit-2026-12-21 ticket 04): written as the same compact JSON its 1 MB limit is counted by, and
// a file an older build wrote with indentation is still read.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { CardDataStore } from '../../src/main/cards/data'
import { CARD_DATA_LIMIT_BYTES, jsonByteLength, type CardData } from '../../src/shared/cards/bridge'
import { removeTestTree } from '../remove'

const PROJECT = 'project'
const CARD = 'timeline'

let dir: string
let store: CardDataStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-card-data-'))
  store = new CardDataStore((projectId) => join(dir, projectId))
})

afterEach(() => removeTestTree(dir))

/** `leaf` inside `depth` nested arrays. */
function nested(depth: number, leaf: CardData): CardData {
  let value = leaf
  for (let level = 0; level < depth; level++) value = [value]
  return value
}

// 300 levels: indentation makes this value over 60 MB, and the schema's own recursion is far from the end of the stack
// (it refuses a value somewhere past 2000 levels, before anything is written).
it('writes a deeply nested value in no more bytes than the limit counts', () => {
  const value = nested(300, Array.from({ length: 100_000 }, () => 1))
  expect(jsonByteLength(value)).toBeLessThanOrEqual(CARD_DATA_LIMIT_BYTES)

  store.set(PROJECT, CARD, value)

  // One byte over the limit is the newline at the end of the file.
  expect(statSync(store.file(PROJECT, CARD)).size).toBeLessThanOrEqual(CARD_DATA_LIMIT_BYTES + 1)
  // Compared as text and as a boolean: a failure must not print the whole value.
  expect(JSON.stringify(store.get(PROJECT, CARD)) === JSON.stringify(value)).toBe(true)
})

it('writes a value of exactly the limit as its compact JSON and a newline', () => {
  const value = 'x'.repeat(CARD_DATA_LIMIT_BYTES - 2)
  expect(store.set(PROJECT, CARD, value)).toBe(CARD_DATA_LIMIT_BYTES)
  expect(statSync(store.file(PROJECT, CARD)).size).toBe(CARD_DATA_LIMIT_BYTES + 1)
  expect(store.get(PROJECT, CARD) === value).toBe(true)
})

it('reads the data an older build wrote with indentation, and the next write makes it compact', () => {
  const value = { rows: [{ id: 1, tags: ['a', 'b'] }], open: true }
  const file = store.file(PROJECT, CARD)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

  expect(store.get(PROJECT, CARD)).toStrictEqual(value)
  expect(readdirSync(dirname(file))).toEqual([`${CARD}.json`])

  store.set(PROJECT, CARD, value)
  expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(value)}\n`)
})
