// The answers of the transcript index as its worker posts them (worfy-polish ticket 249; src/main/usage/transcript-index/
// pack.ts): serialized, in pieces of a bounded size where they can be cut, the pieces taken one at a time, and the
// value the same as the clone of the answer would give.
import { isDeepStrictEqual } from 'node:util'
import { serialize } from 'node:v8'
import { describe, expect, it } from 'vitest'
import { pack, unpacking, type Packed } from '../../src/main/usage/transcript-index/pack'

/** The value of `packed`, and how many steps it took. */
function unpacked(packed: Packed): { value: unknown; steps: number } {
  const steps = unpacking(packed)
  for (let step = 1; ; step++) {
    const next = steps.next()
    if (next.done) return { value: next.value, steps: step }
  }
}

/** Every piece of `packed`: the bytes deserialized in one step. */
function pieces(packed: Packed): Uint8Array[] {
  if ('whole' in packed) return [packed.whole]
  return ('array' in packed ? packed.array : packed.object).flatMap((part) => ('many' in part ? [part.many] : pieces(part.one)))
}

/** The same value, keys in the same order: what the clone of the answer would give. */
const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b) && JSON.stringify(a) === JSON.stringify(b)

const record = (n: number) => ({ id: `s${n}`, at: n * 1000, model: 'claude-opus-5-5', tokens: { input: n, output: 2 * n, cacheRead: 3 * n }, cost: n / 7 })

describe('an answer of the transcript index, packed by its worker', () => {
  it('under the size of a piece is one piece, taken in one step', () => {
    const answer = { usage: [record(1), record(2)], unreadable: 0 }
    const { packed, transfer } = pack(answer)
    expect('whole' in packed).toBe(true)
    expect(transfer).toHaveLength(1)
    const { value, steps } = unpacked(packed)
    expect(same(value, answer)).toBe(true)
    expect(steps).toBe(1)
  })

  it('over it is cut along its arrays and objects: no piece over the size, each in a buffer of its own that moves, a step for each', () => {
    const limit = 16 * 1024
    const answer = { version: 'v7', usage: Array.from({ length: 3000 }, (_, n) => record(n)), sessions: Object.fromEntries(Array.from({ length: 800 }, (_, n) => [`session-${n}`, `/projects/p/${n}.jsonl`])), unreadable: 2 }
    expect(serialize(answer).length).toBeGreaterThan(10 * limit)
    const { packed, transfer } = pack(answer, limit)
    const all = pieces(packed)
    expect(all.length).toBeGreaterThan(10)
    for (const piece of all) expect(piece.byteLength).toBeLessThanOrEqual(limit)
    // Each piece's buffer is its own and moves whole: nothing else of the worker's memory goes with it.
    expect(transfer).toHaveLength(all.length)
    expect(new Set(transfer).size).toBe(all.length)
    for (const piece of all) {
      expect(transfer).toContain(piece.buffer)
      expect(piece.byteOffset).toBe(0)
      expect(piece.byteLength).toBe(piece.buffer.byteLength)
    }
    const { value, steps } = unpacked(packed)
    expect(same(value, answer)).toBe(true)
    expect(steps).toBeGreaterThan(all.length)
  })

  it('keeps an element or an entry over the size apart, cut in turn, and one that cannot be cut whole', () => {
    const limit = 4 * 1024
    const text = 'отчёт '.repeat(2000)
    const answer = { first: [text, record(1), Array.from({ length: 400 }, (_, n) => record(n))], text, when: new Date(0), names: new Map([['a', 1]]), last: null, none: undefined }
    const { packed } = pack(answer, limit)
    const big = pieces(packed).filter((piece) => piece.byteLength > limit)
    // The text and nothing else is over the size: a string cannot be cut, twice in the answer.
    expect(big).toHaveLength(2)
    const { value } = unpacked(packed)
    expect(isDeepStrictEqual(value, answer)).toBe(true)
    expect(Object.keys(value as object)).toEqual(Object.keys(answer))
  })

  it('gives an entry named __proto__ as an entry, as the clone does, and ends on a cycle', () => {
    const limit = 1024
    const answer = JSON.parse(`{"__proto__": ${JSON.stringify(Array.from({ length: 200 }, (_, n) => record(n)))}, "after": 1}`) as Record<string, unknown>
    const { value } = unpacked(pack(answer, limit).packed)
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype)
    expect(Object.keys(value as object)).toEqual(['__proto__', 'after'])
    expect(isDeepStrictEqual(value, answer)).toBe(true)

    const cyclic: { items: unknown[] } = { items: Array.from({ length: 200 }, (_, n) => record(n)) }
    cyclic.items.push(cyclic)
    const back = unpacked(pack(cyclic, limit).packed).value as { items: unknown[] }
    expect(back.items).toHaveLength(201)
  })

  it('packs nothing, a number and a text whole', () => {
    for (const answer of [undefined, null, 42, 'text']) {
      const { value, steps } = unpacked(pack(answer, 1).packed)
      expect(value).toBe(answer)
      expect(steps).toBe(1)
    }
  })
})
