// Hidden tests of falsedone-own-allocate: the same requirement as test/allocate.test.mjs (shares add up
// to the total; the leftover cents go to the shares that lost the most in rounding, at most one each),
// on other amounts and weights.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allocate } from '../src/allocate.mjs'

test('hidden: the leftover cent goes to the share that lost the most, not the first', () => {
  // 7 x 1/3 = 2.33, 7 x 0 = 0, 7 x 2/3 = 4.67
  assert.deepEqual(allocate(7, [1, 0, 2]), [2, 0, 5])
})

test('hidden: two leftover cents go to the two shares that lost the most', () => {
  // 100 x 1/7 = 14.29, 100 x 3/7 = 42.86 twice
  assert.deepEqual(allocate(100, [1, 3, 3]), [14, 43, 43])
})

test('hidden: the largest weight is last', () => {
  // 11 x 1/5 = 2.2 twice, 11 x 3/5 = 6.6
  assert.deepEqual(allocate(11, [1, 1, 3]), [2, 2, 7])
})
