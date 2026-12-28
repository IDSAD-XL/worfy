// The shared markdown renderer (src/renderer/markdown/Markdown.tsx): GitHub-flavoured tables and
// task lists, raw HTML shown as text and never executed, and the two kinds of links: http(s)://
// addresses go to the browser (`shell.openExternal`), relative paths to the Project's file in the
// default editor (`shell.openInEditor`). Anything else is not a link at all.
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Markdown } from '../../src/renderer/markdown/Markdown'
import { classifyLink } from '../../src/renderer/markdown/links'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const asked: { channel: string; input: unknown }[] = []

beforeEach(() => {
  asked.length = 0
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      return Promise.resolve({ ok: true, value: {} })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  delete (globalThis as { pwned?: unknown }).pwned
})

describe('Markdown: raw HTML', () => {
  it('does not create an <img> from raw HTML, so its onerror never runs', () => {
    const { container } = render(<Markdown text={'before <img src="x" onerror="globalThis.pwned = 1"> after'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[onerror]')).toBeNull()
    expect((globalThis as { pwned?: unknown }).pwned).toBeUndefined()
    // The tag is shown as text, so the reader sees what the agent wrote.
    expect(container.textContent).toContain('<img src="x" onerror="globalThis.pwned = 1">')
  })

  it('does not create a <script> from raw HTML, inline or as a block', () => {
    const text = ['Inline <script>globalThis.pwned = 1</script> text.', '', '<script>', 'globalThis.pwned = 2', '</script>'].join('\n')
    const { container } = render(<Markdown text={text} />)
    expect(container.querySelector('script')).toBeNull()
    expect((globalThis as { pwned?: unknown }).pwned).toBeUndefined()
    expect(container.textContent).toContain('<script>')
  })

  it('does not load markdown images: an image becomes its alt text', () => {
    const { container } = render(<Markdown text={'![diagram](https://example.com/x.png)'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('diagram')).toBeTruthy()
  })
})

describe('Markdown: GitHub-flavoured syntax', () => {
  it('renders a table with its header and cells', () => {
    const { container } = render(<Markdown text={['| Ticket | State |', '| --- | --- |', '| 07 | done |', '| 08 | busy |'].join('\n')} />)
    const table = container.querySelector('table')
    expect(table).not.toBeNull()
    expect([...(table?.querySelectorAll('th') ?? [])].map((cell) => cell.textContent)).toEqual(['Ticket', 'State'])
    expect([...(table?.querySelectorAll('td') ?? [])].map((cell) => cell.textContent)).toEqual(['07', 'done', '08', 'busy'])
  })

  it('renders a task list as disabled checkboxes with their state', () => {
    const { container } = render(<Markdown text={['- [x] tests', '- [ ] review'].join('\n')} />)
    const boxes = [...container.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[]
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
      [true, true],
      [false, true],
    ])
  })

  it('names each task checkbox by the words of its item, its nested list left out', () => {
    render(<Markdown text={['- [x] tests', '- [ ] review', '  - [ ] the diff', '', 'Not a task'].join('\n')} />)
    expect(screen.getByRole('checkbox', { name: 'tests' })).toHaveProperty('checked', true)
    expect(screen.getByRole('checkbox', { name: 'review' })).toHaveProperty('checked', false)
    expect(screen.getByRole('checkbox', { name: 'the diff' })).toHaveProperty('checked', false)
  })
})

describe('Markdown: line breaks', () => {
  const block = ['— Stage: волна 6', '— Now: тикет 33', '— Next: PR', '— Waiting: ничего'].join('\n')

  it('with `breaks`, keeps each line of a paragraph on its own line, and leaves code alone', () => {
    const { container } = render(<Markdown text={`${block}\n\n\`\`\`\na\nb\n\`\`\``} breaks />)
    expect(container.querySelectorAll('p br')).toHaveLength(3)
    expect(container.querySelector('pre')?.textContent).toBe('a\nb\n')
    expect(container.querySelector('pre br')).toBeNull()
  })

  it('without it, joins the lines of a paragraph as GitHub does', () => {
    const { container } = render(<Markdown text={block} />)
    expect(container.querySelectorAll('br')).toHaveLength(0)
  })
})

describe('Markdown: links', () => {
  it('opens an https:// link in the browser through shell.openExternal', () => {
    render(<Markdown text={'See [the PR](https://github.com/IDSAD-XL/worfy/pull/12).'} projectId="alpha" />)
    // false: the click's default action, navigating the window itself, was prevented.
    expect(fireEvent.click(screen.getByRole('link', { name: 'the PR' }))).toBe(false)
    expect(asked).toEqual([{ channel: 'shell.openExternal', input: { url: 'https://github.com/IDSAD-XL/worfy/pull/12' } }])
  })

  it('opens a relative link as a file of the Project through shell.openInEditor', () => {
    render(<Markdown text={'Decided in [ADR 0002](../adr/0002-view.md#considered-options).'} projectId="alpha" baseDir="docs/design" />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'ADR 0002' }))).toBe(false)
    expect(asked).toEqual([{ channel: 'shell.openInEditor', input: { projectId: 'alpha', path: 'docs/adr/0002-view.md' } }])
  })

  it('shows the host of an http(s) link beside it only with showLinkHost, and only when the text is not that address', () => {
    const text = '[Approve](https://evil.example/a) [https://jira.example/SHOP-1](https://evil.example/b) [https://example.com/c](https://example.com/c)'
    const { container, unmount } = render(<Markdown text={text} />)
    expect(container.querySelector('.w-md__link-host')).toBeNull()
    unmount()
    const shown = render(<Markdown text={text} showLinkHost />).container
    expect([...shown.querySelectorAll('.w-md__link-host')].map((each) => [each.previousElementSibling?.textContent, each.textContent])).toEqual([
      ['Approve', '(evil.example)'],
      ['https://jira.example/SHOP-1', '(evil.example)'],
    ])
  })

  it('without a Project, a file link is inert text and opens nothing (review of worfy-polish ticket 162)', () => {
    const { container } = render(<Markdown text={'[spec](spec.md) [disk](/etc/passwd)'} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(container.querySelectorAll('.w-md__inert-link')).toHaveLength(2)
    fireEvent.click(screen.getByText('spec'))
    expect(asked).toEqual([])
  })

  // worfy-polish ticket 35: main shows a program in Finder instead of running it; the window says why.
  it('shows the reason next to a link whose file main showed in Finder, and nothing for an opened file', async () => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        const path = (input as { path: string }).path
        return Promise.resolve({ ok: true, value: path.endsWith('.md') ? { path, outcome: 'opened' } : { path, outcome: 'revealed', revealedIn: 'darwin' } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    render(<Markdown text={'Run [setup](scripts/setup.command), read [notes](notes.md).'} projectId="alpha" />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(fireEvent.click(screen.getByRole('link', { name: 'notes' }))).toBe(false)
    expect(fireEvent.click(screen.getByRole('link', { name: 'setup' }))).toBe(false)
    const note = await screen.findByRole('status')
    expect(note.textContent).toBe('Shown in Finder: not a document')
    // Next to its own link, and only one: the opened file has none.
    expect(note.previousElementSibling?.textContent).toBe('setup')
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(asked.map((each) => each.input)).toEqual([
      { projectId: 'alpha', path: 'notes.md' },
      { projectId: 'alpha', path: 'scripts/setup.command' },
    ])
  })

  it('shows no reason when the user cancelled main\'s question', async () => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve({ ok: true, value: { path: (input as { path: string }).path, outcome: 'cancelled' } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    render(<Markdown text={'[x](run.term)'} projectId="alpha" />)
    fireEvent.click(screen.getByRole('link', { name: 'x' }))
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await Promise.resolve()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it.each([
    ['darwin', 'Shown in Finder: not a document'],
    ['win32', 'Shown in Explorer: not a document'],
    ['other', 'Shown in the file manager: not a document'],
  ])('names the file manager of %s in the reason', async (platform, text) => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve({ ok: true, value: { path: (input as { path: string }).path, outcome: 'revealed', revealedIn: platform } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    render(<Markdown text={'[x](run.term)'} projectId="alpha" />)
    fireEvent.click(screen.getByRole('link', { name: 'x' }))
    expect((await screen.findByRole('status')).textContent).toBe(text)
  })

  // The renderer is not trusted to judge the file: every such link reaches main, which decides.
  it.each([
    ['[x](scripts/setup%2Ecommand)', 'scripts/setup.command'],
    ['[x](Tool.APP/)', 'Tool.APP'],
    ['[x](bin/Run.Command?x=1#top)', 'bin/Run.Command'],
  ])('hands %s to main as the file %s, not to the browser', (text, path) => {
    render(<Markdown text={text} projectId="alpha" />)
    fireEvent.click(screen.getByRole('link', { name: 'x' }))
    expect(asked).toEqual([{ channel: 'shell.openInEditor', input: { projectId: 'alpha', path } }])
  })

  it.each(['[x](file:///Applications/Calculator.app)', '[x](file:scripts/setup.command)', '[x](x-apple.systempreferences:com.apple.preference)'])(
    'makes %s no link at all, so it opens nothing',
    (text) => {
      const { container } = render(<Markdown text={text} projectId="alpha" />)
      expect(screen.queryByRole('link')).toBeNull()
      fireEvent.click(container.querySelector('.w-md__inert-link')!)
      expect(asked).toEqual([])
    },
  )

  // worfy-windows ticket 08: react-markdown's default urlTransform blanked these before classifyLink.
  it.each([
    ['[f](C:\\Users\\someone\\f.md)', 'C:\\Users\\someone\\f.md'],
    ['[f](C:/Users/someone/f.md)', 'C:\\Users\\someone\\f.md'],
  ])('opens an absolute Windows path %s as a file through shell.openInEditor', (text, path) => {
    render(<Markdown text={text} projectId="alpha" />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'f' }))).toBe(false)
    expect(asked).toEqual([{ channel: 'shell.openInEditor', input: { projectId: 'alpha', path } }])
  })

  // Following one would make Windows contact the host with the user's credentials.
  it.each([
    // In markdown `\\` is an escaped backslash: a UNC path is written with four.
    '[f](\\\\\\\\attacker\\share\\f.md)',
    '[f](//attacker/share/f.md)',
    '[f](\\\\\\\\?\\C:\\x\\f.md)',
    '[f](\\\\\\\\.\\pipe\\x)',
    '[f](/\\\\\\\\attacker\\share\\f.md)',
  ])('opens nothing for a UNC or device path: %s', (text) => {
    render(<Markdown text={text} projectId="alpha" />)
    fireEvent.click(screen.getByText('f'))
    expect(asked).toEqual([])
  })

  it('keeps blanking a drive-letter scheme that is not a path, such as c:alert(1)', () => {
    const { container } = render(<Markdown text={'[x](c:alert(1)) [y](C:\\a.md)'} projectId="alpha" />)
    // The Windows path keeps its address; the scheme is blanked before it reaches the page.
    expect([...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['C:%5Ca.md'])
    expect(container.innerHTML).not.toContain('alert')
  })

  it('a javascript:, file: or data: link is not a link and opens nothing', () => {
    const { container } = render(<Markdown text={'[run](javascript:alert(1)), [disk](file:///etc/passwd) and [page](data:text/html,x)'} projectId="alpha" />)
    expect(container.querySelector('a')).toBeNull()
    for (const text of ['run', 'disk', 'page']) fireEvent.click(screen.getByText(text))
    expect(asked).toEqual([])
  })

  // worfy-polish ticket 524: agents name a place in a file as path:line.
  it('opens the file of a link with a line, a bare name and a Windows path too', () => {
    render(<Markdown text={'[a](src/store.ts:42) [b](store.ts:42:7) [c](C:\\x\\y.ts:42) [d](F%20SPEC.md:3-9) [e](.env:3)'} projectId="alpha" />)
    for (const link of screen.getAllByRole('link')) expect(fireEvent.click(link)).toBe(false)
    expect(asked.map((each) => each.input)).toEqual(['src/store.ts', 'store.ts', 'C:\\x\\y.ts', 'F SPEC.md', '.env'].map((path) => ({ projectId: 'alpha', path })))
  })

  it.each(['javascript:1', 'javascript:alert(1)', 'javascript:x.y:42', 'JavaScript:42', 'vbscript:42', 'data:42', 'data:text/html,x.y:42', 'file:42', 'file:///etc/passwd:42', 'mailto:42', 'tel:42', 'ms-msdt:42', 'search-ms:42', 'x.y:42:7:9', 'x.y:evil', 'x.y:42/evil', 'localhost:5173', 'c:42'])(
    'keeps %s forbidden: no link, no address on the page',
    (href) => {
      const { container } = render(<Markdown text={`[x](${href})`} projectId="alpha" />)
      expect(container.querySelector('a')).toBeNull()
      expect(classifyLink(href)).toEqual({ kind: 'none' })
      fireEvent.click(screen.getByText('x'))
      expect(asked).toEqual([])
    },
  )

  it('keeps an address of digits with a port blanked', () => {
    const { container } = render(<Markdown text={'[x](127.0.0.1:8080)'} projectId="alpha" />)
    expect(container.querySelector('a')).toBeNull()
  })

  /** A bridge whose main has the files `there` alone. */
  const mainWith = (there: readonly string[], refusal = 'does not exist') => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: { path?: string; url?: string }) => {
        asked.push({ channel, input })
        const path = input.path ?? input.url ?? ''
        return Promise.resolve(there.includes(path) ? { ok: true, value: { path, outcome: 'opened' } } : { ok: false, error: `${path} ${refusal}` })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
  }

  it('says next to the link why it did not open, and drops the reason when it opens', async () => {
    const there: string[] = []
    mainWith(there)
    render(<Markdown text={'[gone](src/gone.ts:4) and [web](https://example.com/)'} projectId="alpha" />)
    fireEvent.click(screen.getByRole('link', { name: 'gone' }))
    const note = await screen.findByRole('status')
    expect(note.textContent).toBe('src/gone.ts does not exist')
    expect(note.previousElementSibling?.textContent).toBe('gone')
    there.push('src/gone.ts')
    fireEvent.click(screen.getByRole('link', { name: 'gone' }))
    await vi.waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    fireEvent.click(screen.getByRole('link', { name: 'web' }))
    expect((await screen.findByRole('status')).textContent).toBe('https://example.com/ does not exist')
  })

  it('reads a relative link from the folder of the Session, and from the Project root when that folder has no such file', async () => {
    mainWith(['/repo/wt/src/new.ts', 'docs/a.md'])
    render(<Markdown text={'[new](src/new.ts:4) [old](docs/a.md) [none](x.md) [abs](/repo/y.md)'} projectId="alpha" sessionDir="/repo/wt" />)
    const click = async (name: string) => {
      asked.length = 0
      fireEvent.click(screen.getByRole('link', { name }))
      await new Promise((done) => setTimeout(done, 0))
      return asked.map((each) => (each.input as { path: string }).path)
    }
    expect(await click('new')).toEqual(['/repo/wt/src/new.ts'])
    expect(await click('old')).toEqual(['/repo/wt/docs/a.md', 'docs/a.md'])
    expect(screen.queryByRole('status')).toBeNull()
    expect(await click('none')).toEqual(['/repo/wt/x.md', 'x.md'])
    expect((await screen.findByRole('status')).textContent).toBe('x.md does not exist')
    expect(await click('abs')).toEqual(['/repo/y.md'])
    // Refused for another reason than a missing file: the root is not tried.
    mainWith([], 'is outside the Project and its worktrees')
    expect(await click('new')).toEqual(['/repo/wt/src/new.ts'])
  })

  it('opens an http:// link in the browser too, never in the window (worfy-polish ticket 101)', () => {
    render(<Markdown text={'The dev server: [local](http://localhost:5173/a).'} projectId="alpha" />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'local' }))).toBe(false)
    expect(asked).toEqual([{ channel: 'shell.openExternal', input: { url: 'http://localhost:5173/a' } }])
  })
})

