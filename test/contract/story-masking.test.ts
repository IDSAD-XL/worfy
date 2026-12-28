// The Masking of the build of a Code story (worfy-polish ticket 563; ADR-0094, Amendment 2026-12-28), over the real maker,
// builder, masker and store and a real git repository. The model is a local stand-in that records each request and answers as
// the test says; nothing reaches a model or GitHub.
//
// - No hidden value is in a request, whatever part of the material has it, and the model gets no tool and no folder.
// - A bad placeholder never costs the story: the four cases, each with its test, and one repeat at most for a step.
// - A failure of Masking itself sends nothing.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoryInput } from '../../src/shared/ipc/stories'
import type { ReadMaskingSettings } from '../../src/shared/masking/unreadable'
import type { PrStoryAnswer, Story, StoryCodeStep } from '../../src/shared/stories/schema'
import type { Capabilities } from '../../src/shared/vendors/capabilities'
import type { OneShotOptions } from '../../src/main/vendors/one-shot'
import type { StoryMakerDeps } from '../../src/main/stories/by-button'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined } }))

const { StoryMaker } = await import('../../src/main/stories/by-button')
const { StoryBuilder } = await import('../../src/main/stories/one-shot')
const { maskStory } = await import('../../src/main/stories/build-masking')
const { FILES_MAX_CHARS } = await import('../../src/main/stories/masked-code')
const { readHiddenValues, readSavedStory, storiesPath } = await import('../../src/main/stories/store')

const WORD = 'Halcyon'
const EMAIL = 'anna@example.com'
const PASSWORD = ['Kq9x', '7Wz2pLm'].join('-')
const TOKEN = ['ghp', 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'].join('_')
const VALUES = [WORD, WORD.toLowerCase(), EMAIL, PASSWORD, TOKEN]
const ALL: ReadMaskingSettings = { level: 'allPersonal', mode: 'mask', ownWords: [WORD] }

const CLIENT = `src/${WORD}/client.ts`
const CLIENT_CODE = [`export const owner = '${EMAIL}'`, `const password = '${PASSWORD}'`, 'export function open(): string {', '  return `${owner}:${password}`', '}', ''].join('\n')
const PLAIN = 'src/cart.ts'
const PLAIN_CODE = ['export function total(prices: number[]): number {', '  return prices.reduce((sum, price) => sum + price, 0)', '}', ''].join('\n')

let base: string
let root: string
let dataDir: string
let head: string
let diff: string
let requests: { prompt: string; opts: OneShotOptions }[]
let activity: string[]
/** The answer to request `at`; a throw is a failure of the model. */
let model: (prompt: string, at: number) => unknown

const git = (...args: string[]): string => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: root, env, encoding: 'utf8' })
}
/** Commits `files` as the PR and reads its diff. */
function commit(files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  git('add', '-A')
  git('commit', '-q', '-m', 'the PR')
  head = git('rev-parse', 'HEAD').trim()
  diff = git('diff', 'HEAD~1', 'HEAD')
}

