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
  ])('%j', (line, words) => {
    expect(commandWords(line)).toEqual(words)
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
    // Only a shell knows what to do with a variable before the program.
    'LOG_LEVEL=info npx -y server',
    'LOG_NAME="a b" npx -y server',
    // Two apostrophes in the names of folders are no quotes around the path.
    "/srv/O'Brien's files/server",
  ])('%j stays as it is', (line) => {
    expect(splitCommand(line)).toBeNull()
  })
})
