// How an answer of the transcript index crosses from its worker thread to the main process (worfy-polish ticket 249).
// Posted as it is, an answer is cloned: the main process deserializes it in Node's native code before any JavaScript
// callback runs, so the main-thread watchdog (src/main/perf/watchdog.ts) could only write it as `unknown`, and a big
// answer held the thread in one piece — about 100 ms for 400,000 small objects on a fast Mac, 55-67 ms for the whole
// Subagent tree of a Session of 2,400 Subagents.
//
// So the worker serializes the answer itself (v8.serialize, the format of the clone) and posts the bytes with their
// buffers moved, not copied: the message itself costs the main thread next to nothing. An answer over PIECE_BYTES is cut
// along its arrays and plain objects into pieces of at most that size, where it can be: a run of elements or entries
// is one piece, an element or entry over the size is cut the same way in turn. The main process takes the pieces one at
// a time (unpacking: a step per piece), so each step is short and it can give the thread back between them, and it
// takes them in a task of its own label. What the asker gets is the same data the clone gave: the same values, keys
// in the same order. Where it differs from the clone:
//   - a value two places of a cut answer share becomes two equal copies (the clone kept one);
//   - a hole of a cut array becomes `undefined`, and a property of a cut array that is no index is lost (a run of
//     elements is a slice of the array);
//   - a Buffer arrives as a Buffer, in any answer (v8.deserialize makes one; the clone gave a Uint8Array).
// The index's answers are plain objects and dense arrays of plain data today, with no Buffer.
import { deserialize, serialize } from 'node:v8'

/**
 * The most bytes of one piece. 1 MiB of the densest answer — small objects of a few numbers and short strings — is
 * about 4 ms of v8.deserialize on a fast Mac; text deserializes far faster.
 */
export const PIECE_BYTES = 1024 * 1024

/** What a run of elements or entries serialized together adds to them serialized alone, at most: its header and length. */
const RUN_BYTES = 64
/** What a key adds to its entry beside its characters: its tag and its length. */
const KEY_BYTES = 8

/** An answer as the worker posts it: its bytes whole, or the pieces of an array or of a plain object. */
export type Packed = { whole: Uint8Array } | { array: PackedPart[] } | { object: PackedPart[] }

/**
 * A piece of an array or an object: `many` is a run of its elements (an array of them) or its entries (an object of
 * them), serialized together; `one` is one element, or the entry `key`, packed apart because it is over the size.
 */
export type PackedPart = { many: Uint8Array } | { one: Packed; key?: string }

/** Whether `value` is a plain object or an array: what is cut into pieces; anything else is serialized whole. */
function cuttable(value: unknown): value is Record<string, unknown> | unknown[] {
  if (typeof value !== 'object' || value === null) return false
  if (Array.isArray(value)) return true
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** `bytes` in a buffer of their own, so the buffer can be moved to the other thread whole. */
function own(bytes: Buffer): Uint8Array {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) return new Uint8Array(bytes.buffer)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy
}

/** Packs `value` in pieces of at most `limit` bytes where it can be cut; `transfer` lists the buffers to move. */
export function pack(value: unknown, limit: number = PIECE_BYTES): { packed: Packed; transfer: ArrayBuffer[] } {
  const transfer: ArrayBuffer[] = []
  const bytesOf = (serialized: Buffer): Uint8Array => {
    const moved = own(serialized)
    transfer.push(moved.buffer as ArrayBuffer)
    return moved
  }
  // The objects and arrays being cut: a value that holds one of them again is serialized whole, so a cycle ends.
  const cutting = new Set<object>()
  const packOf = (value: unknown, serialized: Buffer): Packed => {
    if (serialized.length <= limit || !cuttable(value) || cutting.has(value)) return { whole: bytesOf(serialized) }
    cutting.add(value)
    const keys = Array.isArray(value) ? null : Object.keys(value)
    const count = keys === null ? (value as unknown[]).length : keys.length
    const at = (index: number): unknown => (keys === null ? (value as unknown[])[index] : (value as Record<string, unknown>)[keys[index]!])
    const parts: PackedPart[] = []
    // The run of elements or entries not yet packed: from `start`, `size` bytes as each is serialized alone.
    let start = 0
    let size = 0
    const flush = (end: number): void => {
      if (end > start) {
        const run = keys === null ? (value as unknown[]).slice(start, end) : Object.fromEntries(keys.slice(start, end).map((key) => [key, (value as Record<string, unknown>)[key]]))
        parts.push({ many: bytesOf(serialize(run)) })
      }
      start = end
      size = 0
    }
    // A run is at most `room` bytes as its members count alone: what the run adds of its own (its header, its length)
    // and a key (two bytes a character at most, its tag and length) never take it past the limit.
    const room = limit - RUN_BYTES
    for (let index = 0; index < count; index++) {
      const one = serialize(at(index))
      const bytes = one.length + (keys === null ? 0 : 2 * keys[index]!.length + KEY_BYTES)
      if (bytes > room) {
        flush(index)
        const packed = packOf(at(index), one)
        parts.push(keys === null ? { one: packed } : { one: packed, key: keys[index]! })
        start = index + 1
        continue
      }
      if (size + bytes > room) flush(index)
      size += bytes
    }
    flush(count)
    cutting.delete(value)
    return keys === null ? { array: parts } : { object: parts }
  }
  return { packed: packOf(value, serialize(value)), transfer }
}

/**
 * The value of `packed`, a piece at a time: each `next()` deserializes one piece, and the last gives the value. An
 * answer of one piece is done at the first `next()`.
 */
export function* unpacking(packed: Packed): Generator<void, unknown, void> {
  if ('whole' in packed) return deserialize(packed.whole)
  if ('array' in packed) {
    const out: unknown[] = []
    for (const part of packed.array) {
      if ('many' in part) {
        for (const each of deserialize(part.many) as unknown[]) out.push(each)
      } else out.push(yield* unpacking(part.one))
      yield
    }
    return out
  }
  const out: Record<string, unknown> = {}
  // As the clone sets them: an own entry of each key, `__proto__` too, never the prototype.
  const set = (key: string, value: unknown): void => void Object.defineProperty(out, key, { value, writable: true, enumerable: true, configurable: true })
  for (const part of packed.object) {
    if ('many' in part) {
      for (const [key, value] of Object.entries(deserialize(part.many) as Record<string, unknown>)) set(key, value)
    } else set(part.key!, yield* unpacking(part.one))
    yield
  }
  return out
}
