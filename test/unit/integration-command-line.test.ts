// The words of a command line of a custom server, and a whole line typed as the command (worfy-polish ticket 612;
// src/shared/integrations/command-line.ts).
import { describe, expect, it } from 'vitest'
import { commandWords, splitCommand } from '../../src/shared/integrations/command-line'

describe('the words of a command line', () => {
  it.each<[string, string[]]>([
    ['', []],
    ['  logs-mcp   --stdio ', ['logs-mcp', '--stdio']],
    ['--root "/srv/my files" --name \'two  words\'', ['--root', '/srv/my files', '--name', 'two  words']],
    ['--root="/srv/my files"/new', ['--root=/srv/my files/new']],
    ['/srv/my\\ files it\\\'s', ['/srv/my files', "it's"]],
    ['"a \\"quoted\\" word" \'as \\it is\'', ['a "quoted" word', 'as \\it is']],
    ['--header \'{"a": 1}\' ""', ['--header', '{"a": 1}', '']],
    // An address keeps what a shell would take for its own: no shell reads the line.
    ['https://mcp.example.com/sse?a=1&b=$2', ['https://mcp.example.com/sse?a=1&b=$2']],
    // A quote without its pair is a letter.
    ["--owner O'Brien --all", ['--owner', "O'Brien", '--all']],
    // The backslashes of Windows are part of the path.
    ['C:\\Users\\user\\notes D:\\ --all', ['C:\\Users\\user\\notes', 'D:\\', '--all']],
    ['"C:\\My Files\\" \\\\server\\share', ['C:\\My Files\\', '\\\\server\\share']],
    // So they are after the `=` or `:` of an option.
    ['--dir=C:\\Users\\user\\ --all', ['--dir=C:\\Users\\user\\', '--all']],
    ['--dir="C:\\My Files\\" --all', ['--dir=C:\\My Files\\', '--all']],
    ['--dir="\\\\server\\share"', ['--dir=\\\\server\\share']],
    ['/out:C:\\build\\ --all', ['/out:C:\\build\\', '--all']],
    // A quote opens a quoted part at the beginning of a word, or after `=` or `:`; anywhere else it is a letter.
    ["--owner O'Brien --name D'Arcy", ['--owner', "O'Brien", '--name', "D'Arcy"]],
    ['--config {"a":1}', ['--config', '{"a":1}']],
    // A quote of a word that is a letter makes letters of those after it: the JSON stays whole.
    ['--config={"a":"b","c":["d"]} --all', ['--config={"a":"b","c":["d"]}', '--all']],
    ['--header "Authorization: Bearer x"', ['--header', 'Authorization: Bearer x']],
    ['--header=Authorization:"Bearer x"', ['--header=Authorization:Bearer x']],
    ['--name="unclosed --all', ['--name="unclosed', '--all']],
  ])('%j', (line, words) => {
    expect(commandWords(line)).toEqual(words)
  })
})

// A README breaks a long command into lines with `\`, which a shell drops with the line break after it.
describe('a command of several lines', () => {
  const words = ['docker', 'run', '-i', '--rm', '-e', 'TOKEN', 'example/server']
  const lines = ['docker run -i --rm \\', '-e TOKEN \\', 'example/server']
  const indented = lines.map((line, index) => (index === 0 ? line : `  ${line}`))

  it.each<[string, string]>([
    ['LF', lines.join('\n')],
    ['LF, indented', indented.join('\n')],
    ['CRLF', lines.join('\r\n')],
    ['CRLF, indented', indented.join('\r\n')],
    // An input field makes a space of each line break in what is pasted.
    ['pasted into a field', lines.join(' ')],
    ['pasted into a field, indented', indented.join(' ')],
    ['with a last line break left over', `${indented.join(' ')} \\`],
  ])('%s: the words without a trace of the breaks', (_, line) => {
    expect(commandWords(line)).toEqual(words)
    const split = splitCommand(line)
    expect(split?.command).toBe('docker')
    expect(commandWords(split!.args)).toEqual(words.slice(1))
  })

  it('a break in the middle of a word, and in double quotes, joins what stands around it', () => {
    expect(commandWords('--na\\\nme "a \\\r\nb" \'c\\\nd\'')).toEqual(['--name', 'a b', 'c\\\nd'])
  })

  it('the program alone on the first line: the rest begins with its first word', () => {
    expect(splitCommand('docker \\  run -i \\  example/server \\')).toEqual({ command: 'docker', args: 'run -i \\  example/server' })
  })
})

