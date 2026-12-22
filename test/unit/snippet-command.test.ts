// Which code blocks of a chat have Run and what goes to the shell (worfy-polish ticket 208; src/shared/terminal/snippet.ts).
import { describe, expect, it } from 'vitest'
import { RUN_COMMAND_LIMIT, runnableText, snippetCommand } from '../../src/shared/terminal/snippet'

const command = (language: string | null, code: string, windows = false) => snippetCommand(language, code, windows)

describe('which blocks have Run', () => {
  it.each(['bash', 'sh', 'zsh', 'shell', 'Bash', 'SH'])('a %s block has it on every system', (language) => {
    expect(command(language, 'make all\n')).toBe('make all')
    expect(command(language, 'make all\n', true)).toBe('make all')
  })

  it.each(['powershell', 'pwsh', 'cmd'])('a %s block has it on Windows alone', (language) => {
    expect(command(language, 'Get-Item .\n', true)).toBe('Get-Item .')
    expect(command(language, 'Get-Item .\n')).toBeNull()
  })

  it.each(['ts', 'json', 'text', 'diff', 'python', 'fish', 'bashrc', ''])('a block of the language %j has none, whatever its text', (language) => {
    expect(command(language, 'git status\n')).toBeNull()
  })

  it.each(['git status', 'gh pr list', 'pnpm test', 'npm ci', 'node a.js', 'sudo -k; sudo ls', "sed -n '1,3p' a", 'brew install jq'])('a block with no language that begins with a known command has it: %s', (code) => {
    expect(command(null, `${code}\n`)).toBe(code)
  })

  it('a block with no language: up to five lines, and the first word is the whole word of a known command', () => {
    expect(command(null, 'git add .\n\ngit commit\ngit push\necho ok\n')).toBe('git add .\n\ngit commit\ngit push\necho ok')
    expect(command(null, 'git a\ngit b\ngit c\ngit d\ngit e\ngit f\n')).toBeNull()
    for (const code of ['gitk', 'git: not a command', './git status', 'the git command', 'error: git status', '$ git status', '']) expect(command(null, code), code).toBeNull()
  })

  it('an empty block has none', () => {
    for (const code of ['', '\n', '  \n\t\n']) expect(command('bash', code), JSON.stringify(code)).toBeNull()
  })
})

describe('what goes to the shell', () => {
  it.each([
    ['several lines', 'cd src\n\n  ls -la\ngit status'],
    ['a here-document', "cat > a.txt <<'EOF'\n$HOME `x` \\\n\tEOF2\nEOF\necho done"],
    ['quotes', `echo "a 'b' \\"c\\"" 'd "e"' $'f\\n'`],
    ['a backslash at the end of a line', 'docker run \\\n  --rm \\\n  alpine'],
    ['a backslash at the end of the block', 'echo a \\'],
    ['what the shell reads', 'echo $HOME !! *.ts | grep -v "#" && true # comment'],
    ['Cyrillic and an emoji', 'echo «да» 🙂'],
    ['a first line that begins with a dash', '-x'],
  ])('%s: exactly the text shown', (_name, code) => {
    expect(command('bash', `${code}\n`)).toBe(code)
  })

  it('only the last line break is dropped, and a Windows line break is a line break', () => {
    expect(command('bash', '\n a \n\n')).toBe('\n a \n')
    expect(command('bash', 'a\r\nb\r\n')).toBe('a\nb')
  })

  it.each(['console', 'shellsession'])('%s: only the lines with `$ `, without it', (language) => {
    expect(command(language, '$ git status\nOn branch main\n$ git log -1\ncommit 1\n  $ indented\n$\n$x\n# root\n')).toBe('git status\ngit log -1')
    expect(command(language, 'On branch main\nrm -rf x\n')).toBeNull()
  })

  it.each([
    ['a backslash', '$ rm -r \\\n  a\n$ ls'],
    ['a here-document', '$ cat <<EOF\nrm -rf a\nEOF\n$ ls'],
    ['a pipe', '$ cat a |\n  wc\n$ ls'],
    ['&&', '$ cd a &&\nmake\n$ rm -rf b'],
    ['an open quote', '$ echo "a\nb"\n$ ls'],
    ['an open single quote', "$ echo 'a\nb'\n$ ls"],
    ['a prompt of the second line', '$ for i in 1 2; do\n> echo $i\n> done\n$ ls'],
  ])('console with a command that goes on in the next line (%s): no Run, half a command never runs', (_name, code) => {
    expect(command('console', code)).toBeNull()
  })

  it('console with whole commands that only look like it keeps Run', () => {
    expect(command('console', '$ echo "a \\" b" \'c \\\'\n$ cat <<<word\n$ a || b\n$ echo \\\\\n')).toBe('echo "a \\" b" \'c \\\'\ncat <<<word\na || b\necho \\\\')
  })
})