beforeEach(async () => {
  base = realpathSync.native(await mkdtemp(join(tmpdir(), 'worfy-story-masking-')))
  root = join(base, 'project')
  dataDir = join(base, 'data', 'p1')
  mkdirSync(root, { recursive: true })
  requests = []
  activity = []
  git('init', '-q', '-b', 'main')
  writeFileSync(join(root, 'README.md'), 'A shop.\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  commit({ [CLIENT]: CLIENT_CODE, [PLAIN]: PLAIN_CODE })
  model = () => answer([step()])
})
afterEach(async () => {
  await removeTestTree(base)
})

const step = (over: Partial<StoryCodeStep> = {}): StoryCodeStep => ({
  kind: 'code',
  title: 'The total is one sum',
  fragment: { path: PLAIN, startLine: 1, endLine: 3, keyLines: [2], code: PLAIN_CODE.trimEnd() },
  whatItDoes: 'adds the prices',
  whyHere: 'the receipt reads it',
  withoutIt: 'no total',
  requirement: '[What we do](../issues/04-cart-total.md#what-we-do)',
  risks: 'none known',
  ...over,
})
const answer = (steps: PrStoryAnswer['steps'], checkYourself: PrStoryAnswer['checkYourself'] = []): PrStoryAnswer => ({ steps, checkYourself })

const builder = (read: () => ReadMaskingSettings) =>
  new StoryBuilder({
    oneShot: () => (prompt, opts) => {
      requests.push({ prompt, opts })
      opts.onActivity?.('Thinking')
      return Promise.resolve().then(() => ({ text: '', structured: model(prompt, requests.length - 1) }))
    },
    capabilities: () => Promise.resolve({ oneShotToolFree: true, unsupported: {} } as unknown as Capabilities),
    runDir: () => join(base, 'run'),
    mask: (request, check) => maskStory(root, read, request, check),
  })

/** A Ticket's PR, with each of the hidden values somewhere in each part of its material. */
const maker = (read: () => ReadMaskingSettings, over: Partial<StoryMakerDeps> = {}, author = 'dev-me') =>
  new StoryMaker({
    builder: builder(read),
    capabilities: () => Promise.resolve({ oneShotToolFree: true, unsupported: {} } as unknown as Capabilities),
    project: () => ({ root, dataDir, vendor: 'claude' }),
    repos: () => Promise.resolve([{ slug: 'shop/demo-cart', folder: root, name: null }]),
    clones: () => Promise.resolve([null]),
    pr: () => Promise.resolve({ title: `Client of ${WORD}`, body: `Ask ${EMAIL}, password: ${PASSWORD}`, author, head, branch: `fix-${WORD}`, comments: [{ author: 'dev-me', body: `VERIFIED\n\n${TOKEN} is out of the log of ${WORD.toLowerCase()}` }] }),
    diff: () => Promise.resolve(diff),
    checkout: (repo) => Promise.resolve(repo.folder),
    viewer: () => Promise.resolve('dev-me'),
    account: () => Promise.resolve('dev-me'),
    language: () => Promise.resolve('en'),
    workflow: () => Promise.resolve({ tickets: [{ epic: 'demo-cart', num: 4, slug: 'client', title: 'Client', state: 'done', pr: 212 }] as never, epics: [] }),
    ticketFile: () => Promise.resolve({ file: `04-client-of-${WORD.toLowerCase()}.md`, text: `# Client\n\ntoken: ${TOKEN}\nOwner: ${EMAIL.toUpperCase()}` }),
    storyFile: () => Promise.reject(new Error('none')),
    spec: () => Promise.reject(new Error('none')),
    ...over,
  })

const PR = { kind: 'pr', repo: null, number: 212 } as const
const KEY = 'shop/demo-cart#212'
const make = async (read: () => ReadMaskingSettings = () => ALL, author?: string) => (await maker(read, {}, author).make({ storyId: 's1', projectId: 'p1', target: PR }, (text) => activity.push(text))).outcome
/** The steps of the story made. */
async function made(): Promise<StoryCodeStep[]> {
  const outcome = await make()
  if (outcome.status !== 'story') throw new Error(JSON.stringify(outcome))
  return (outcome.story as Extract<Story, { kind: 'pr' }>).steps as StoryCodeStep[]
}
/** The placeholder the request has where the value stood behind `before`. */
const seen = (prompt: string, before: string): string => {
  const at = prompt.indexOf(before)
  const [placeholder] = /^‹[A-Z_]+_\d+›/u.exec(prompt.slice(at + before.length)) ?? []
  if (at < 0 || placeholder === undefined) throw new Error(`no placeholder behind ${before}`)
  return placeholder
}
const expectClean = (): void => {
  for (const { prompt, opts } of requests) {
    for (const value of VALUES) expect(prompt.toLowerCase()).not.toContain(value.toLowerCase())
    expect(prompt).not.toContain(base)
    expect(JSON.stringify(opts.outputSchema)).not.toContain(WORD)
  }
}

describe('a story made with Masking on', () => {
  it('no hidden value goes to the model: the diff, a file and its name, the title, the PR text, the Ticket and its name, a verdict', async () => {
    commit({ [CLIENT]: `${CLIENT_CODE}// ${TOKEN}\n`, 'src/new.ts': `export const by = '${EMAIL}'\n` })
    await made()
    expect(requests).toHaveLength(1)
    const { prompt, opts } = requests[0]!
    expectClean()
    // Each part is there, masked.
    expect(prompt).toMatch(/"Client of ‹WORD_\d›"/u)
    expect(prompt).toMatch(/=== Diff ===\ndiff --git/u)
    expect(prompt).toMatch(/=== File src\/‹WORD_\d›\/client\.ts ===\n1\texport const owner = '‹EMAIL_\d›'\n2\tconst password = '‹PASSWORD_\d›'\n3\texport function open/u)
    expect(prompt).toContain('=== File src/new.ts ===')
    expect(prompt).toMatch(/=== PR ===\nClient of ‹WORD_\d›\n\nAsk ‹EMAIL_\d›/u)
    expect(prompt).toMatch(/=== Ticket 04-client-of-‹WORD_\d›\.md ===/u)
    expect(prompt).toMatch(/=== Review verdict 1 ===\nVERIFIED\n\n‹API_KEY_\d›/u)
    expect(prompt).toContain('Values written as ‹TYPE_N› were hidden by the person on purpose')
    // It reads nothing itself.
    expect(prompt).toContain('You cannot read files or run commands')
    expect(opts.readOnlyTools).toEqual([])
    expect(opts.readFolders).toEqual([opts.cwd])
    expect(opts.cwd).toBe(join(base, 'run'))
  })

  it('the person reads the real words, and with the story stay only the hidden values it has', async () => {
    model = (prompt) => {
      const [word, email] = [seen(prompt, '=== File src/'), seen(prompt, "1\texport const owner = '")]
      return answer([
        step({
          title: `The client of ${word}`,
          fragment: { path: `src/${word}/client.ts`, startLine: 1, endLine: 1, keyLines: [1], code: `export const owner = '${email}'` },
          whyHere: `${email} owns it`,
          requirement: `[What ${word} does](../issues/04.md#x)`,
        }),
      ])
    }
    const [only] = await made()
    expect(only).toMatchObject({ title: `The client of ${WORD}`, fragment: { path: CLIENT, code: `export const owner = '${EMAIL}'` }, whyHere: `${EMAIL} owns it`, requirement: `[What ${WORD} does](../issues/04.md#x)` })
    expect(readSavedStory(dataDir, KEY)?.story).toMatchObject({ steps: [only] })
    expect(readHiddenValues(dataDir, KEY).map(({ value }) => value).sort()).toEqual([WORD, EMAIL].sort())
    const file = readFileSync(storiesPath(dataDir), 'utf8')
    expect(file).not.toMatch(/‹[A-Z_]+_\d+›/u)
    for (const value of [PASSWORD, TOKEN]) expect(file).not.toContain(value)
  })

  it("a colleague's PR leaves none of its words among the hidden values kept", async () => {
    model = () => answer([step()])
    expect((await make(() => ALL, 'a-colleague')).status).toBe('story')
    expectClean()
    const file = readFileSync(storiesPath(dataDir), 'utf8')
    for (const value of VALUES) expect(file).not.toContain(value)
  })

  it('a text cut to the size of a request ends before the line that was cut: no half of a value goes', async () => {
    const cut = [...'x'.repeat(200)].map((_, at) => `line ${String(at)}`).join('\n')
    const { CUT_NOTE } = await import('../../src/main/stories/by-button')
    const input: StoryInput = { kind: 'pr', header: { title: 'Cart', epic: null, ticket: null, pr: 212, language: 'en', commit: head }, diff, prText: `${cut}\nAsk ${EMAIL.slice(0, 8)}${CUT_NOTE}`, ticket: null, verdicts: [] }
    await builder(() => ALL).build({ storyId: 's1', projectId: 'p1', folder: root, vendor: 'claude', input }, () => undefined)
    expect(requests[0]!.prompt).toContain('line 199')
    expect(requests[0]!.prompt).not.toContain(EMAIL.slice(0, 8))
  })

  it('files too many for a request are named and left out, the smaller ones given', async () => {
    commit({ [`src/${WORD}-big.ts`]: `// ${'a line of a large file\n// '.repeat(FILES_MAX_CHARS / 20)}` })
    git('reset', '--soft', 'HEAD~2')
    git('commit', '-q', '-m', 'one PR')
    head = git('rev-parse', 'HEAD').trim()
    diff = git('diff', 'HEAD~1', 'HEAD', '--', 'src/cart.ts', `src/${WORD}`) + git('diff', 'HEAD~1', 'HEAD', '--', `src/${WORD}-big.ts`).slice(0, 2_000)
    await made()
    expect(requests[0]!.prompt).toContain('=== File src/cart.ts ===')
    expect(requests[0]!.prompt).toMatch(/=== Files not given ===\nsrc\/‹WORD_\d›-big\.ts: the request has no room for it/u)
    expectClean()
  })

  it('a head that is not in the clone: the files are named as not given, and a wrong quote gives way to the lines of the diff', async () => {
    git('update-ref', 'refs/heads/main', 'HEAD~1')
    const absent = 'c'.repeat(40)
    head = absent
    model = () => answer([step({ fragment: { path: PLAIN, startLine: 2, endLine: 3, keyLines: [2], code: 'return ‹SECRET_77›' } })])
    const [only] = await made()
    expectClean()
    expect(requests[0]!.prompt).toContain(`${PLAIN}: its commit is not in the clone of this Machine`)
    expect(only!.fragment).toEqual({ path: PLAIN, startLine: 2, endLine: 3, keyLines: [2], code: PLAIN_CODE.split('\n').slice(1, 3).join('\n') })
  })
})

describe('a value the diff shows without what tells it', () => {
  const KEY_LINES = ['Zm9vYmFyQmF6UXV4', 'cGxhaW5UZXh0MDEy', 'Wm9yYmxheEhhbGN5', 'Qx7==']
  const PRIVATE_KEY = [['-----BEGIN', 'PRIVATE KEY-----'].join(' '), ...KEY_LINES, ['-----END', 'PRIVATE KEY-----'].join(' ')].join('\n')
  const lines = (name: string, count: number): string => Array.from({ length: count }, (_, at) => `export const ${name}${String(at)} = ${String(at)}\n`).join('')
  /** The request for the PR `diff` alone: nothing else in it names a value. */
  async function requestOf(settings: ReadMaskingSettings = { level: 'secrets', mode: 'mask', ownWords: [] }, over: Partial<Extract<StoryInput, { kind: 'pr' }>> = {}): Promise<string> {
    const input: StoryInput = { kind: 'pr', header: { title: 'Cart', epic: null, ticket: null, pr: 212, language: 'en', commit: head }, diff, prText: '', ticket: null, verdicts: [], ...over }
    const outcome = await builder(() => settings).build({ storyId: 's1', projectId: 'p1', folder: root, vendor: 'claude', input }, () => undefined)
    expect(outcome.status).toBe('story')
    return requests.at(-1)!.prompt
  }

  it('the lines of a private key whose BEGIN is not in the hunk, with CRLF in the file too', async () => {
    commit({ 'src/key.ts': `${PRIVATE_KEY}\nexport const a = 1\n`, 'src/crlf.ts': `${PRIVATE_KEY}\nexport const c = 1\n`.replaceAll('\n', '\r\n') })
    commit({ 'src/key.ts': `${PRIVATE_KEY}\nexport const a = 2\n`, 'src/crlf.ts': `${PRIVATE_KEY}\nexport const c = 2\n`.replaceAll('\n', '\r\n') })
    // git shows three lines before the change: two of the key and its END.
    expect(diff).toContain(KEY_LINES[2])
    const prompt = await requestOf()
    for (const line of KEY_LINES) expect(prompt).not.toContain(line)
    expect(prompt).toContain('+export const a = 2')
    expect(prompt).toContain(`\n ${PRIVATE_KEY.split('\n').at(-1)!}\n`)
  })

  /** The part of a diff that shows `code`, all of it context but for a new line at `added`. */
  const partOf = (code: readonly string[], added: 'above' | 'below'): string => {
    const context = code.map((line) => ` ${line}`)
    const hunk = added === 'above' ? ['+export const a = 1', ...context] : [...context, '+export const a = 1']
    return ['diff --git a/src/away.ts b/src/away.ts', '--- a/src/away.ts', '+++ b/src/away.ts', `@@ -9,${String(code.length)} +9,${String(code.length + 1)} @@`, ...hunk, ''].join('\n')
  }
  const [BEGIN, END] = [PRIVATE_KEY.split('\n')[0]!, PRIVATE_KEY.split('\n').at(-1)!]
  const ABSENT = { title: 'Cart', epic: null, ticket: null, pr: 212, language: 'en', commit: 'c'.repeat(40) } as const

  it.each([
    ['right above its END', [...KEY_LINES.slice(2), END], 'below'],
    ['right above its END, in quotes', [`  '${KEY_LINES[2]!}\\n' +`, `  '${KEY_LINES[3]!}\\n' +`, `  '${END}',`], 'below'],
    ['right below its BEGIN', [BEGIN, ...KEY_LINES.slice(0, 2)], 'above'],
  ] as const)('the lines of a key %s, of a head that is not in the clone', async (_, code, added) => {
    const prompt = await requestOf(undefined, { header: ABSENT, diff: partOf(code, added) })
    for (const line of KEY_LINES) expect(prompt).not.toContain(line)
    expect(prompt).toContain('+export const a = 1')
  })

  it('a value the file has in the clone, when the head is not there: looked for only, and the file does not go', async () => {
    commit({ 'src/away.ts': `${PRIVATE_KEY}\nexport const password = '${PASSWORD}'\nexport const mark = 'only here'\n` })
    const prompt = await requestOf(undefined, { header: ABSENT, diff: partOf([...KEY_LINES.slice(1, 3), `open('${PASSWORD}')`], 'below') })
    for (const value of [...KEY_LINES, PASSWORD]) expect(prompt).not.toContain(value)
    expect(prompt).not.toContain('only here')
    expect(prompt).toContain('src/away.ts: its commit is not in the clone of this Machine')
  })

  it('the code between a BEGIN and an END that stand in quotes stays readable elsewhere', async () => {
    const check = [`  if (!text.startsWith('${BEGIN}')) {`, '    return null', '  } else {', '    sha256OfTheKey', '  }', `  return text.endsWith('${END}')`]
    const other = ['  if (a) {', '    return null', '  } else {', '    sha256OfTheKey', '  }']
    commit({ 'src/check.ts': `${check.join('\n')}\n`, 'src/other.ts': `${other.join('\n')}\n` })
    const prompt = await requestOf()
    expect(prompt).toContain(`${other.map((line) => `+${line}`).join('\n')}\n`)
    // The code right above an END in quotes is code too.
    expect(await requestOf(undefined, { header: ABSENT, diff: partOf(check.slice(1), 'below') })).toContain(`${check.slice(1).map((line) => ` ${line}`).join('\n')}\n`)
  })

  it('what only stands behind a password in a file is hidden behind that password alone, and a word that was a key too is hidden', async () => {
    const word = 'winter-gate'
    const config = (last: number): string => `DB_PASSWORD=${PASSWORD}|production\ncurl -u bob:${word} https://shop.example.com\nAPI_KEY=${word}\n${lines('row', FILES_MAX_CHARS / 20)}last=${String(last)}\n`
    commit({ 'run.sh': config(1) })
    commit({ 'run.sh': config(2), 'src/log.ts': `stage('main|production', '${word}')\n` })
    const prompt = await requestOf()
    expect(prompt).toMatch(/\+stage\('main\|production', '‹[A-Z_]+_\d›'\)/u)
    expect(prompt).not.toContain(PASSWORD)
  })

  it.each([
    ['too much for Masking', () => ({ 'data/people.txt': Array.from({ length: 2_100 }, (_, at) => `password${String(at)}: Wz${String(at)}-9pLmQ`).join('\n') }), 0],
    ['without room in the request', () => ({}), FILES_MAX_CHARS / 20],
  ])('a password that only a file names which is %s', async (_, more, size) => {
    const config = (last: number): string => `export const password = '${PASSWORD}'\n${lines('row', 40 + size)}export const last = ${String(last)}\n`
    commit({ 'src/config.ts': config(1), ...Object.fromEntries(Object.entries(more()).map(([path, text]) => [path, `${text}\n`])) })
    commit({ 'src/config.ts': config(2), 'src/log.ts': `open('${PASSWORD}')\n`, ...Object.fromEntries(Object.entries(more()).map(([path, text]) => [path, `${text}\nend\n`])) })
    expect(diff).toContain(PASSWORD)
    expect(diff).not.toContain('password =')
    const prompt = await requestOf()
    expect(prompt).toMatch(/=== Files not given ===[^=]*src\/config\.ts/u)
    expect(prompt).toMatch(/\+open\('‹[A-Z]+_\d+›'\)/u)
    expect(prompt).not.toContain(PASSWORD)
  }, ms(60_000))

  it('an own word in the name of a file that git writes as bytes', async () => {
    const word = 'Caf\u00e9land'
    commit({ [`src/${word}.ts`]: 'export const x = 1\n' })
    expect(diff).toContain('Caf\\303\\251land')
    const prompt = await requestOf({ ...ALL, ownWords: [word] })
    expect(prompt).not.toMatch(/Caf|\\303/u)
    expect(prompt).toMatch(/^\+\+\+ b\/src\/‹WORD_\d›\.ts$/mu)
  })

  it('a value git cut behind the second @@ of a hunk', async () => {
    const cutDiff = `diff --git a/a.env b/a.env\n--- a/a.env\n+++ b/a.env\n@@ -10,1 +10,1 @@ DATABASE_URL=postgres://user:${PASSWORD}\n-a\n+b\n`
    const prompt = await requestOf(undefined, { diff: cutDiff })
    expect(prompt).not.toContain(PASSWORD.slice(0, 6))
    expect(prompt).toContain('\n@@ -10,1 +10,1 @@\n-a\n+b\n')
  })

  it('an own word of two words over a line break, and one in the name of the Epic', async () => {
    commit({ 'docs/place.md': 'one\nblue\nharbor two\n' })
    const prompt = await requestOf({ ...ALL, ownWords: ['Blue Harbor', WORD] }, { header: { title: 'Cart', epic: `${WORD}-cart`, ticket: '04', pr: 212, language: 'en', commit: head } })
    expect(prompt).not.toMatch(/harbor/iu)
    expect(prompt).not.toContain(WORD)
    expect(prompt).toMatch(/Ticket 04 of the Epic ‹WORD_\d›-cart/u)
  })

  it('a material as large as a request leaves no room for the files, one a little smaller leaves some', async () => {
    const { REQUEST_MAX_CHARS } = await import('../../src/main/stories/request-masking')
    const text = lines('row', 20_000)
    const full = await requestOf(undefined, { prText: text.slice(0, REQUEST_MAX_CHARS) })
    expect(full).not.toContain('=== File ')
    expect(full).toContain(`${PLAIN}: the request has no room for it`)
    expect(await requestOf(undefined, { prText: text.slice(0, REQUEST_MAX_CHARS - diff.length - 200) })).toContain(`=== File ${PLAIN} ===`)
  })
})

describe('a quote is compared with the code', () => {
  const TWICE = ['export function a(): number {', '  return 1', '}', 'export function b(): number {', '\treturn 2', '}', ''].join('\n')
  beforeEach(() => {
    commit({ 'src/twice.ts': TWICE })
  })
  const quote = async (fragment: Partial<StoryCodeStep['fragment']>) => {
    model = () => answer([step({ fragment: { path: 'src/twice.ts', startLine: 1, endLine: 2, keyLines: [2], code: '', ...fragment } })])
    return (await made())[0]!.fragment
  }
  const B = { path: 'src/twice.ts', startLine: 4, endLine: 5, keyLines: [5], code: 'export function b(): number {\n\treturn 2' }

  it.each([
    ['spaces at the ends of its lines', 'export function b(): number {  \n\treturn 2 '],
    ['spaces for a tab', 'export function b(): number {\n  return 2'],
    ['the numbers the request gave the lines', '4\texport function b(): number {\n5\t\treturn 2'],
    ['an empty line at its end', 'export function b(): number {\n\treturn 2\n'],
  ])('one with %s and wrong numbers is found where it stands', async (_, code) => {
    expect(await quote({ code })).toEqual(B)
  })

  it.each(['src/twice.ts', 'src/none.ts'])('one of %s that had no placeholder and stands nowhere is left as the model wrote it', async (path) => {
    const other = { path, startLine: 1, endLine: 2, keyLines: [2], code: 'export function c(): number {\n  return 3' }
    expect(await quote(other)).toEqual(other)
  })

  it('one of a line that is a hidden value and nothing else is not taken for it', async () => {
    commit({ 'src/list.ts': `export const list = [\n  '${EMAIL}',\n]\n` })
    const invented = { path: 'src/list.ts', startLine: 2, endLine: 2, keyLines: [2], code: "  'nobody'," }
    expect(await quote(invented)).toEqual(invented)
  })

  it.each(['src/shop.ts', 'src//shop.ts'])('one of %s, a path that lost its placeholder, is in the one file whose path is so without the value', async (path) => {
    commit({ [`src/${WORD}/shop.ts`]: TWICE, 'src/other.ts': TWICE })
    expect(await quote({ path, startLine: 9, endLine: 9, keyLines: [9], code: 'export function b(): number {' })).toEqual({ path: `src/${WORD}/shop.ts`, startLine: 4, endLine: 4, keyLines: [4], code: 'export function b(): number {' })
  })

  it('one with a placeholder of nothing whose range goes past the end of the file has the lines there are', async () => {
    expect(await quote({ startLine: 5, endLine: 9, keyLines: [5, 9], code: '‹SECRET_77›' })).toEqual({ path: 'src/twice.ts', startLine: 5, endLine: 6, keyLines: [5], code: '\treturn 2\n}' })
  })

  it('without the file, lines the diff has a gap in are not told as the code', async () => {
    head = 'c'.repeat(40)
    diff = ['diff --git a/src/far.ts b/src/far.ts', '--- a/src/far.ts', '+++ b/src/far.ts', '@@ -1 +1 @@', '-a', '+first', '@@ -3 +3 @@', '-b', '+third', ''].join('\n')
    const at = { path: 'src/far.ts', startLine: 1, endLine: 3, keyLines: [1] }
    model = () => answer([step({ fragment: { ...at, code: 'first ‹SECRET_77›' } }), step({ fragment: { ...at, startLine: 1, endLine: 1, code: 'third' } })])
    const [gap, found] = await made()
    expect(gap!.fragment).toEqual({ ...at, code: 'first …' })
    expect(found!.fragment).toEqual({ path: 'src/far.ts', startLine: 3, endLine: 3, keyLines: [3], code: 'third' })
  })
})

describe('a bad placeholder does not cost the story', () => {
  it('1. a plain word that Masking hid is back in the text and in the code', async () => {
    const own: ReadMaskingSettings = { ...ALL, ownWords: ['total'] }
    model = (prompt) => {
      const word = seen(prompt, '1\texport function ')
      return answer([step({ fragment: { path: PLAIN, startLine: 1, endLine: 1, keyLines: [1], code: `export function ${word}(prices: number[]): number {` }, whatItDoes: `the ${word} of the prices` })])
    }
    const outcome = await make(() => own)
    expect(requests[0]!.prompt).not.toContain('function total')
    expect(outcome).toMatchObject({ status: 'story', story: { steps: [{ fragment: { code: PLAIN_CODE.split('\n')[0] }, whatItDoes: 'the total of the prices' }] } })
    expect(requests).toHaveLength(1)
  })

  it.each([
    ['damaged', (email: string) => `export const owner = '${email.replace('‹', '<').replace('›', '>')}'`],
    ['lost', () => "export const owner = ''"],
    ['made up', () => "export const owner = '‹EMAIL_77›'"],
  ])('2. a quote with a placeholder that is %s is the line of the file by its number', async (_, code) => {
    model = (prompt) => {
      const [word, email] = [seen(prompt, '=== File src/'), seen(prompt, "1\texport const owner = '")]
      return answer([step({ fragment: { path: `src/${word}/client.ts`, startLine: 1, endLine: 1, keyLines: [1], code: code(email) } })])
    }
    const [only] = await made()
    expect(only!.fragment).toEqual({ path: CLIENT, startLine: 1, endLine: 1, keyLines: [1], code: `export const owner = '${EMAIL}'` })
    expect(requests).toHaveLength(1)
  })

  it('2. a quote whose path has a placeholder of nothing finds its file by the rest of the path', async () => {
    model = () => answer([step({ fragment: { path: 'src/‹WORD_77›/client.ts', startLine: 3, endLine: 3, keyLines: [3], code: 'export function open(): string {' } })])
    expect((await made())[0]!.fragment).toMatchObject({ path: CLIENT, startLine: 3, code: 'export function open(): string {' })
  })

  it('3. an explanation with a placeholder of nothing: one more request, for that step alone, and its texts are taken', async () => {
    model = (prompt, at) => {
      if (at > 0) return { title: 'Again', whatItDoes: `opens it for ${seen(prompt, "1\texport const owner = '")}`, whyHere: 'the owner is here', withoutIt: 'nothing opens', requirement: '[Again](../issues/04.md)', risks: 'none' }
      const word = seen(prompt, '=== File src/')
      return answer([step({ title: 'The other step' }), step({ fragment: { path: `src/${word}/client.ts`, startLine: 1, endLine: 2, keyLines: [1], code: 'export ‹SECRET_78›' }, whyHere: 'it is for ‹SECRET_77›' })])
    }
    const [first, second] = await made()
    expect(requests).toHaveLength(2)
    expectClean()
    const again = requests[1]!
    expect(again.prompt).toContain('The texts of step 2')
    expect(again.prompt).toContain('it is for ‹SECRET_77›')
    expect(again.prompt).not.toContain('The other step')
    expect(again.prompt).not.toContain('=== Diff ===')
    expect(again.opts.readOnlyTools).toEqual([])
    expect(again.opts.readFolders).toEqual([again.opts.cwd])
    expect(activity).toContain('Asking again about step 2')
    expect(first).toEqual(step({ title: 'The other step' }))
    expect(second).toMatchObject({ title: 'Again', whatItDoes: `opens it for ${EMAIL}`, whyHere: 'the owner is here', fragment: { path: CLIENT, code: CLIENT_CODE.split('\n').slice(0, 2).join('\n') } })
  })

  it.each([
    ['has one again', () => ({ title: 'T', whatItDoes: 'x', whyHere: '‹SECRET_88›', withoutIt: 'x', requirement: 'not recorded', risks: 'x' })],
    ['does not fit', () => 'no object'],
    ['fails', () => {
      throw new Error('overloaded')
    }],
  ])('4. the one repeat %s: the step keeps its code, says "not recorded", and the rest of the story stays', async (_, again) => {
    model = (_prompt, at) => (at > 0 ? again() : answer([step({ whyHere: 'for ‹SECRET_77›' }), step({ title: 'The other step' })]))
    const [first, second] = await made()
    expect(requests).toHaveLength(2)
    expect(first).toEqual(step({ whatItDoes: 'not recorded', whyHere: 'not recorded', withoutIt: 'not recorded', risks: 'not recorded' }))
    expect(second).toEqual(step({ title: 'The other step' }))
    expect(JSON.stringify(readSavedStory(dataDir, KEY))).not.toContain('‹')
  })

  it('a title, a Requirement and a question of "Check yourself" with a placeholder of nothing do not reach the person', async () => {
    model = (_prompt, at) => {
      if (at > 0) throw new Error('overloaded')
      return answer(
        [step({ title: 'For ‹WORD_77›', requirement: '[x](../issues/‹WORD_77›.md)' }), { kind: 'frame', frame: 'checked', text: 'by ‹NAME_77›', requirement: null, fragments: [] }],
        [
          { question: 'Who is ‹NAME_77›?', answer: 'nobody', lines: ['src/cart.ts:1'] },
          { question: 'What is it?', answer: 'a sum', lines: ['src/cart.ts:2'] },
        ],
      )
    }
    const outcome = await make()
    expect(outcome).toMatchObject({
      status: 'story',
      story: { steps: [{ title: 'src/cart.ts:1-3', requirement: 'not recorded' }, { text: 'not recorded' }], checkYourself: [{ question: 'What is it?' }] },
    })
    // One repeat for each of the two steps, no more.
    expect(requests).toHaveLength(3)
    expect(JSON.stringify(outcome)).not.toContain('‹')
  })

  it("a placeholder the material itself has, in a test of Masking say, is the person's own text: it stays, and gets no value", async () => {
    commit({ 'test/masking.test.ts': "expect(masked).toBe('‹EMAIL_1›')\n" })
    model = () => answer([step({ fragment: { path: 'test/masking.test.ts', startLine: 1, endLine: 1, keyLines: [1], code: "expect(masked).toBe('‹EMAIL_1›')" }, whyHere: 'it shows ‹EMAIL_1›' })])
    expect((await made())[0]).toMatchObject({ fragment: { code: "expect(masked).toBe('‹EMAIL_1›')" }, whyHere: 'it shows ‹EMAIL_1›' })
    expect(requests).toHaveLength(1)
    expectClean()
  })

  it('Stop during the repeat stops the build: nothing is kept', async () => {
    const making = maker(() => ALL)
    model = (_prompt, at) => {
      if (at === 1) expect(making.stop('s1')).toBe(true)
      return answer([step({ whyHere: 'for ‹SECRET_77›' }), step({ whyHere: 'for ‹SECRET_78›' })])
    }
    expect((await making.make({ storyId: 's1', projectId: 'p1', target: PR }, () => undefined)).outcome).toEqual({ status: 'stopped' })
    // The second step does not ask any more.
    expect(requests).toHaveLength(2)
    expect(existsSync(storiesPath(dataDir))).toBe(false)
  })
})

describe('Masking itself fails, or is off', () => {
  it('settings that cannot be read, or lost own words: no request, the reason, nothing kept', async () => {
    const outcome = await make(() => {
      throw new Error('settings.json was damaged')
    })
    expect(outcome.status === 'failed' && outcome.reason).toContain('settings.json was damaged')
    const lost = await make(() => ({ ...ALL, ownWords: [], ownWordsLost: 'the own words are lost' }))
    expect(lost.status === 'failed' && lost.reason).toContain('the own words are lost')
    expect(requests).toEqual([])
    expect(existsSync(storiesPath(dataDir))).toBe(false)
  })

  it('more values than Masking takes: no request, and the reason names the text; too many in the files alone: the story goes without them', async () => {
    const many = Array.from({ length: 2_100 }, (_, at) => `user${String(at)}@example.com`).join('\n')
    commit({ 'data/people.txt': `${many}\n` })
    const whole = await make()
    expect(whole.status === 'failed' && whole.reason).toMatch(/Masking .* the diff of the PR/u)
    expect(requests).toEqual([])
    // Only one line of the file is in the diff now.
    commit({ 'data/people.txt': `${many}\nlast@example.com\n` })
    expect((await make()).status).toBe('story')
    expect(requests[0]!.prompt).toContain('data/people.txt: too much for Masking')
    expect(requests[0]!.prompt).not.toContain('@example.com')
  }, ms(60_000))

  it.each([
    ['off', { ...ALL, level: 'off' as const }],
    ['on «Detect only»', { ...ALL, mode: 'detect' as const }],
  ])('%s: the request is the one without Masking, and the model reads the checkout', async (_, settings) => {
    model = () => answer([step({ whyHere: 'a text with ‹SECRET_77›' })])
    const outcome = await make(() => settings)
    expect(outcome).toMatchObject({ status: 'story', story: { steps: [{ whyHere: 'a text with ‹SECRET_77›' }] } })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.opts).toMatchObject({ readFolders: [root], readOnlyTools: ['Read', 'Glob', 'Grep'] })
    expect(requests[0]!.prompt).toContain(`The repository is the folder ${root}.`)
    expect(requests[0]!.prompt).toContain(EMAIL)
    expect(readHiddenValues(dataDir, KEY)).toEqual([])
  })
})

