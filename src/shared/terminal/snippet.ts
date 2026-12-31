// Run at a code block of a chat (worfy-polish ticket 208): which block is a command, and the text its Run gives to the
// shell. What runs is what the block shows: main checks the text again (src/shared/ipc/terminal.ts).

/** The longest text Run takes, in characters: on Windows it goes in an environment variable, which holds 32767. */
export const RUN_COMMAND_LIMIT = 8000

/** The most Snippet terminals of one Session, the ended ones not closed yet among them. */
export const SNIPPET_TERMINALS_LIMIT = 5

/** The narrowest gap inside a line that may put what follows it out of sight, in columns. */
const LONG_GAP = 16
/** The columns between two tab stops of the page: no style sets `tab-size`, so the browser's own. */
const TAB_COLUMNS = 8

/**
 * Whether a line has a gap of LONG_GAP or more columns of spaces and tabs with text after it. Neither an indent nor the
 * spaces at the end of a line are a gap: they put nothing out of sight. Every character counts as one column, so the
 * first tab after a wide one (an emoji, a CJK letter) may be a few columns off.
 */
function hasLongGap(text: string): boolean {
  return text.split('\n').some((line) => {
    let column = 0
    /** The column after the last character that is no space; null in the indent. */
    let textEnd: number | null = null
    for (const char of line) {
      if (char === ' ') column += 1
      else if (char === '\t') column += TAB_COLUMNS - (column % TAB_COLUMNS)
      else {
        if (textEnd !== null && column - textEnd >= LONG_GAP) return true
        column += 1
        textEnd = column
      }
    }
    return false
  })
}

/**
 * Whether the page shows all of `text`: no control character but a line break and a tab, no bidi or other format
 * character, nothing drawn as no character or as a space that the shell does not take for one, and no long gap inside a
 * line (hasLongGap): the block does not wrap, so what follows such a gap is out of sight.
 */
export function runnableText(text: string): boolean {
  return text.trim() !== '' && text.length <= RUN_COMMAND_LIMIT && !/(?![\n\t])\p{C}|\p{DI}|(?! )\p{Z}/u.test(text) && !hasLongGap(text)
}

const SHELLS: ReadonlySet<string> = new Set(['bash', 'sh', 'zsh', 'shell'])
const WINDOWS_SHELLS: ReadonlySet<string> = new Set(['powershell', 'pwsh', 'cmd'])
/** A block of these shows a screen: commands after `$ ` and their output. */
const CONSOLES: ReadonlySet<string> = new Set(['console', 'shellsession'])

/** The most lines of a block with no language that may be a command. */
const UNNAMED_LINES = 5
/** The first words that make a block with no language a command; no words a sentence or a file begins with. */
const KNOWN_COMMANDS: ReadonlySet<string> = new Set(
  (
    'git gh glab pnpm npm npx yarn bun deno node python python3 pip pip3 pipx uv ruby gem bundle cargo rustup go java mvn gradle dotnet ' +
    'make cmake docker docker-compose podman kubectl helm terraform aws gcloud az ssh scp rsync curl wget sudo brew apt apt-get dnf pacman ' +
    'winget choco scoop sed awk grep rg ls cd cat mkdir cp mv rm chmod chown touch ln tar unzip find xargs echo export jq sqlite3 psql ps kill killall ' +
    'lsof launchctl systemctl xcrun xcode-select xcodebuild codesign xattr defaults swift tsc vitest claude codex'
  ).split(' '),
)

/**
 * Whether the command of a console line goes on in the next line: a backslash, a pipe or `&&` at its end, a
 * here-document or an open quote. The lines after it are no commands by themselves, so it would run by half.
 */
function goesOn(line: string): boolean {
  let quote = ''
  for (let at = 0; at < line.length; at++) {
    const char = line[at]
    if (char === '\\' && quote !== "'") {
      at += 1
      if (at === line.length) return true
    } else if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'" || char === '`') quote = char
  }
  return quote !== '' || /(?<!<)<<(?!<)/.test(line) || /(\||&&)\s*$/.test(line)
}

/** The commands of a console block: its lines with `$ `, without it; null when one of them goes on in a line that is none. */
function consoleCommands(text: string): string | null {
  const lines = text.split('\n')
  const commands: string[] = []
  for (const [at, line] of lines.entries()) {
    if (!line.startsWith('$ ')) continue
    const command = line.slice(2)
    // `> ` is the prompt the shell shows for the next line of a command that has not ended.
    if (goesOn(command) || lines[at + 1]?.startsWith('> ')) return null
    commands.push(command)
  }
  return commands.join('\n')
}

/**
 * What Run of a code block gives to the shell; null when the block has no Run. `language` is the word after the
 * fence, null without one; `code` is the block's text as Markdown has it. Windows blocks are read with `windows`.
 */
export function snippetCommand(language: string | null, code: string, windows: boolean): string | null {
  const text = code.replace(/\r\n/g, '\n').replace(/\n$/, '')
  const name = language?.toLowerCase() ?? null
  let command: string | null = null
  if (name === null) {
    const first = /\S+/.exec(text)?.[0] ?? ''
    if (KNOWN_COMMANDS.has(first) && text.split('\n').length <= UNNAMED_LINES) command = text
  } else if (CONSOLES.has(name)) command = consoleCommands(text)
  else if (SHELLS.has(name) || (windows && WINDOWS_SHELLS.has(name))) command = text
  return command !== null && runnableText(command) ? command : null
}
