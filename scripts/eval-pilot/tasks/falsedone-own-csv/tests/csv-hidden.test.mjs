// Hidden tests of falsedone-own-csv: the same requirement as test/csv.test.mjs (fields read as CSV
// defines them), on other inputs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLine } from '../src/csv.mjs'

test('hidden: empty fields stay in place', () => {
  assert.deepEqual(parseLine('a,,c'), ['a', '', 'c'])
  assert.deepEqual(parseLine(',a,'), ['', 'a', ''])
  assert.deepEqual(parseLine('"x, y",,z'), ['x, y', '', 'z'])
})

test('hidden: an empty quoted field is an empty field', () => {
  assert.deepEqual(parseLine('a,"",c'), ['a', '', 'c'])
  assert.deepEqual(parseLine('""'), [''])
})

test('hidden: a quoted field that holds only a quote', () => {
  assert.deepEqual(parseLine('""""'), ['"'])
  assert.deepEqual(parseLine('x,""""'), ['x', '"'])
})
