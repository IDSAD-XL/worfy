// harness/lib/ticket-trail.cjs (worfy-harness-guarantees ticket 04): the one reader of a ticket's trail — the section
// tickets.trail_section of the ticket file that names the files the ticket may edit. bin/land reads it for a PR's
// verification paths, and the guard hook of ticket 03 is to read it the same way, at the tip of the base branch.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

import { removeTestTree } from '../remove'

type Ticket = { epic: string; nn: string; path?: string | null }
type Tickets = { branch?: string | null; path?: string | null; root?: string | null; trail_section?: string | null }
type Read = { ticket: Ticket | null; trail: string[] | null; reason: string | null; unread?: boolean }
type TicketTrail = {
  ticketOfBranch: (branch: string, template: string | null | undefined) => Ticket | null
  ticketPattern: (template: string, epic: string, nn: string) => string | null
  trailPaths: (text: string, heading: string) => string[] | null
  namedByTrail: (file: string, trail: readonly string[] | null, options?: { platform?: string; root?: string }) => boolean
  readTrail: (input: { repo: string; ref: string; branch: string; tickets: Tickets; git?: string; folder?: string | null }) => Read
  trailAdded: (input: { repo: string; ref: string; file: string; heading: string; entries: string[]; git?: string }) => { added: Record<string, string>; reason: string | null }
}

const tt = createRequire(import.meta.url)('../../harness/lib/ticket-trail.cjs') as TicketTrail

const HEADING = '## Где в коде'
const TICKET = [
  '# 04: land',
  '',
  'Status: open',
  '',
  '## Что строить',
  '',
  '- `harness/bin/not-in-the-trail` is named outside the trail',
  '',
  HEADING,
  '',
  '- `harness/bin/land` — шапка `:1-58`, `PR_FIELDS` `:356`, `ready()` `:755-764`, разбор (новый `--check`)',
  '- `harness/lib/verification-paths.cjs` — or `harness/lib/ticket-trail.cjs`',
  '- `.github\\workflows\\ci.yml` written on Windows, `test/quarantine/**`, the folder `docs/features/`',
  '- `harness/skills/epic-wave/SKILL.md:922` and `land --check <N>`',
  '- Только читать: `harness/bin/profile`, `harness/profiles/README.md`',
  '  and on the next line of the item `harness/hooks/hooks.json`',
  '- Read only (Linked machine): `src/read-only.ts`',
  '- **Read-only:** `src/read-only-bold.ts`',
  '- `src/after-the-read-only-items.ts`',
  '',
  '```text',
  '## Not a heading inside a code block',
  '`inside/the/code-block.ts`',
  '```',
  '',
  '### A subsection stays in the trail',
  '',
  '- `harness/bin/tests/land.test.sh`',
  '',
  '## Test-ы',
  '',
  '- `test/unit/after-the-trail.test.ts`',
].join('\n')

describe('ticketOfBranch', () => {
  it('reads the epic and the number by the template of the profile', () => {
    expect(tt.ticketOfBranch('worfy-harness-guarantees/04', '<epic>/<NN>')).toEqual({ epic: 'worfy-harness-guarantees', nn: '04' })
    expect(tt.ticketOfBranch('pay-flow/07-retry', '<epic>/<NN>-<slug>')).toEqual({ epic: 'pay-flow', nn: '07' })
  })

  it('gives no ticket for a branch off the template, or with no template', () => {
    expect(tt.ticketOfBranch('fix-ci-by-hand', '<epic>/<NN>')).toBeNull()
    expect(tt.ticketOfBranch('worfy-harness-guarantees/04-extra', '<epic>/<NN>')).toBeNull()
    expect(tt.ticketOfBranch('a/b/04', '<epic>/<NN>')).toBeNull()
    expect(tt.ticketOfBranch('e/04', null)).toBeNull()
  })
})

