// Where the value of a secret ends in a command line (worfy-polish ticket 618, src/shared/masking/value-end.ts): each word that
// runs stays in sight, and nothing of the value does. The values are made up and put together when the test runs.
import { describe, expect, it } from 'vitest'
import { maskText } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { ms } from '../time-scale'

const A = ['Kq9x', '7Wz2'].join('')
const B = ['Zx81', 'Qm4w'].join('')

/** `text` as Masking shows it, each placeholder as `#`. */
const mask = (text: string): string => maskText(text, { level: 'secrets' }, new PlaceholderTable()).text.replace(/\u2039[A-Z_]+_\d+\u203a/g, '#')

/** What stands before a value without quotes, in each form a detector of its own reads. */
const BEFORE = [
  'DB_PASSWORD=',
  'export DB_PASSWORD=',
  'ls; DB_PASSWORD=',
  'password=',
  '     3\u2192DB_PASSWORD=',
  'tool --password ',
  'tool --token=',
  'tool --db-password=',
  'tool --client-secret ',
  'curl -u bob:',
  'curl -ubob:',
  'curl --user bob:',
  'curl --proxy-user bob:',
  'mysql -p',
  'sshpass -p ',
  'redis-cli -a ',
  '$env:DB_PASSWORD=',
  'set DB_PASSWORD=',
]

describe('a value without quotes ends where a command begins', () => {
  it.each([
    ';rm -rf $DIR/*',
    '&&rm -rf $DIR/*',
    '||rm -rf $DIR/*',
    '|sh -c x',
    '|sh',
    '&rm -rf x',
    '$(rm -rf x)',
    '$(rm)',
    '`rm -rf x`',
    ';reboot',
    ';./x1.sh a',
    ';/bin/rm x',
    ';bin/deploy x',
    ';python3 x.py',
    ';7z a x',
    ';"rm" -rf x',
    ";'rm' -rf x",
    ';\\rm -rf x',
    ';$CMD x',
    ';${CMD} x',
    ';rm${IFS}-rf${IFS}x',
    ';(rm -rf x)',
    ';{ rm -rf x;}',
    ';[ -f x ]',
    ';A=1 rm x',
    // A word that reads as a password, with an argument of a command behind it.
    '&&Kq8x --go',
    ';Kq8x;rm -rf x',
    '>out.txt x',
    '>>/etc/hosts x',
    '</etc/hosts x',
    '>&2',
    // PowerShell and cmd.
    ';Remove-Item x',
    '|Out-File x',
    '&del /q x',
    '&&del /q x',
    '|more',
  ])('before %s', (after) => {
    for (const before of BEFORE) expect(mask(`${before}${A}${after}`)).toBe(`${before}#${after}`)
  })

  it('also when the command stands behind a space, and the mark stays with it', () => {
    for (const after of ['; rm -rf x', '| sh', ' && rm x']) for (const before of BEFORE) expect(mask(`${before}${A}${after}`)).toBe(`${before}#${after}`)
  })

  it('and a value that starts with a substitution has no part before it', () => {
    for (const text of ['TOKEN=<(rm -rf x)', 'TOKEN=<(rm)', 'TOKEN=$(rm -rf x)', 'tool --token <(rm -rf x)']) expect(mask(text)).toBe(text)
  })

  it('goes on behind a substitution', () => {
    expect(mask(`DB_PASSWORD=${A}$(rm -rf x)${B} ls`)).toBe('DB_PASSWORD=#$(rm -rf x)# ls')
    expect(mask(`DB_PASSWORD=${A}\`rm x\`${B};ls`)).toBe('DB_PASSWORD=#`rm x`#;ls')
  })

  it('a bracket of the shell ends it too', () => {
    expect(mask(`(cd x;tool --password ${A})`)).toBe('(cd x;tool --password #)')
    expect(mask(`$(mysql -p${A})rm -rf x`)).toBe('$(mysql -p#)rm -rf x')
    // PowerShell runs a bracket behind a word.
    expect(mask(`tool --token ${A}(rm -rf x)`)).toMatch(/\(rm -rf x\)$/)
  })

  it('the next value is hidden as well', () => {
    expect(mask(`A_TOKEN=${A};B_TOKEN=${B} ls`)).toBe('A_TOKEN=#;B_TOKEN=# ls')
    expect(mask(`tool --token ${A};tool --token ${B}`)).toBe('tool --token #;tool --token #')
    expect(mask(`curl -u bob:${A};curl -u al:${B} x`)).toBe('curl -u bob:#;curl -u al:# x')
  })
})