// The arguments of an Integration added before quotes were read were cut at spaces alone.
describe('a list of arguments as text, read again', () => {
  const lists = [
    ['--owner', "O'Brien", '--name', "D'Arcy"],
    ['--config', '{"a":1}', '--more={"a":"b","dir":"C:\\\\Users\\\\user"}'],
    ['--dir=C:\\Users\\user\\', '--all', 'D:\\', '\\\\server\\share', '--share=\\\\server\\share\\', '--last'],
    ['-y', '@example/server@latest', 'https://mcp.example.com/sse?a=1&b=$2', '--match', '\\d+\\w*'],
  ]

  it.each(lists.map((list) => [list]))('%j: nothing changes in a list without quoted parts', (list) => {
    expect(commandWords(list.join(' '))).toEqual(list)
  })

  /** `word` as a person types it: in quotes when it needs them. */
  const typed = (word: string): string => (word !== '' && !/[\s"'\\]/u.test(word) ? word : word.includes("'") ? `"${word.replace(/["\\]/gu, '\\$&')}"` : `'${word}'`)

  it.each([...lists, ['--header', 'Authorization: Bearer x', '--dir', 'C:\\My Files\\', '{"a": 1}', "it's a \"test\"", 'npx -y server --name "a b"', '', ' ']].map((list) => [list]))('%j: any list can be typed, each argument in quotes', (list) => {
    expect(commandWords(list.map(typed).join(' '))).toEqual(list)
  })
})

describe('a whole line typed as the command', () => {
  it.each<[string, { command: string; args: string }]>([
    ['npx -y @example/server', { command: 'npx', args: '-y @example/server' }],
    ['  uvx   my-server ', { command: 'uvx', args: 'my-server' }],
    // The arguments stay as they were typed, quotes and all: the field Arguments reads them the same way.
    ['npx -y server "/srv/my files"', { command: 'npx', args: '-y server "/srv/my files"' }],
    ['"/opt/my tools/server" --all', { command: '/opt/my tools/server', args: '--all' }],
    ['"C:\\Program Files\\node\\npx.cmd" -y server', { command: 'C:\\Program Files\\node\\npx.cmd', args: '-y server' }],
    ['/opt/my\\ tools/server --all', { command: '/opt/my tools/server', args: '--all' }],
  ])('%j is a program and its arguments', (line, split) => {
    expect(splitCommand(line)).toEqual(split)
  })

  it.each([
    '',
    'npx',
    ' npx ',
    // A path, whose folders may have spaces in their names: only the disk could tell where it ends.
    '/opt/my tools/server',
    '/opt/tools - old/server',
    '/opt/homebrew/bin/npx -y server',
    'C:\\Program Files\\node\\npx.cmd',
    '~/my tools/server',
    '"/opt/my tools/server"',
    // The same path while it is typed: its quote is not closed yet.
    '"/opt/my tools/server',
    '"my tools/server',
    "'/opt/my tools/ser",
    '"C:\\Program Files\\node',
    // Only a shell knows what to do with a variable before the program.
    'LOG_LEVEL=info npx -y server',
    'LOG_NAME="a b" npx -y server',
    // Two apostrophes in the names of folders are no quotes around the path.
    "/srv/O'Brien's files/server",
  ])('%j stays as it is', (line) => {
    expect(splitCommand(line)).toBeNull()
  })
})