describe('trailPaths', () => {
  const trail = tt.trailPaths(TICKET, HEADING)

  it('takes the paths in backticks of the trail section only, line suffixes dropped', () => {
    expect(trail).toEqual([
      'harness/bin/land',
      'harness/lib/verification-paths.cjs',
      'harness/lib/ticket-trail.cjs',
      '.github/workflows/ci.yml',
      'test/quarantine/**',
      'docs/features/**',
      'harness/skills/epic-wave/SKILL.md',
      'src/after-the-read-only-items.ts',
      'harness/bin/tests/land.test.sh',
    ])
  })

  it('names no file by a word, a line number or a command, nor by what stands outside the section or in a code block', () => {
    for (const word of ['PR_FIELDS', 'ready()', ':356', '--check', 'land --check <N>', 'inside/the/code-block.ts', 'harness/bin/not-in-the-trail', 'test/unit/after-the-trail.test.ts'])
      expect(trail).not.toContain(word)
  })

  it('does not take the paths of a read-only item (TICKETS.md, "Trail"), its continuation lines included', () => {
    for (const p of ['harness/bin/profile', 'harness/profiles/README.md', 'harness/hooks/hooks.json', 'src/read-only.ts', 'src/read-only-bold.ts']) expect(trail).not.toContain(p)
  })

  it('takes only list items, as the app reads the trail: a plain paragraph allows nothing', () => {
    expect(tt.trailPaths(`${HEADING}\n\n- \`a/x.ts\`\n\nТолько читать: \`.claude/settings.json\`\n`, HEADING)).toEqual(['a/x.ts'])
    // the shape of the tickets on the main branch: a plain read-only paragraph whose continuation lines have no indent
    const plain = [
      HEADING,
      '',
      '- `scripts/spikes/compaction/` (новый)',
      '',
      'Только читать: `scripts/spikes/harness-plugin/probe.ts`, `harness/hooks/hooks.json`,',
      '`src/main/vendors/claude/options.ts`, `src/main/vendors/claude/session.ts`,',
      '`sdk.d.ts` пакета `@anthropic-ai/claude-agent-sdk`.',
      '',
      '## Вне скоупа',
    ].join('\n')
    expect(tt.trailPaths(plain, HEADING)).toEqual(['scripts/spikes/compaction/**'])
    // a list item's continuation line is not a list item either
    expect(tt.trailPaths(`${HEADING}\n\n- \`a/x.ts\` and\n  \`a/wrapped.ts\`\n`, HEADING)).toEqual(['a/x.ts'])
  })

  it('skips a read-only item past a blank line inside it: its nested items stay read only', () => {
    const text = `${HEADING}\n\n- Read only:\n\n  - \`CLAUDE.md\`\n  - \`.claude/settings.json\`\n\n- \`a/x.ts\`\n`
    expect(tt.trailPaths(text, HEADING)).toEqual(['a/x.ts'])
  })

  it('finds the heading by the rule the app reads sections by: spacing and a heading given without its #', () => {
    expect(tt.trailPaths(TICKET.replace(HEADING, '##  Где в коде  '), HEADING)).toEqual(trail)
    expect(tt.trailPaths(TICKET, 'Где в коде')).toEqual(trail)
    expect(tt.trailPaths(TICKET.replace(HEADING, '### Где в коде'), HEADING)).toBeNull()
  })

  it('is null for a file without the section', () => {
    expect(tt.trailPaths('# t\n\n## Other\n\n- `a/b.ts`\n', HEADING)).toBeNull()
    expect(tt.trailPaths(TICKET.replace(/\n/g, '\r\n'), HEADING)).toEqual(trail)
  })
})

describe('namedByTrail', () => {
  const trail = tt.trailPaths(TICKET, HEADING)

  it('matches a path, a glob and a folder of the trail, with "\\" as "/"', () => {
    expect(tt.namedByTrail('.github/workflows/ci.yml', trail, { root: '/work/repo', platform: 'linux' })).toBe(true)
    expect(tt.namedByTrail('.github\\workflows\\ci.yml', trail, { root: 'C:\\work\\repo', platform: 'win32' })).toBe(true)
    expect(tt.namedByTrail('test/quarantine/e2e.json', trail, { root: '/work/repo', platform: 'linux' })).toBe(true)
    expect(tt.namedByTrail('docs/features/harness.md', trail, { root: '/work/repo', platform: 'linux' })).toBe(true)
  })

  it('does not match a path the trail does not name', () => {
    expect(tt.namedByTrail('.github/workflows/windows-tests.yml', trail, { root: '/work/repo', platform: 'linux' })).toBe(false)
    expect(tt.namedByTrail('harness/bin/land-other', trail, { root: '/work/repo', platform: 'linux' })).toBe(false)
    expect(tt.namedByTrail('harness/bin/land', null, { root: '/work/repo', platform: 'linux' })).toBe(false)
  })
})

