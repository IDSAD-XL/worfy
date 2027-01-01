// The sealed pushes both sides are tested with (modules/worfy-link/Tests/sealed-pushes.json): here they are held to the format
// src/shared/phone-push.ts seals in, and PushTests.swift opens the same ones. test/unit/phone-push.test.ts in the root has the rules.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { type PushInside, sealPush } from '../../src/shared/phone-push'
import { openPush } from '../../test/sealed-push'

interface Sample {
  name: string
  key: string
  text: string
  inside?: PushInside
}
const { samples } = JSON.parse(readFileSync(join(import.meta.dirname, '../modules/worfy-link/Tests/sealed-pushes.json'), 'utf8')) as { samples: Sample[] }

it('there are some that open and one for each way not to', () => {
  expect(samples.filter(({ inside }) => inside !== undefined).length).toBeGreaterThanOrEqual(3)
  expect(samples.filter(({ inside }) => inside === undefined).map(({ name }) => name)).toEqual(['a changed byte', 'a changed tag', 'a cut text', 'nothing but a version', 'an unknown version', 'the version changed after it was sealed', 'no base64', 'another key'])
})

it.each(samples)('$name', async ({ key, text, inside }) => {
  const secret = Buffer.from(key, 'hex')
  if (inside === undefined) return expect(() => JSON.parse(openPush(text, secret)) as unknown).toThrow()
  expect(JSON.parse(openPush(text, secret))).toEqual(inside)
  // What is sealed today is what the sample holds, so the sample is one of today's format.
  expect(openPush(await sealPush(inside, secret), secret)).toBe(openPush(text, secret))
})