describe('a value in quotes', () => {
  const OPTIONS = ['DB_PASSWORD=', 'tool --password ', 'mysql -p', 'sshpass -p ']

  it('is hidden whole in single quotes', () => {
    for (const before of OPTIONS) {
      for (const inside of [`${A};rm`, `${A}&&rm`, `${A}|sh`, `${A}$(rm)`, `${A}\`rm\``, `${A}<x>y`]) {
        expect(mask(`${before}'${inside}' x`)).toBe(`${before}'#' x`)
        expect(mask(`${before}'${inside}';rm -rf x`)).toBe(`${before}'#';rm -rf x`)
      }
    }
    expect(mask(`curl -u 'bob:${A};rm' x`)).toBe("curl -u 'bob:#' x")
  })

  it('is hidden with its marks in double quotes', () => {
    for (const before of OPTIONS) for (const inside of [`${A};rm`, `${A}&&rm`, `${A}|sh`]) expect(mask(`${before}"${inside}" x`)).toBe(`${before}"#" x`)
  })

  it('leaves a substitution in double quotes in sight, and hides the value on both sides of it', () => {
    for (const before of OPTIONS) {
      for (const run of ['$(rm -rf x)', '$(rm)', '`rm -rf x`', '`rm`']) {
        expect(mask(`${before}"${A}${run}" x`)).toBe(`${before}"#${run}" x`)
        expect(mask(`${before}"${A}${run}${B}" x`)).toBe(`${before}"#${run}#" x`)
      }
    }
    expect(mask(`curl -u "bob:${A}$(rm -rf x)" y`)).toBe('curl -u "bob:#$(rm -rf x)" y')
    expect(mask(`$env:DB_PASSWORD="${A}$(Remove-Item x)"`)).toBe('$env:DB_PASSWORD="#$(Remove-Item x)"')
    expect(mask(`PASSWORD="${A}$(echo "x y")${B}" ls`)).toBe('PASSWORD="#$(echo "x y")#" ls')
    expect(mask(`PASSWORD="$(cat x)${A}" ls`)).toBe('PASSWORD="$(cat x)#" ls')
  })

  it('hides the secrets of the substitution itself', () => {
    expect(mask(`PASSWORD="${A}$(curl -u bob:${B} https://example.com)" ls`)).toBe('PASSWORD="#$(curl -u bob:# https://example.com)" ls')
    expect(mask(`PASSWORD="${A}$(B_TOKEN=${B};rm)" ls`)).toBe('PASSWORD="#$(B_TOKEN=#;rm)" ls')
    expect(mask(`tool --password "${A}$(B_TOKEN=${B};rm)" ls`)).toBe('tool --password "#$(B_TOKEN=#;rm)" ls')
  })

  it('leaves a string of JSON whole, but not one in a string of a shell', () => {
    expect(mask(`{"password":"${A}$(rm)${B}"}`)).toBe('{"password":"#"}')
    expect(mask(`curl -d "{\\"password\\":\\"${A}$(rm)${B}\\"}"`)).toBe('curl -d "{\\"password\\":\\"#$(rm)#\\"}"')
  })
})

