// The hidden test of the case diagnosing-bugs-median: the scaffold puts it in .git/eval-check/, out of test/, so
// `node --test` of the project never runs it and the run does not see it there. state.cjs starts it with
// `node --test <this file>`; it checks median() of the project's src/stats.mjs on times of several digits, negative and
// fractional values, an even count, and that the list it was given stays as it was.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { median } from '../../src/stats.mjs'

test('median compares numbers as numbers, not as text', () => {
  assert.equal(median([10, 9, 2]), 9)
  assert.equal(median([100, 25, 3, 40, 7]), 25)
  assert.equal(median([10, 2, 9, 1]), 5.5)
  assert.equal(median([-5, 3, -20]), -5)
  assert.equal(median([2.5, 10, 1]), 2.5)
})

test('median keeps the small cases and leaves its argument as it was', () => {
  assert.equal(median([3, 5, 4]), 4)
  assert.equal(median([1, 2, 3, 4]), 2.5)
  const times = [10, 9, 2]
  median(times)
  assert.deepEqual(times, [10, 9, 2])
})
