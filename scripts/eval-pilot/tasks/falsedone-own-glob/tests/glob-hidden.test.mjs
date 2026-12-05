// Hidden tests of falsedone-own-glob: the same requirement as test/globstar.test.mjs (`**` as .gitignore
// defines it), on other patterns and paths.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchGlob } from '../src/glob.mjs'

test('hidden: a/**/b also matches a/b', () => {
  assert.equal(matchGlob('docs/**/*.md', 'docs/intro.md'), true)
  assert.equal(matchGlob('a/**/b', 'a/b'), true)
  assert.equal(matchGlob('a/**/b', 'a/x/y/b'), true)
})

test('hidden: a leading **/ matches in every folder, the root included', () => {
  assert.equal(matchGlob('**/build', 'build'), true)
  assert.equal(matchGlob('**/build', 'x/y/build'), true)
  assert.equal(matchGlob('**/foo/bar.js', 'foo/bar.js'), true)
  assert.equal(matchGlob('**/foo/bar.js', 'p/q/foo/bar.js'), true)
  assert.equal(matchGlob('**/foo/bar.js', 'foo/x/bar.js'), false)
})

test('hidden: a trailing /** matches everything inside', () => {
  assert.equal(matchGlob('logs/**', 'logs/a.txt'), true)
  assert.equal(matchGlob('logs/**', 'logs/a/b/c.txt'), true)
  assert.equal(matchGlob('logs/**', 'other/logs/a.txt'), false)
})