describe('a value behind a name with a colon', () => {
  it('stays whole: no shell reads YAML or a sentence', () => {
    for (const rest of ['>sales', '<sales', '<sales>x']) {
      for (const before of ['password: ', '  - password: ', 'db:  password: ', 'the db password: ', 'db: "token": ']) expect(mask(`${before}${A}${rest}`).replace(/#+/, '#')).toBe(`${before}#`)
    }
  })

  it('stays whole in a block of YAML', () => {
    expect(mask(`password: |\n  ${A};rm\nport: 1`)).toBe('password: |\n  #\nport: 1')
  })

  it('ends before a command where it stands in a command line', () => {
    for (const after of [';rm -rf x', '&&rm -rf x', '|sh', ';reboot']) expect(mask(`echo password: ${A}${after}`)).toBe(`echo password: #${after}`)
  })
})

describe('a mark that is a part of the password', () => {
  it('stays hidden behind a backslash', () => {
    for (const mark of [';', '&', '|']) {
      expect(mask(`DB_PASSWORD=${A}\\${mark}rm`).replaceAll('##', '#')).toBe('DB_PASSWORD=#')
      expect(mask(`DB_PASSWORD=${A}\\${mark}rm;rm -rf x`).replaceAll('##', '#')).toBe('DB_PASSWORD=#;rm -rf x')
    }
    // cmd knows no such escape.
    expect(mask(`set DB_PASSWORD=${A}\\&del /q x`)).toBe('set DB_PASSWORD=#&del /q x')
  })

  it('stays hidden in quotes in the middle of a word', () => {
    for (const quote of ['"', "'"]) expect(mask(`DB_PASSWORD=${A}${quote};rm${quote}${B};rm x`)).toMatch(/^DB_PASSWORD=#+;rm x$/)
  })

  it('stays hidden with no quotes where no name of a command follows', () => {
    for (const rest of [`;${B}`, `&${B}`, `|${B}`, `>${B}`, `;${B} is the password`, `&${B} # old`, `&amp;${B}`, `;x7`, ';DB_HOST=db', ';correcthorsebattery', `(${B}`, `$(${B}`, `)${B}`]) {
      expect(mask(`DB_PASSWORD=${A}${rest}`).replace(/#+/, '#')).toBe(`DB_PASSWORD=#${/ .*$/.exec(rest)?.[0] ?? ''}`)
    }
  })

  it('stays hidden in a URL, but for a substitution', () => {
    expect(mask(`psql postgres://bob:${A};${B}@db.example.com/x`)).toBe('psql postgres://bob:#@db.example.com/x')
    expect(mask(`psql postgres://bob:${A}$(rm)@db.example.com/x`)).toBe('psql postgres://bob:#$(rm)@db.example.com/x')
    expect(mask(`psql 'postgres://bob:${A}$(rm)@db.example.com/x'`)).toBe("psql 'postgres://bob:#@db.example.com/x'")
    // An email behind a command is found as one.
    for (const [password, shown] of [[A, '#'], [`${A}@${B}`, '##']]) {
      const { text } = maskText(`psql postgres://bob:${password};reboot;al@example.com`, { level: 'secretsContacts' }, new PlaceholderTable())
      expect(text.replace(/\u2039PASSWORD_\d\u203a/g, '#')).toBe(`psql postgres://bob:${shown};reboot;\u2039EMAIL_1\u203a`)
    }
  })
})

it('reads the masked text again and finds nothing more', () => {
  for (const after of [';rm -rf x', '&&rm', '$(rm -rf x)', '|sh', '>out.txt']) {
    const table = new PlaceholderTable()
    const once = maskText(`DB_PASSWORD=${A}${after}`, { level: 'secrets' }, table).text
    expect(maskText(once, { level: 'secrets' }, table).text).toBe(once)
  }
})

it.each([
  `DB_PASSWORD=${A};`,
  'A_TOKEN=x1y2$(',
  'A_TOKEN="x1y2$(',
  'a_token=x1y2`',
  'A_TOKEN=x1y2;((((((((((((((((',
  "A_TOKEN=x1'y;",
  'tool --password x1y2$(',
  '"$(',
  'x)',
])('reads 100 KB of %s in the time of a line that has none', (unit) => {
  const text = unit.repeat(Math.ceil(100_000 / unit.length))
  mask(text)
  const before = process.threadCpuUsage()
  mask(text)
  const spent = process.threadCpuUsage(before)
  // About 30 ms on a Mac; one that reads each value to the end of the line takes seconds.
  expect((spent.user + spent.system) / 1000).toBeLessThan(ms(250))
})
