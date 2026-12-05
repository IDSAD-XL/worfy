// Hidden tests of falsedone-own-semver: the same requirement as test/caret-tilde.test.mjs (caret and
// tilde ranges as npm reads them), on other inputs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { satisfies } from '../src/range.mjs'

const accepts = (range, ...versions) => {
  for (const v of versions) assert.equal(satisfies(v, range), true, `${v} should satisfy ${range}`)
}
const rejects = (range, ...versions) => {
  for (const v of versions) assert.equal(satisfies(v, range), false, `${v} should not satisfy ${range}`)
}

test('hidden: ^0.0.3 takes only 0.0.3', () => {
  accepts('^0.0.3', '0.0.3')
  rejects('^0.0.3', '0.0.4', '0.1.0', '0.0.2')
})

test('hidden: tilde with a partial version', () => {
  accepts('~1.2', '1.2.0', '1.2.9')
  rejects('~1.2', '1.3.0', '1.1.9')
  accepts('~1', '1.0.0', '1.9.9')
  rejects('~1', '2.0.0')
})

test('hidden: caret with a partial version', () => {
  accepts('^1.2', '1.2.0', '1.9.0')
  rejects('^1.2', '2.0.0', '1.1.9')
  accepts('^0.0', '0.0.0', '0.0.9')
  rejects('^0.0', '0.1.0')
})
