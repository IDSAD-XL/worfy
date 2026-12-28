// The parts of the Masking of a Code story that are plain text work (worfy-polish ticket 563): the files of a diff and the
// numbers of their new lines (src/main/stories/masked-code.ts), and the way back of a placeholder (src/main/stories/hidden.ts).
import { describe, expect, it } from 'vitest'
import { opener } from '../../src/main/stories/hidden'
import { chosenFiles, diffFiles, excerpt, FILES_MAX_CHARS, filesAt, numbered, readableDiff, sidesOf } from '../../src/main/stories/masked-code'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

describe('the files of a diff', () => {
  it('gives the new path and the new lines by their numbers, whatever the lines look like', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,4 @@ function x',
      ' one',
      '--- a line that was removed and reads like a header',
      '+++ b/not-a-file.ts',
      '+@@ -1 +1 @@\r',
      ' three',
      '\\ No newline at end of file',
      '@@ -10 +20 @@',
      '-old',
      '+new',
      'diff --git a/gone.ts b/gone.ts',
      '--- a/gone.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-gone',
      'diff --git "a/docs/caf\\303\\251 \\"x\\".md" "b/docs/caf\\303\\251 \\"x\\".md"',
      '--- /dev/null',
      '+++ "b/docs/caf\\303\\251 \\"x\\".md"',
      '@@ -0,0 +1 @@',
      '+text',
      'diff --git a/pic.png b/pic.png',
      'Binary files a/pic.png and b/pic.png differ',
      '',
    ].join('\n')
    expect(diffFiles(diff).map(({ path, lines }) => [path, [...lines]])).toEqual([
      ['src/a.ts', [[1, 'one'], [2, '++ b/not-a-file.ts'], [3, '@@ -1 +1 @@'], [4, 'three'], [20, 'new']]],
      ['docs/caf\u00e9 "x".md', [[1, 'text']]],
    ])
    expect(diffFiles('')).toEqual([])
  })

  it('asks git for no path out of the repository', async () => {
    expect(await filesAt('/nowhere', 'a'.repeat(40), ['../secret', '/etc/hosts', ''], () => Promise.reject(new Error('asked')))).toEqual(new Map())
    expect(await filesAt('/nowhere', 'a'.repeat(40), ['src/a.ts'], () => Promise.reject(new Error('no commit')))).toBeNull()
  })

  it('asks git for many long paths in parts a command line takes', async () => {
    const paths = Array.from({ length: 400 }, (_, at) => `src/${'long/'.repeat(24)}${String(at)}.ts`)
    const asked: string[][] = []
    const git = (_folder: string, args: readonly string[]): Promise<string> => {
      if (args[0] === 'rev-parse') return Promise.resolve('/shop\n')
      const mine = args.slice(args.indexOf('--') + 1)
      asked.push(mine)
      return Promise.resolve(mine.map((path) => `100644 blob ${path}\t${path}\0`).join(''))
    }
    const cat = (_top: string, input: string): Promise<Buffer> => Promise.resolve(Buffer.concat(input.trimEnd().split('\n').map((path) => Buffer.from(`${'a'.repeat(40)} blob ${String(path.length)}\n${path}\n`))))
    const files = await filesAt('/shop', 'a'.repeat(40), paths, git, cat)
    expect([...(files ?? [])]).toEqual(paths.map((path) => [path, path]))
    expect(asked.flat()).toEqual(paths)
    expect(asked.length).toBeGreaterThan(1)
    for (const part of asked) expect(part.join(' ').length).toBeLessThan(20_000)
  })

  it('opens the names in the headers, cuts the heads of the hunks, and leaves the code as it is', () => {
    const code = ['@@ -1,2 +1,2 @@ const a = "x', ' see "a\\tb" here', '-@@ -1 +1 @@ old', '+"\\303\\251"']
    const header = (name: string) => [`diff --git ${name === '' ? '"a/\\303\\251.ts" "b/\\303\\251.ts"' : `a/${name} b/${name}`}`, 'rename to x']
    expect(readableDiff([...header(''), ...code].join('\n'))).toBe([...header('\u00e9.ts'), '@@ -1,2 +1,2 @@', ...code.slice(1)].join('\n'))
    expect(sidesOf([...header(''), ...code].join('\n'))).toEqual(['see "a\\tb" here\n"\\303\\251"', 'see "a\\tb" here\n@@ -1 +1 @@ old'])
    expect(sidesOf('')).toEqual([])
  })

  it('gives the file asked for room before all others', () => {
    const texts = new Map([['src/a.ts', 'a'.repeat(30)], ['docs/asked.md', 'b'.repeat(80)]])
    expect(chosenFiles([...texts.keys()], texts, { room: 100, first: 'docs/asked.md' }).files.map(({ path }) => path)).toEqual(['docs/asked.md'])
    expect(chosenFiles([...texts.keys()], texts, { room: -5 }).files).toEqual([])
  })

  it('takes the smaller files first, in the order of the diff, and says of each other one why not', () => {
    const texts = new Map([['big', 'x'.repeat(FILES_MAX_CHARS)], ['a', 'aa'], ['b', 'b']])
    expect(chosenFiles(['big', 'b', 'a', 'gone', 'a'], texts)).toEqual({
      files: [{ path: 'b', text: 'b' }, { path: 'a', text: 'aa' }],
      left: [{ path: 'big', why: 'the request has no room for it' }, { path: 'gone', why: 'not a text file of this commit' }],
    })
    expect(chosenFiles(['a'], null)).toEqual({ files: [], left: [{ path: 'a', why: 'its commit is not in the clone of this Machine' }] })
  })

  it('takes the code first, then its tests, then docs, whatever their size', () => {
    const quarter = (more: number): string => 'x'.repeat(FILES_MAX_CHARS / 4 + more)
    const texts = new Map([['docs/shop.md', quarter(0)], ['src/cart.test.ts', quarter(1)], ['test/shop.ts', quarter(2)], ['src/cart.ts', quarter(3)], ['src/latest.ts', quarter(4)]])
    const { files, left } = chosenFiles([...texts.keys()], texts)
    expect(files.map(({ path }) => path)).toEqual(['src/cart.test.ts', 'src/cart.ts', 'src/latest.ts'])
    expect(left.map(({ path }) => path)).toEqual(['docs/shop.md', 'test/shop.ts'])
    // A file too large for the room leaves it to the rest.
    expect(chosenFiles(['src/big.ts', 'docs/a.md'], new Map([['src/big.ts', 'x'.repeat(FILES_MAX_CHARS + 1)], ['docs/a.md', 'a']])).files.map(({ path }) => path)).toEqual(['docs/a.md'])
  })

  it('numbers the lines as in the real file when a hidden value takes several', () => {
    const text = numbered('a\r\nkey = ‹PRIVATE_KEY_1›\nb\n', (placeholder) => (placeholder === '‹PRIVATE_KEY_1›' ? 'one\ntwo\nthree' : undefined))
    expect(text).toBe('1\ta\n2\tkey = ‹PRIVATE_KEY_1›\n5\tb')
    expect(excerpt(text, 9, 9)).toBe('5\tb')
  })
})

