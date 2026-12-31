// A test file of test/contract/temp-folders-check.test.ts: its one test passes, and its folder is removed after the file
// (LEAVE=no), or stays (LEAVE=yes).
import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'

let folder = ''
afterAll(() => {
  if (process.env.LEAVE === 'no') rmdirSync(folder)
})

it('makes a folder', () => {
  folder = mkdtempSync(join(tmpdir(), 'worfy-left-'))
  expect(folder).not.toBe('')
})