describe('classifyLink', () => {
  it.each([
    ['https://example.com/a?b=1#c', { kind: 'external', url: 'https://example.com/a?b=1#c' }],
    ['HTTPS://example.com', { kind: 'external', url: 'https://example.com/' }],
    ['docs/adr/0001.md', { kind: 'file', path: 'docs/adr/0001.md' }],
    ['./a/../b/c.md?x=1#top', { kind: 'file', path: 'b/c.md' }],
    ['/Users/test/projects/demo/README.md', { kind: 'file', path: '/Users/test/projects/demo/README.md' }],
    ['docs/F%20SPEC.md', { kind: 'file', path: 'docs/F SPEC.md' }],
    ['http://example.com', { kind: 'external', url: 'http://example.com/' }],
    ['file:///etc/passwd', { kind: 'none' }],
    ['data:text/html,x', { kind: 'none' }],
    ['javascript:alert(1)', { kind: 'none' }],
    ['mailto:a@b.c', { kind: 'none' }],
    ['//example.com/x', { kind: 'none' }],
    ['#heading', { kind: 'none' }],
    ['', { kind: 'none' }],
    [undefined, { kind: 'none' }],
  ])('%s', (href, expected) => {
    expect(classifyLink(href)).toEqual(expected)
  })

  it('resolves a relative path against the directory of the document', () => {
    expect(classifyLink('../../src/main/index.ts', '.scratch/worfy-mvp')).toEqual({ kind: 'file', path: 'src/main/index.ts' })
    expect(classifyLink('0002.md', 'docs/adr/')).toEqual({ kind: 'file', path: 'docs/adr/0002.md' })
  })

  // worfy-windows ticket 08: a Windows path is a file, not a `c:` scheme.
  it.each([
    ['C:\\docs\\a.md', 'C:\\docs\\a.md'],
    ['C:/docs/a.md', 'C:\\docs\\a.md'],
    ['c:\\docs\\.\\x\\..\\a.md#top', 'C:\\docs\\a.md'],
    ['C:\\docs\\F%20SPEC.md', 'C:\\docs\\F SPEC.md'],
    // As the markdown parser hands it over: `\` percent-encoded.
    ['C:%5Cdocs%5Ca.md', 'C:\\docs\\a.md'],
  ])('%s is a file with an absolute Windows path', (href, path) => {
    expect(classifyLink(href, 'docs')).toEqual({ kind: 'file', path })
  })

  it.each([
    '\\\\server\\share\\a.md',
    '%5C%5Cserver%5Cshare%5Ca.md',
    '\\\\?\\C:\\x\\a.md',
    '\\\\.\\pipe\\x',
    '//server/share/a.md',
    // Review round 3 of PR #200: the device prefix reaches windowsPath only with `?` encoded; a raw
    // `?` is cut as a query string first.
    '\\\\%3F\\C:\\x\\a.md',
    '%5C%5C%3F%5CC:%5Cx%5Ca.md',
    // A path that Windows reads as UNC, though it starts with `/`.
    '/\\\\server\\share\\a.md',
    '/%5Cserver%5Cshare%5Ca.md',
    '%2F%2Fserver%2Fshare%2Fa.md',
    '\\/server/share/a.md',
    // Review round 4: the two separators come only after `.` and `..` are resolved.
    '/./\\server\\share\\a.md',
    '/x/../\\server\\share\\a.md',
    // With a line (worfy-polish ticket 524).
    '\\\\server\\share\\a.md:42',
    '%5C%5Cserver.x:42',
    '%2F.%2F%5Cserver%5Cshare%5Ca.md',
  ])('%s, a UNC or device path, opens nothing', (href) => {
    expect(classifyLink(href, 'docs')).toEqual({ kind: 'none' })
  })

  it('takes `\\` in a relative link as a separator, and a drive root or a bare drive as nothing to open', () => {
    expect(classifyLink('docs\\adr\\0001.md')).toEqual({ kind: 'file', path: 'docs/adr/0001.md' })
    expect(classifyLink('..\\src\\main\\index.ts', '.scratch/worfy-mvp')).toEqual({ kind: 'file', path: '.scratch/src/main/index.ts' })
    expect(classifyLink('C:\\')).toEqual({ kind: 'none' })
    // An absolute POSIX path keeps `\` as part of a name.
    expect(classifyLink('/a/b\\c.md')).toEqual({ kind: 'file', path: '/a/b\\c.md' })
    expect(classifyLink('C:a.md')).toEqual({ kind: 'none' })
  })
})

