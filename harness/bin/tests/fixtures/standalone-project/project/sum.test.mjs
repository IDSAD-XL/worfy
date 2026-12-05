// The one test of the practice project, run by `node --test` (its npm script `test`).
import assert from 'node:assert/strict'
import test from 'node:test'
import { sum } from './sum.mjs'

test('sum adds two numbers', () => {
  assert.equal(sum(2, 3), 5)
})