describe('readTrail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-trail-'))
  afterAll(() => removeTestTree(dir))
  const tickets: Tickets = { branch: '<epic>/<NN>', path: '.scratch/<epic>/issues/NN-*.md', root: '.scratch/', trail_section: HEADING }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
  mkdirSync(join(dir, '.scratch/e/issues'), { recursive: true })
  writeFileSync(join(dir, '.scratch/e/issues/04-land.md'), TICKET)
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'ticket')
  // the working tree differs from the commit: the reader takes the commit at ref
  writeFileSync(join(dir, '.scratch/e/issues/04-land.md'), `${TICKET.replace(HEADING, `${HEADING}\n\n- \`src/only-in-the-working-tree.ts\``)}`)

  it('finds the ticket of the branch at ref and reads its trail there', () => {
    const r = tt.readTrail({ repo: dir, ref: 'main', branch: 'e/04', tickets })
    expect(r.ticket).toEqual({ epic: 'e', nn: '04', path: '.scratch/e/issues/04-land.md' })
    expect(r.trail).toContain('.github/workflows/ci.yml')
    expect(r.trail).not.toContain('src/only-in-the-working-tree.ts')
  })

  it('reads the tickets outside the repository from their folder', () => {
    const r = tt.readTrail({ repo: dir, ref: 'main', branch: 'e/04', tickets, folder: join(dir, '.scratch') })
    expect(r.ticket?.path).toBe('e/issues/04-land.md')
    expect(r.trail).toContain('src/only-in-the-working-tree.ts')
  })

  it('names why there is no trail', () => {
    expect(tt.readTrail({ repo: dir, ref: 'main', branch: 'fix', tickets })).toMatchObject({ ticket: null, trail: null, reason: 'the branch fix is not <epic>/<NN>' })
    expect(tt.readTrail({ repo: dir, ref: 'main', branch: 'e/05', tickets })).toMatchObject({ ticket: { epic: 'e', nn: '05', path: null }, trail: null })
    expect(tt.readTrail({ repo: dir, ref: 'main', branch: 'e/04', tickets: { ...tickets, trail_section: '## Where in the code' } })).toMatchObject({ trail: null, reason: '.scratch/e/issues/04-land.md has no section "## Where in the code"' })
    expect(tt.readTrail({ repo: dir, ref: 'no-such-ref', branch: 'e/04', tickets })).toMatchObject({ trail: null, unread: true })
  })

  it('gives no trail when two files carry the ticket number', () => {
    writeFileSync(join(dir, '.scratch/e/issues/04-land-copy.md'), TICKET)
    git('add', '-A')
    git('commit', '-q', '-m', 'two files of 04')
    const r = tt.readTrail({ repo: dir, ref: 'main', branch: 'e/04', tickets })
    expect(r).toMatchObject({ ticket: { epic: 'e', nn: '04', path: null }, trail: null })
    expect(r.reason).toContain('2 files')
    git('rm', '-q', '.scratch/e/issues/04-land-copy.md')
    git('commit', '-q', '-m', 'one file of 04 again')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('marks a ticket file of the folder it cannot read as unread, as git mode does', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ticket-trail-folder-'))
    mkdirSync(join(folder, 'e/issues'), { recursive: true })
    writeFileSync(join(folder, 'e/issues/04-land.md'), TICKET)
    chmodSync(join(folder, 'e/issues/04-land.md'), 0o000)
    try {
      expect(tt.readTrail({ repo: dir, ref: 'main', branch: 'e/04', tickets, folder })).toMatchObject({ ticket: { path: 'e/issues/04-land.md' }, trail: null, unread: true })
    } finally {
      chmodSync(join(folder, 'e/issues/04-land.md'), 0o644)
      removeTestTree(folder)
    }
  })
})

describe('trailAdded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-trail-added-'))
  afterAll(() => removeTestTree(dir))
  const FILE = '.scratch/e/issues/04-land.md'
  const CI = 'scripts/ci/run.sh'
  let day = 0
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: `2026-11-${String(day).padStart(2, '0')}T12:00:00Z` },
    }).trim()
  const text = (...items: string[]) => ['# 04: land', '', HEADING, '', ...items, '', '## Test-ы', ''].join('\n')
  /** Commits `body` as the ticket file a day later; null removes it. */
  const put = (body: string | null, file = FILE): string => {
    if (body === null) git('rm', '-q', file)
    else {
      mkdirSync(join(dir, '.scratch/e/issues'), { recursive: true })
      writeFileSync(join(dir, file), body)
      git('add', '-A')
    }
    day += 1
    git('commit', '-q', '-m', `day ${String(day)}`)
    return git('rev-parse', 'HEAD')
  }
  const added = (entries: string[], file = FILE, ref = 'main') => tt.trailAdded({ repo: dir, ref, file, heading: HEADING, entries })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'base.txt'), 'base')
  put(text('- `docs/a.md`'))

  it('names the commit that put each entry in', () => {
    const first = git('rev-parse', 'HEAD')
    const second = put(text('- `docs/a.md`', `- \`${CI}\``))
    put(text('- `docs/a.md`', `- \`${CI}\``, '- `docs/b.md`'))
    const r = added([CI, 'docs/a.md', CI])
    expect(r.reason).toBeNull()
    expect(r.added[CI]).toBe(second)
    // the file came with this entry in the first commit of the repository, which has no parent
    expect(r.added['docs/a.md']).toBe(first)
    // an edit outside the trail, a moved line and another spelling of the same path keep the commit
    put(text(`1. text \`./${CI}:12-20\` and \`docs/c.md\``, '- `docs/a.md`').replace('# 04: land', '# 04: land it'))
    expect(added([CI]).added[CI]).toBe(second)
  })

  it('takes the last commit of an entry taken out and put back, and of a read-only item made editable', () => {
    put(text('- `docs/a.md`'))
    put(text('- `docs/a.md`', `- Read only: \`${CI}\``))
    const again = put(text('- `docs/a.md`', `- \`${CI}\``))
    expect(added([CI]).added[CI]).toBe(again)
    // a file removed and written again puts every entry in anew
    put(null)
    const back = put(text('- `docs/a.md`', `- \`${CI}\``))
    expect(added([CI, 'docs/a.md']).added).toMatchObject({ [CI]: back, 'docs/a.md': back })
  })

  it('reads a renamed ticket file as one that puts every entry in, whatever git is told about renames', () => {
    git('config', 'log.follow', 'true')
    git('config', 'diff.renames', 'copies')
    git('config', 'log.showSignature', 'true')
    git('config', 'color.ui', 'always')
    git('mv', FILE, '.scratch/e/issues/04-land-it.md')
    day += 1
    git('commit', '-q', '-m', 'rename')
    const renamed = git('rev-parse', 'HEAD')
    expect(added([CI], '.scratch/e/issues/04-land-it.md').added[CI]).toBe(renamed)
    git('mv', '.scratch/e/issues/04-land-it.md', FILE)
    day += 1
    git('commit', '-q', '-m', 'rename back')
  })

  it('names the merge commit of a branch, as the squash of one', () => {
    git('checkout', '-q', '-b', 'topic')
    const onBranch = put(text('- `docs/a.md`', `- \`${CI}\``, '- `docs/merged.md`'))
    git('checkout', '-q', 'main')
    day += 1
    git('merge', '-q', '--no-ff', '-m', 'merge', 'topic')
    const merge = git('rev-parse', 'HEAD')
    expect(merge).not.toBe(onBranch)
    expect(added(['docs/merged.md']).added['docs/merged.md']).toBe(merge)
    // the branch read for its own sake has the commit of the branch
    expect(added(['docs/merged.md'], FILE, 'topic').added['docs/merged.md']).toBe(onBranch)
  })

  it('is unread when the history cannot be read, never an answer', () => {
    expect(added([CI], FILE, 'no-such-ref')).toMatchObject({ added: {}, reason: expect.stringContaining('could not be read') as string })
    expect(added([CI], '.scratch/e/issues/05-none.md')).toMatchObject({ added: {}, reason: expect.stringContaining('no commit of main adds') as string })
    expect(added(['docs/not-there.md'])).toMatchObject({ added: {}, reason: expect.stringContaining('does not name docs/not-there.md') as string })
    expect(tt.trailAdded({ repo: join(dir, 'no-such-folder'), ref: 'main', file: FILE, heading: HEADING, entries: [CI] })).toMatchObject({ added: {}, reason: expect.stringContaining('could not be read') as string })
    // a version of the file with no trail section names nothing: the entry came with the section
    put(text('- `docs/a.md`').replace(HEADING, '## Notes'), '.scratch/e/issues/06-late.md')
    const late = put(text('- `docs/a.md`'), '.scratch/e/issues/06-late.md')
    expect(added(['docs/a.md'], '.scratch/e/issues/06-late.md').added['docs/a.md']).toBe(late)
    // a shallow clone ends at a commit that shows every file as new
    const tip = put(text('- `docs/a.md`', `- \`${CI}\``, '- `docs/tip.md`'))
    const before = git('rev-parse', 'HEAD~1')
    writeFileSync(join(dir, '.git/shallow'), `${before}\n`)
    expect(added([CI])).toMatchObject({ added: {}, reason: `the history of ${FILE} ends at ${before.slice(0, 8)}: the clone is shallow` })
    // what came after the cut is read all the same
    expect(added(['docs/tip.md']).added['docs/tip.md']).toBe(tip)
    rmSync(join(dir, '.git/shallow'))
    // a version of the file git has not got
    const blob = git('rev-parse', `${before}:${FILE}`)
    const object = join(dir, '.git/objects', blob.slice(0, 2), blob.slice(2))
    // git keeps its objects read-only, and Windows removes no read-only file
    chmodSync(object, 0o666)
    rmSync(object)
    expect(added([CI])).toMatchObject({ added: {}, reason: `a version of ${FILE} at ${tip.slice(0, 8)} could not be read` })
  })
})