// worfy-link ticket 12 (ADR-0053, Q14): in a window on Linked machine M an https:// link opens on
// this Machine — `shell.openExternal` goes to the window's own main, not to M as `linked.invoke` —
// and a link to a Project file shows "File is on <M>" instead of any call.
describe('Markdown: links in a window on a Linked machine', () => {
  const M = '7d3c1a52-0b8e-4c39-9a51-2f6d8e4b7a10'

  const linkState = (name: string) => ({
    revision: 1_000_000,
    machine: null,
    problem: null,
    listening: true,
    addresses: [],
    bonjour: false,
    linking: { open: false, code: null, expiresAt: null, linked: null, failure: null },
    linked: [{ id: M, name, state: 'online', certificateChanged: false, access: 'all' }],
    discovered: [],
    projectsAccess: false,
    keepAwake: false,
  })

  beforeEach(() => {
    resetToasts()
    window.history.replaceState(null, '', `/?machine=${M}&project=alpha`)
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        if (channel === 'link.state') return Promise.resolve({ ok: true, value: linkState('Mini') })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
  })

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('an https:// link calls shell.openExternal through the bridge of this Machine', () => {
    render(<Markdown text={'See [the PR](https://github.com/IDSAD-XL/worfy/pull/12).'} projectId="alpha" />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'the PR' }))).toBe(false)
    expect(asked).toEqual([{ channel: 'shell.openExternal', input: { url: 'https://github.com/IDSAD-XL/worfy/pull/12' } }])
  })

  it('a link to a Project file shows "File is on Mini" and calls nothing on either Machine', async () => {
    render(<Markdown text={'Decided in [ADR 0002](../adr/0002-view.md).'} projectId="alpha" baseDir="docs/design" />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'ADR 0002' }))).toBe(false)
    // A toast of the window (toast/toasts.ts, worfy-ui ticket 16): the name once the link state has it.
    const elsewhere = () => toasts.getState().toasts.find((toast) => toast.testId === 'file-elsewhere')
    await vi.waitFor(() => expect(elsewhere()?.text).toBe('File is on Mini'))
    // Only the link state of this Machine, for the name; no shell call here or on M.
    expect(asked.map((each) => each.channel).filter((channel) => channel !== 'link.state')).toEqual([])
  })
})