describe('a text that does not show what it runs has no Run', () => {
  it.each([
    ['ESC', '\u001b'],
    ['a backspace', '\b'],
    ['NUL', '\0'],
    ['a carriage return alone', '\r'],
    ['DEL', '\u007f'],
    ['a C1 control', '\u009b'],
    ['a right-to-left override', '‮'],
    ['a bidi isolate', '⁦'],
    ['an Arabic letter mark', '؜'],
    ['a right-to-left mark', '‏'],
    ['a zero-width space', '​'],
    ['a byte order mark', '﻿'],
    ['a line separator', ' '],
    ['a no-break space', ' '],
    ['a Hangul filler', 'ㅤ'],
    ['a tag character', '\u{e0041}'],
    ['a lone surrogate', '\ud800'],
  ])('%s', (_name, char) => {
    expect(runnableText(`echo a${char}b`)).toBe(false)
    expect(command('bash', `echo a${char}b\n`)).toBeNull()
    expect(command(null, `git a${char}b\n`)).toBeNull()
    expect(command('console', `$ echo a${char}b\n`)).toBeNull()
  })

  it('a tab and a line break are shown', () => {
    expect(runnableText('if a\n\tthen b')).toBe(true)
  })

  // The block does not wrap: what stands after a long gap is out of sight (audit-2026-12-21 ticket 19).
  it.each([
    ['300 spaces', ' '.repeat(300)],
    ['16 spaces', ' '.repeat(16)],
    ['16 tabs', '\t'.repeat(16)],
    ['spaces and tabs in turn', ' \t'.repeat(8)],
  ])('%s inside a line', (_name, gap) => {
    for (const text of [`git status${gap}; echo x`, `ls\n  git status${gap}; echo x\nls`]) {
      expect(runnableText(text)).toBe(false)
      expect(command('bash', `${text}\n`)).toBeNull()
      expect(command(null, `${text}\n`)).toBeNull()
    }
    expect(command('console', `$ git status${gap}; echo x\n`)).toBeNull()
  })

  // worfy-polish ticket 276: nothing stands after the spaces at the end of a line.
  it.each([' '.repeat(16), ' '.repeat(300), '\t'.repeat(20), ' \t'.repeat(9)])('spaces and tabs at the end of a line hide nothing: %j', (tail) => {
    expect(command('bash', `git status${tail}\nls${tail}\n`)).toBe(`git status${tail}\nls${tail}`)
    expect(command('console', `$ git status${tail}\n`)).toBe(`git status${tail}`)
    // A tail that is really hidden stays without Run, on any line.
    expect(runnableText(`ls${tail}\ngit status${tail}; echo x`)).toBe(false)
  })

  it('a tab is as wide as the page draws it: up to the next eighth column', () => {
    // «ls» ends at column 2: the tabs lead to 8 and 16, a gap of 14; a third one makes it 22.
    expect(runnableText('ls\t\t# list')).toBe(true)
    expect(runnableText('ls\t\t\t# list')).toBe(false)
    // From column 8 two tabs are 16 columns.
    expect(runnableText('git push\t\t# list')).toBe(false)
    expect(runnableText('git push\t       # list')).toBe(true)
    expect(runnableText('git push\t        # list')).toBe(false)
    // The columns are counted in the line, not in the text, and an emoji is one character of it.
    expect(runnableText('echo a\nls\t\t# list')).toBe(true)
    expect(runnableText('echo 🙂🙂\t        x')).toBe(true)
  })

  it('an indent of any width and a gap of up to 15 are shown', () => {
    expect(runnableText('for i in 1 2; do\n        echo $i\ndone')).toBe(true)
    expect(runnableText(`${' '.repeat(16)}ls\n\n${' '.repeat(40)}ls\n${'\t'.repeat(16)}ls`)).toBe(true)
    expect(runnableText(`ls${' '.repeat(15)}# list`)).toBe(true)
  })

  it('a text longer than the limit has none', () => {
    expect(command('bash', 'a'.repeat(RUN_COMMAND_LIMIT))).not.toBeNull()
    expect(command('bash', 'a'.repeat(RUN_COMMAND_LIMIT + 1))).toBeNull()
  })
})
