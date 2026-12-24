// A Card's data on disk (audit-2026-12-21 ticket 04): written as the same compact JSON its 1 MB limit is counted by, and
// a file an older build wrote with indentation is still read. A value nested deeper than CARD_DATA_LIMIT_LEVELS is
// refused before the write, and what is on disk is read by a new process whatever its depth (worfy-polish ticket 267).
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { CardDataStore, cardThere } from '../../src/main/cards/data'
import { CARD_DATA_LIMIT_BYTES, CARD_DATA_LIMIT_LEVELS, jsonByteLength, type CardData } from '../../src/shared/cards/bridge'
import { cardApiDataGet } from '../../src/shared/ipc/card-api'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { bundleIndexWorker } from './index-worker-bundle'

const PROJECT = 'project'
const CARD = 'timeline'

/** The store bundled for plain Node, for a process that has run none of it yet. */
let bundles: string
let storeFile: string
let dir: string
let store: CardDataStore

beforeAll(async () => {
  bundles = mkdtempSync(join(tmpdir(), 'worfy-card-data-bundle-'))
  storeFile = (await bundleIndexWorker(bundles, join(__dirname, '..', '..', 'src', 'main', 'cards', 'data.ts'))).file
})

afterAll(() => removeTestTree(bundles))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-card-data-'))
  store = new CardDataStore((projectId) => join(dir, projectId))
  mkdirSync(join(dir, PROJECT, 'cards', CARD), { recursive: true })
})

afterEach(() => removeTestTree(dir))

/** `leaf` inside `depth` nested arrays. */
function nested(depth: number, leaf: CardData): CardData {
  let value = leaf
  for (let level = 0; level < depth; level++) value = [value]
  return value
}

/**
 * The Card's data as the first read of a new process gives it, as compact JSON. How deep a recursive check gets depends
 * on whether its code is warm, so a read in this process says nothing about the one after a restart.
 */
function coldRead(): string {
  const script = `
    const { CardDataStore } = require(${JSON.stringify(storeFile)})
    const value = new CardDataStore((id) => require('node:path').join(${JSON.stringify(dir)}, id)).get(${JSON.stringify(PROJECT)}, ${JSON.stringify(CARD)})
    process.stdout.write(JSON.stringify(value))`
  const run = spawnSync(scriptNode(), ['-e', script], { encoding: 'utf8', timeout: ms(30_000), windowsHide: true })
  expect(run.status, run.stderr).toBe(0)
  return run.stdout
}

/** Puts `text` where the Card's data is, as an older build could have left it. */
function leaveFile(text: string): string {
  const file = store.file(PROJECT, CARD)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

// At the limit of depth, where indentation would make this value over 40 MB.
it('writes a deeply nested value in no more bytes than the limit counts', () => {
  const value = nested(CARD_DATA_LIMIT_LEVELS - 1, Array.from({ length: 100_000 }, () => 1))
  expect(jsonByteLength(value)).toBeLessThanOrEqual(CARD_DATA_LIMIT_BYTES)

  store.set(PROJECT, CARD, value)

  // One byte over the limit is the newline at the end of the file.
  expect(statSync(store.file(PROJECT, CARD)).size).toBeLessThanOrEqual(CARD_DATA_LIMIT_BYTES + 1)
  // Compared as text and as a boolean: a failure must not print the whole value.
  expect(JSON.stringify(store.get(PROJECT, CARD)) === JSON.stringify(value)).toBe(true)
})

it('writes a value of exactly the limit as its compact JSON and a newline', () => {
  const value = 'x'.repeat(CARD_DATA_LIMIT_BYTES - 2)
  expect(store.set(PROJECT, CARD, value).bytes).toBe(CARD_DATA_LIMIT_BYTES)
  expect(statSync(store.file(PROJECT, CARD)).size).toBe(CARD_DATA_LIMIT_BYTES + 1)
  expect(store.get(PROJECT, CARD) === value).toBe(true)
})

it('reads the data an older build wrote with indentation, and the next write makes it compact', () => {
  const value = { rows: [{ id: 1, tags: ['a', 'b'] }], open: true }
  const file = leaveFile(`${JSON.stringify(value, null, 2)}\n`)

  expect(store.get(PROJECT, CARD)).toStrictEqual(value)
  expect(readdirSync(dirname(file))).toEqual([`${CARD}.json`])

  store.set(PROJECT, CARD, value)
  expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(value)}\n`)
})

it('writes a value at the limit of depth, and a new process reads it', () => {
  const value = nested(CARD_DATA_LIMIT_LEVELS, 1)
  store.set(PROJECT, CARD, value)

  expect(coldRead()).toBe(JSON.stringify(value))
  expect(readdirSync(dirname(store.file(PROJECT, CARD)))).toEqual([`${CARD}.json`])
})

it.each([CARD_DATA_LIMIT_LEVELS + 1, 1500, 100_000])('refuses a value of %i levels with the limit and its depth, and keeps the data saved before', (depth) => {
  store.set(PROJECT, CARD, { saved: true })

  expect(() => store.set(PROJECT, CARD, nested(depth, 1))).toThrow(`Card data is limited to 200 levels of nesting, this value has ${depth}`)
  expect(readdirSync(dirname(store.file(PROJECT, CARD)))).toEqual([`${CARD}.json`])
  expect(store.get(PROJECT, CARD)).toEqual({ saved: true })
})

it('reads a file an older build wrote deeper than the limit, sets nothing aside, and the channel to the window takes the value', () => {
  const text = JSON.stringify(nested(1500, 1))
  const file = leaveFile(`${text}\n`)

  expect(coldRead()).toBe(text)
  const answer = cardApiDataGet.output.safeParse({ value: store.get(PROJECT, CARD) })
  expect(answer.success && JSON.stringify(answer.data.value)).toBe(text)
  expect(readdirSync(dirname(file))).toEqual([`${CARD}.json`])

  // Only the next write is held to the limit, and a refused one leaves the file as it is.
  expect(() => store.set(PROJECT, CARD, nested(1500, 2))).toThrow('limited to 200 levels')
  expect(readFileSync(file, 'utf8')).toBe(`${text}\n`)
  store.set(PROJECT, CARD, nested(CARD_DATA_LIMIT_LEVELS, 2))
  expect(JSON.stringify(store.get(PROJECT, CARD))).toBe(JSON.stringify(nested(CARD_DATA_LIMIT_LEVELS, 2)))
})

it('tells a write that changed the data from one that did not; no data counts as null', () => {
  const changed = (value: CardData) => store.set(PROJECT, CARD, value).changed
  expect([changed(null), changed({ n: 1 }), changed({ n: 1 }), changed({ n: 2 }), changed(null)]).toEqual([false, true, false, true, true])
})

it('on Windows a Cards folder that leads to a share is not looked at: its Card counts as deleted', () => {
  const looked: string[] = []
  const there = (path: string): boolean => looked.push(path) > 0
  const links = (target: string | null) => ({ paths: win32, links: { isLink: (path: string) => target !== null && path === 'C:\\data\\cards', readlink: () => target ?? '' } })

  expect(cardThere('C:\\data', CARD, links('\\\\host\\share'), there)).toBe(false)
  expect(looked).toEqual([])
  expect(cardThere('C:\\data', CARD, links(null), there)).toBe(true)
  expect(looked).toEqual([`C:\\data\\cards\\${CARD}`])
})