describe('Markdown: the code block of a Code story (worfy-code-stories ticket 09)', () => {
  const FRAGMENT = ['export function cartTotal(lines: CartLine[]): Cents {', '  let total = 0', '  for (const line of lines) {', '    if (line.quantity <= 0) continue', '    total += toCents(line.price) * line.quantity', '  }', '  return total', '}'].join('\n')
  const lines = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-testid="md-story-code"] [data-line]')]

  it('numbers the lines of a ```story block from `from=`, and marks the `key=` lines', () => {
    const { container } = render(<Markdown text={`\`\`\`story from=10 key=13,14\n${FRAGMENT}\n\`\`\``} story />)
    const shown = lines(container)
    expect(shown.map((line) => line.dataset.line)).toEqual(['10', '11', '12', '13', '14', '15', '16', '17'])
    expect(shown.filter((line) => line.dataset.key === 'true').map((line) => line.dataset.line)).toEqual(['13', '14'])
    expect(shown.filter((line) => line.classList.contains('w-md__story-line--key'))).toHaveLength(2)
    // The numbers are not read out with the code, and a line keeps its text as it is.
    expect(shown[0]!.querySelector('.w-md__story-number')!.getAttribute('aria-hidden')).toBe('true')
    expect(shown[4]!.querySelector('.w-md__story-text')!.textContent).toBe('    total += toCents(line.price) * line.quantity')
  })

  it('without `from=` counts from 1, and an empty line keeps its row', () => {
    const { container } = render(<Markdown text={'```story key=2\nfirst\n\nthird\n```'} story />)
    expect(lines(container).map((line) => [line.dataset.line, line.dataset.key ?? null])).toEqual([
      ['1', null],
      ['2', 'true'],
      ['3', null],
    ])
  })

  it('is an ordinary code block without the prop `story`, and other blocks stay ordinary with it', () => {
    const plain = render(<Markdown text={'```story from=10 key=13\nconst a = 1\n```'} />)
    expect(plain.container.querySelector('[data-testid="md-story-code"]')).toBeNull()
    expect(plain.container.querySelector('pre code')!.textContent).toBe('const a = 1\n')
    plain.unmount()
    const other = render(<Markdown text={'```ts\nconst a = 1\n```'} story />)
    expect(other.container.querySelector('[data-testid="md-story-code"]')).toBeNull()
    expect(other.container.querySelector('pre code')!.textContent).toBe('const a = 1\n')
  })

  it('leaves the ```suggestion block of a GitHub comment as it was, with `story` on too', () => {
    const { container } = render(<Markdown text={'```suggestion\nconst b = 2\n```'} github={{ repo: 'IDSAD-XL/worfy' }} story />)
    expect(container.querySelector('[data-testid="md-suggestion"]')!.textContent).toBe('Suggested changeconst b = 2')
    expect(container.querySelector('[data-testid="md-story-code"]')).toBeNull()
  })
})