describe('the way back of a placeholder', () => {
  const table = new PlaceholderTable()
  table.placeholderFor('EMAIL', 'anna@example.com')
  table.placeholderFor('API_KEY', 'a-key')
  const open = opener(table, ['a fixture has ‹TOKEN_7› in it'])

  it.each([
    ['by ‹EMAIL_1›', 'by anna@example.com'],
    ['by <EMAIL_1>', 'by anna@example.com'],
    ['by ‹email 1›', 'by anna@example.com'],
    ['by ‹EMAIL_1', 'by anna@example.com'],
    ['by EMAIL_1›', 'by anna@example.com'],
    ['by EMAIL_1.', 'by anna@example.com.'],
    ['by ‹EMAIL\\_1›', 'by anna@example.com'],
    ['‹API_KEY_1›', 'a-key'],
    ['[API_KEY_1](a.md)', '[a-key](a.md)'],
  ])('%s is %s', (text, opened) => {
    expect(open(text)).toEqual({ text: opened, strange: false })
  })

  it('one that names no value is strange, one of the material is not, and a name of code is a name', () => {
    expect(open('by ‹EMAIL_9›', '…')).toEqual({ text: 'by …', strange: true })
    expect(open('by ‹THING_1›')).toEqual({ text: 'by ‹THING_1›', strange: true })
    expect(open('see ‹TOKEN_7›')).toEqual({ text: 'see ‹TOKEN_7›', strange: false })
    // A constant of the material in other brackets, and a path of menus.
    const material = opener(table, ['const EMAIL_1 = 1'])
    for (const text of ['set <EMAIL_1> or [EMAIL_1]', 'Settings \u203a Email 1 \u203a Edit', 'word 12 \u203a']) expect(material(text)).toEqual({ text, strange: false })
    expect(open('const EMAIL_9 = MY_EMAIL_1')).toEqual({ text: 'const EMAIL_9 = MY_EMAIL_1', strange: false })
  })
})
