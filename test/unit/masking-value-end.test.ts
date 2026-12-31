// Where the value of a secret ends in a command line (worfy-polish ticket 618, src/shared/masking/value-end.ts): each word that
// runs stays in sight, and nothing of the value does. The values are made up and put together when the test runs.
import { describe, expect, it } from 'vitest'
import { enabledCategories } from '../../src/shared/masking/categories'
import { maskText } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { findValues as findFrozen } from '../fixtures/masking-detectors-frozen'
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
    ';/opt/x1',
    ';../x1',
    ';~/x1 a',
    ';"./x1"',
    ';python3 x.py',
    ';python3.11 x.py',
    ';mkfs.ext4 x',
    ';7z a x',
    // Words of the language too: a command with more behind it.
    ';find . -delete',
    '|sort x',
    ';if true;then rm x;fi',
    ';rm',
    ';rm&&ls',
    ';rm\\nls',
    ';"rm" -rf x',
    ";'rm' -rf x",
    ';\\rm -rf x',
    ';$CMD x',
    ';${CMD} x',
    ';$cmd x',
    ';$HOME/x1',
    ';rm${IFS}-rf${IFS}x',
    ';(rm -rf x)',
    ';{ rm -rf x;}',
    ';[ -f x ]',
    ';. ./x1',
    // Tools of a cluster and of a database.
    ';vault delete x',
    ';oc delete x',
    '&&az group delete x',
    ';etcdctl del x',
    ';wp db drop',
    // A relative path to a folder of programs, or to a script.
    ';bin/deploy $X',
    ';bin/deploy',
    ';scripts/clean x',
    ';node_modules/.bin/x1 dist',
    ';.venv/bin/python x.py',
    ';./venv/bin/x1',
    '&&tools/x1.py',
    ';tools/x1.mjs a',
    ';"tools/x1.rb"',
    '>out.txt x',
    '<dump.sql',
    '&>/dev/null',
    '>>/etc/hosts x',
    '</etc/hosts x',
    '>&2',
    // PowerShell and cmd.
    ';Remove-Item x',
    ';Format-Volume D',
    ';Initialize-Disk 1',
    ';Clear-Disk 1',
    '|Out-File x',
    '&del /q x',
    '&&del /q x',
    '&DEL x',
    '&RD /s /q x',
    '&RM -rf x',
    '&%CMD%',
    ';iex(iwr x)',
    ';C:\\x1\\y.exe',
    ';& ./x1.ps1',
    '|clip.exe',
  ])('before %s', (after) => {
    for (const before of BEFORE) expect(mask(`${before}${A}${after}`)).toBe(`${before}#${after}`)
  })

  it('at the mark the command stands behind: the pieces before it stay hidden', () => {
    // Behind `ls; NAME=`, `$env:NAME=`, `mysql -p` and `password=` of an address the detectors have always ended the value at its first mark.
    for (const before of ['DB_PASSWORD=', 'export DB_PASSWORD=', 'tool --password ', 'tool --token=', 'curl -u bob:', 'sshpass -p ']) {
      for (const [piece, after] of [[`;${B}`, ';rm -rf x'], ['&u=37x', '&&rm -rf x'], [';DB_HOST=db', ';rm x'], ['&rain', '|sh'], ['>kQ', ';rm x']] as const) {
        expect(mask(`${before}${A}${piece}${after}`).replace(/#+/, '#')).toBe(`${before}#${after}`)
      }
    }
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
    // A setting is no sure sign: `;B_TOKEN=` may be a piece of the first one.
    expect(mask(`A_TOKEN=${A};B_TOKEN=${B} ls`)).toMatch(/^A_TOKEN=#+ ls$/)
    expect(mask(`A_TOKEN=${A};export B_TOKEN=${B} && ls`)).toBe('A_TOKEN=#;export B_TOKEN=# && ls')
    expect(mask(`tool --token ${A};curl --token ${B}`)).toBe('tool --token #;curl --token #')
    expect(mask(`tool --token ${A};tool --token ${B}`)).toMatch(/^tool --token #+ --token #$/)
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
    for (const rest of ['>sales.csv', '<sales.csv', '<sales.csv>x']) {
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

  it('stays hidden with no quotes where no sure sign of a command follows', () => {
    for (const rest of [
      ...[`;${B}`, `&${B}`, `|${B}`, `>${B}`, `;${B} is the password`, `&${B} # old`, `&amp;${B}`, ';DB_HOST=db', ';correcthorsebattery', `(${B}`, `$(${B}`, `)${B}`],
      // A word in no list; it may run all the same.
      ...[';deploy', ';deploy now', '&winter&77', '|production', '$(deploy)', '`deploy`', '>sales', ';x7', ';/x', ';tools/x1', '&node.js'],
      // What stands behind it may belong to the command before the password: `curl -u bob:x1y2&rain -X POST`.
      ...['&&Kq8x --go', ';deploy --all', ';deploy /srv/x1', ';deploy $X', ';tools/x1 -v', '&$X7 -v', '&$kQx -X POST', ';rain;date', ';$(rain) -v'],
      // A setting too, whatever runs behind it: that is in sight.
      ...[';A=1 rm x', '&u=37x -v', ';A=1 /tmp/x1', ';A=1 $DB_NAME'],
      // One letter is none, whatever stands behind it; `%X%` and `$X` neither.
      ...['&h&lbk7', ';r -f x', '&u=37x$f-t4', '&$x&y', ';R', '$(k(tj)'],
      // The name of a command that goes on, and a word of the language with a mark or nothing behind it.
      ...['&rm7', '&rmdirs', '&xsh', '&date&2024', '&cat', ';find;x', '&date # old', '&$rm&x', '&Rm&x'],
      // A bracket right behind a word is one of a password as well.
      ...['(rm)', ')rm&x', ')cd x'],
    ]) {
      // A bracket or a backtick that closes at the end has always been left in sight.
      expect(mask(`DB_PASSWORD=${A}${rest}`).replace(/#+[)`]?/, '#'), rest).toBe(`DB_PASSWORD=#${/ .*$/.exec(rest)?.[0] ?? ''}`)
    }
  })

  it('stays hidden in a URL up to its host, whatever it looks like', () => {
    for (const rest of [`;${B}`, '&w&77', '&rm&77', '$(rm)', '`rm`', ';reboot;x', '&&./x1', '|sh']) {
      for (const before of ['psql ', 'DATABASE_URL=', "psql '"]) expect(mask(`${before}postgres://bob:${A}${rest}@db.example.com`).replace(/#+/, '#')).toBe(`${before}postgres://bob:#@db.example.com`)
    }
    // Behind the host, and where none follows, a command is one.
    expect(mask(`A_TOKEN=${B};psql postgres://bob:${A}@db.example.com;rm -rf x`)).toBe('A_TOKEN=#;psql postgres://bob:#@db.example.com;rm -rf x')
    expect(mask(`curl https://bob:${A}@db.example.com/x?token=${B};rm;scp al@example.com`)).toBe('curl https://bob:#@db.example.com/x?token=#;rm;scp al@example.com')
    expect(mask(`tool --token https://bob:${A};rm -rf x`)).toMatch(/;rm -rf x$/)
    expect(mask(`curl -u bob:https://al:${A}@db.example.com/${B};rm;al@example.com`)).toBe('curl -u bob:#;rm;al@example.com')
  })
})

/** Passwords as managers and frameworks make them, the same ones on every run. */
describe('made-up passwords without quotes', () => {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
  const [CAPITALS, DIGITS, FEW_MARKS] = [LETTERS.toUpperCase(), '0123456789', '!@#$%^&*']
  let seed = 0
  const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below
  const made = (letters: string, length: number): string => Array.from({ length }, () => letters[next(letters.length)]).join('')

  const PASSWORDS: Record<string, () => string> = {
    'a key of Django, 50 characters': () => made(LETTERS + DIGITS + '!@#$%^&*(-_=+)', 50),
    'all of ASCII, 64': () => made(LETTERS + CAPITALS + DIGITS + '!#$%&()*+,-./:;<=>?@[]^_{|}~', 64),
    'all of ASCII, 32': () => made(LETTERS + CAPITALS + DIGITS + '!#$%&()*+,-./:;<=>?@[]^_{|}~', 32),
    'all of ASCII, 20': () => made(LETTERS + CAPITALS + DIGITS + '!#$%&()*+,-./:;<=>?@[]^_{|}~', 20),
    'letters, digits and !@#$%^&*, 20': () => made(LETTERS + CAPITALS + DIGITS + FEW_MARKS, 20),
  }
  const FORMS: Record<string, (password: string) => string> = {
    'an .env file': (password) => `DEBUG=1\nSECRET_KEY=${password}\nPORT=1\n`,
    'curl -u': (password) => `curl -u bob:${password} https://example.com`,
    'a URL': (password) => `DATABASE_URL=postgres://bob:${password.replace(/[@/?#%]/g, 'x')}@db.example.com/x`,
    // Something of the same command stands behind the password.
    'curl -u … -X POST': (password) => `curl -u bob:${password} -X POST https://example.com`,
    'mysql -p… -h': (password) => `mysql -p${password} -h db.example.com`,
    '--password … -v': (password) => `tool --password ${password} -v`,
    '--password … $DB_NAME': (password) => `tool --password ${password} $DB_NAME`,
    '--password … /tmp/x1': (password) => `tool --password ${password} /tmp/x1`,
    'DB_PASSWORD=… npm start': (password) => `DB_PASSWORD=${password} npm start`,
    'docker run -e … -p': (password) => `docker run -e DB_PASSWORD=${password} -p 80:80 x1`,
  }
  /**
   * How many characters of the password of `text` are in sight that the detectors hid before the ticket. Some forms showed the
   * end of a password then too: `mysql -p` reads one up to its first mark.
   */
  const opened = (text: string, password: string): number => {
    const at = text.indexOf(password)
    const hiddenBy = (found: readonly { start: number; end: number }[]): boolean[] => Array.from(password, (_, i) => found.some(({ start, end }) => start <= at + i && at + i < end))
    const now = hiddenBy(maskText(text, { level: 'secrets' }, new PlaceholderTable()).found)
    if (!now.includes(false)) return 0
    return hiddenBy(findFrozen(text, enabledCategories('secrets'), [])).filter((hidden, i) => hidden && !now[i]).length
  }

  // No rule is without one: `&rm&` may stand in a password by chance. The first version of ticket 618 opened 15 of a hundred.
  it.each(Object.keys(PASSWORDS).flatMap((kind) => Object.keys(FORMS).map((form) => [kind, form])))('%s, in %s: at most 2 of 1000 show six characters or more', (kind = '', form = '') => {
    seed = 618
    const COUNT = 4000
    let shown = 0
    for (let i = 0; i < COUNT; i++) {
      const password = (PASSWORDS[kind]?.() ?? '').replace(/^\W/, 'k')
      const text = FORMS[form]?.(password) ?? ''
      if (opened(text, form === 'a URL' ? password.replace(/[@/?#%]/g, 'x') : password) >= 6) shown++
    }
    expect(shown / COUNT).toBeLessThanOrEqual(0.002)
  })

  it.each(Object.keys(FORMS))('a phrase of words joined by a mark, in %s, shows nothing', (form) => {
    const WORDS = 'summer rain tiger lily blue winter horse river stone happy green apple orange silver dragon monkey shadow sunshine letter basket window garden'.split(' ')
    seed = 620
    for (let i = 0; i < 1000; i++) {
      const phrase = Array.from({ length: 3 + next(4) }, () => (WORDS[next(WORDS.length)] ?? '') + (next(3) === 0 ? made(DIGITS, 2) : '')).join([';', '|', '&', '&&'][next(4)])
      expect(opened(FORMS[form]?.(phrase) ?? '', phrase), phrase).toBe(0)
    }
  })

  it('names of commands that are words as well show nothing either, with nothing behind them', () => {
    const WORDS = 'summer rain tiger lily blue sky winter gate horse river stone cloud happy green apple music coffee night date time find cat make home go kill'.split(' ')
    const pick = (): string => WORDS[next(WORDS.length)] ?? ''
    seed = 619
    for (let i = 0; i < 2000; i++) {
      const mark = '&;|'[next(3)] ?? ''
      for (const password of [[pick(), pick(), made(DIGITS, 2)].join(mark), [pick() + made(DIGITS, 2), pick(), pick()].join(mark)]) {
        expect(mask(`DB_PASSWORD=${password}\nPORT=1`).replace(/#+/, '#'), password).toBe('DB_PASSWORD=#\nPORT=1')
      }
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
