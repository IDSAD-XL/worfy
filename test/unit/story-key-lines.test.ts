// Which lines of a text count as lines of a private key (worfy-polish ticket 563): base64 beside its BEGIN or END, never code.
import { describe, expect, it } from 'vitest'
import { keyLinesOf } from '../../src/main/stories/key-lines'

const BEGIN = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
const END = ['-----END', 'PRIVATE KEY-----'].join(' ')
const [ONE, TWO, LAST] = ['Zm9vYmFyQmF6UXV4', 'cGxhaW5UZXh0MDEy', 'Wm9yYg==']
const LONG = 'Zm9vYmFy'.repeat(8)

describe('keyLinesOf', () => {
  it.each([
    ['right below a BEGIN', [BEGIN, ONE, TWO]],
    ['right above an END', ['', ONE, TWO, END]],
    ['with the marks of a diff', [` ${ONE}`, `-${TWO}`, ` ${END}`]],
    ['with numbers in front', [`7\t${BEGIN}`, `8\t${ONE}`, `9\t${TWO}`]],
    ['in the strings of code', [`const key = '${BEGIN}\\n' +`, `  '${ONE}\\n' +`, `  "${TWO}\\r\\n",`]],
    ['in a comment', [`+# ${BEGIN}`, `+# ${ONE}`, `+  // ${TWO}`]],
    ['with CRLF', [`${ONE}\r`, `${TWO}\r`, `${END}\r`]],
    ['below the fields of an encrypted key', [BEGIN, 'Proc-Type: 4,ENCRYPTED', 'DEK-Info: AES-128-CBC,00', '', ONE, TWO]],
  ])('base64 %s', (_, lines) => {
    expect(keyLinesOf(lines.join('\n')).sort()).toEqual([ONE, TWO].sort())
  })

  it('the short last line, and the checksum of a PGP block', () => {
    expect(keyLinesOf([LAST, END].join('\n'))).toEqual([LAST])
    expect(keyLinesOf([ONE, '=aB3d', ['-----END', 'PGP PRIVATE KEY BLOCK-----'].join(' ')].join('\n')).sort()).toEqual(['=aB3d', ONE].sort())
  })

  it.each([
    ['code between two checks', [`if (!text.startsWith('${BEGIN}')) {`, '  sha256OfTheKey', '} else {', '  sha256OfTheKey', `return text.endsWith('${END}')`]],
    ['the names of a list', [`  '${BEGIN}',`, '  keyBody2,', `  '${END}',`]],
    ['words', [BEGIN, 'yourKeyHere', END, BEGIN, 'REDACTED', END, BEGIN, '...', END]],
    ['base64 a line away from an END', [ONE, '', END]],
    ['base64 of no private key', [BEGIN.replace('PRIVATE KEY', 'CERTIFICATE'), ONE, END.replace('PRIVATE KEY', 'CERTIFICATE')]],
  ])('not %s', (_, lines) => {
    expect(keyLinesOf(lines.join('\n'))).toEqual([])
  })

  it('a long line anywhere in what Masking found to be a key, and nowhere else', () => {
    const text = [BEGIN, 'some words', LONG, 'some words', END].join('\n')
    expect(keyLinesOf(text, true)).toEqual([LONG])
    expect(keyLinesOf(text)).toEqual([])
  })
})