describe('the story of an Epic with Masking on', () => {
  const input = (): StoryInput => ({ kind: 'epic', header: { epic: `${WORD}-cart`, language: 'en' }, spec: `# Cart\n\nAsk ${EMAIL}`, chapters: [`PR #212, head ${head}\n\ntoken: ${TOKEN}`, `Ticket 05 is not ready: ${PASSWORD} password: ${PASSWORD}`], verdicts: [`VERIFIED for ${WORD}`] })
  const epic = (over: object = {}) => ({
    start: { text: 'It was slow', requirement: '[Goal](spec.md)' },
    chapters: [{ ready: true, pr: 212, ticket: '04', title: 'Cart', head, steps: [step({ fragment: { path: PLAIN, startLine: 2, endLine: 2, keyLines: [2], code: 'wrong ‹SECRET_79›' } })], why: null }],
    seams: { text: 'one hands over', handoffs: [{ from: '04', to: '05', what: 'the total', done: true, why: null }] },
    summary: 'A cart',
    check: 'By tests',
    checkYourself: [],
    ...over,
  })
  const build = () => builder(() => ALL).build({ storyId: 's1', projectId: 'p1', folder: root, vendor: 'claude', input: input() }, () => undefined)

  it('hides the values in the name, the spec, the chapters and the verdicts; a quote is checked at the head of its chapter', async () => {
    model = () => epic()
    const outcome = await build()
    expectClean()
    expect(requests[0]!.opts.readOnlyTools).toEqual([])
    // The head of a chapter is no secret: its story names it.
    expect(requests[0]!.prompt).toContain(`head ${head}`)
    expect(outcome).toMatchObject({ status: 'story', story: { header: { epic: `${WORD}-cart` }, chapters: [{ steps: [{ fragment: { code: PLAIN_CODE.split('\n')[1] } }] }] } })
  })

  it('the head of a chapter goes as it is with Identifiers hidden: the answer has to repeat it', async () => {
    model = () => epic()
    const chapter = `Ticket 04 \u2014 Cart of ${WORD}\nReady: yes\nPR: #212\nHead: ${head}\nThe Code story of its PR (stories/04.md):\nbuilt from ${'d'.repeat(20)}${'7'.repeat(20)}`
    const settings: ReadMaskingSettings = { level: 'off', categories: { identifiers: true, ownWords: true }, mode: 'mask', ownWords: [WORD] }
    const outcome = await builder(() => settings).build({ storyId: 's1', projectId: 'p1', folder: root, vendor: 'claude', input: { ...input(), chapters: [chapter] } as StoryInput }, () => undefined)
    expect(outcome.status).toBe('story')
    const { prompt } = requests[0]!
    expect(prompt).toMatch(new RegExp(`Ticket 04 \u2014 Cart of ‹WORD_\\d›\nReady: yes\nPR: #212\nHead: ${head}\n`, 'u'))
    expect(prompt).toMatch(/built from ‹HEX_\d›/u)
  })

  it('a placeholder of nothing in each of its parts: one repeat for each, then "not recorded"', async () => {
    const bad = 'x ‹SECRET_77›'
    model = (_prompt, at) => (at > 0 ? {} : epic({ start: { text: bad, requirement: '[Goal](spec.md)' }, seams: { text: bad, handoffs: [{ from: '04', to: '05', what: bad, done: false, why: bad }] }, summary: bad, check: bad, chapters: [{ ...epic().chapters[0]!, title: bad }] }))
    const outcome = await build()
    expect(outcome).toMatchObject({
      status: 'story',
      story: { start: { text: 'not recorded', requirement: '[Goal](spec.md)' }, seams: { text: 'not recorded', handoffs: [{ what: 'not recorded', why: 'not recorded' }] }, summary: 'not recorded', check: 'not recorded', chapters: [{ title: 'x …' }] },
    })
    // The start, the seams, the handoff, the summary and the check.
    expect(requests).toHaveLength(6)
  })
})
