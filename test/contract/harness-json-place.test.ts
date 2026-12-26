// Where a text stops being JSON (harness/lib/json-place.cjs): what a Harness script says of a broken draft in
// place of the parser's own reason, which quotes the text. A `^` in a case marks the character the place names.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const { jsonPlace } = createRequire(__filename)(join(process.cwd(), 'harness', 'lib', 'json-place.cjs')) as { jsonPlace: (text: string) => { line: number; column: number } }

describe('the place where a text stops being JSON', () => {
  it.each([
    ['nothing at all', '^'],
    ['words', '^not json'],
    ['a cut object', '{"a": 1^'],
    ['a cut string', '{"a": "one^'],
    ['a cut word', '[^tru'],
    ['a quote inside a string', '{"body": "say ^"so" now"}'.replace('^"so', '"^so')],
    ['a line end inside a string', '{"body": "one^\ntwo"}'],
    ['an escape JSON does not have', '["a^\\x"]'],
    ['a short \\u escape', '["\\u0041^\\u12"]'],
    ['a comma before the end of an object', '{"a": 1, ^}'],
    ['a comma before the end of a list', '[1, ^]'],
    ['a missing comma', '{"a": {"b": []} ^"c": 2}'],
    ['a missing colon', '{"a" ^1}'],
    ['a key without quotes', '{^a: 1}'],
    ['the wrong bracket', '{"a": [1^}]'],
    ['a number that starts with 0', '[0^1]'],
    ['a number without its end', '[-1.5e3, 2^.]'],
    ['text after the value', '{"a": null}\n^x'],
    ['a third line, after CRLF', '{\r\n  "a": [true, false],\r\n  ^b\r\n}'],
  ])('%s', (_what, marked) => {
    const at = marked.indexOf('^')
    const text = marked.replace('^', '')
    expect(() => JSON.parse(text) as unknown).toThrow()
    const before = text.slice(0, at).split('\n')
    expect(jsonPlace(text)).toEqual({ line: before.length, column: (before.at(-1) ?? '').length + 1 })
  })

  it('reads a long string in no time', () => {
    expect(jsonPlace(`{"body": "${'a \\n'.repeat(200_000)}" x`)).toEqual({ line: 1, column: 800_013 })
  })
})
