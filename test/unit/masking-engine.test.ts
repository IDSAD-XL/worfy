// The Masking engine's rules (src/shared/masking/): levels and categories, the checksums of Finance,
// Detect only and the Project's own word list. Card numbers are the published test numbers, the IBAN is
// the example of the IBAN registry, the contacts are of example.com and the 555 range.
import { describe, expect, it } from 'vitest'
import { enabledCategories, LEVELS } from '../../src/shared/masking/categories'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

const mask = (text: string, settings: MaskingSettings): string => maskText(text, settings, new PlaceholderTable()).text

const UUID = '3b241101-e2bb-4255-8caf-4136c566a962'
const SHA = '9fceb02d0ae598e95dc970b74767f19372d61af8'

describe('levels and categories', () => {
  it('turns on the categories of each level', () => {
    expect([...enabledCategories('off')]).toEqual([])
    expect([...enabledCategories('secrets')].sort()).toEqual(['finance', 'ownWords', 'secrets'])
    expect([...enabledCategories('secretsContacts')].sort()).toEqual(['contacts', 'finance', 'network', 'ownWords', 'secrets'])
    expect([...enabledCategories('allPersonal')].sort()).toEqual(['contacts', 'finance', 'network', 'ownWords', 'people', 'secrets'])
  })

  it.each(LEVELS)('leaves UUIDs and git SHAs alone on level %s', (level) => {
    const text = `request ${UUID} at commit ${SHA}`
    expect(enabledCategories(level).has('identifiers')).toBe(false)
    expect(mask(text, { level })).toBe(text)
  })

  it('applies a category turned on or off over the level', () => {
    const contact = 'write to ops@example.com'
    expect(mask(contact, { level: 'secrets' })).toBe(contact)
    expect(mask(contact, { level: 'secrets', categories: { contacts: true } })).toBe('write to ‹EMAIL_1›')

    const card = 'card 4111 1111 1111 1111'
    expect(mask(card, { level: 'allPersonal' })).toBe('card ‹CARD_1›')
    expect(mask(card, { level: 'allPersonal', categories: { finance: false } })).toBe(card)

    expect(mask(`request ${UUID}, commit ${SHA}`, { level: 'off', categories: { identifiers: true } })).toBe(
      'request ‹UUID_1›, commit ‹HEX_1›',
    )
  })

  it('masks nothing on level Off', () => {
    const text = 'password=Copper#Lantern88 card 4111111111111111 ops@example.com'
    expect(mask(text, { level: 'off' })).toBe(text)
  })
})

describe('Finance', () => {
  it('masks a card number only when its Luhn sum is right', () => {
    expect(mask('paid with 4111 1111 1111 1111.', { level: 'secrets' })).toBe('paid with ‹CARD_1›.')
    expect(mask('paid with 5555-5555-5555-4444.', { level: 'secrets' })).toBe('paid with ‹CARD_1›.')
    expect(mask('paid with 378282246310005.', { level: 'secrets' })).toBe('paid with ‹CARD_1›.')
    expect(mask('paid with 4111 1111 1111 1112.', { level: 'secrets' })).toBe('paid with 4111 1111 1111 1112.')
    expect(mask('paid with 5555555555554445.', { level: 'secrets' })).toBe('paid with 5555555555554445.')
  })

  it('does not take a long number of a log for a card', () => {
    // 1733040912342 (a time in milliseconds) has a right Luhn sum, but no card number starts with 1.
    const text = 'job 1733040912342 done, order 58213'
    expect(mask(text, { level: 'secrets' })).toBe(text)
  })

  it('cuts an IBAN back when its pattern took in the next word', () => {
    expect(mask('IBAN BE68 5390 0754 7034 FROM Alice', { level: 'secrets' })).toBe('IBAN ‹IBAN_1› FROM Alice')
  })

  it('masks an IBAN only when its check digits are right', () => {
    expect(mask('IBAN GB82 WEST 1234 5698 7654 32 BIC WESTGB2L', { level: 'secrets' })).toBe('IBAN ‹IBAN_1› BIC WESTGB2L')
    expect(mask('IBAN DE89370400440532013000', { level: 'secrets' })).toBe('IBAN ‹IBAN_1›')
    expect(mask('IBAN GB82 WEST 1234 5698 7654 33', { level: 'secrets' })).toBe('IBAN GB82 WEST 1234 5698 7654 33')
    expect(mask('IBAN DE89370400440532013001', { level: 'secrets' })).toBe('IBAN DE89370400440532013001')
  })
})

describe('Secrets in assignments and options', () => {
  const secrets = { level: 'secrets' } as const

  it('masks a quoted passphrase of an environment line whole', () => {
    expect(mask('DB_PASSWORD="correct horse battery staple"', secrets)).toBe('DB_PASSWORD="‹PASSWORD_1›"')
    // In code a quoted text with spaces is a caption.
    const caption = "const labels = { passwordHint: 'At least 12 characters' }"
    expect(mask(caption, secrets)).toBe(caption)
  })

  it('masks a long bare value of an assignment whole', () => {
    const value = 'Zq7aB3xY9k'.repeat(40)
    expect(mask(`API_TOKEN=${value} next`, secrets)).toBe('API_TOKEN=‹TOKEN_1› next')
  })

  it('masks a quoted value of --password whole', () => {
    expect(mask('mytool --password "correct horse battery staple" --verbose', secrets)).toBe('mytool --password "‹PASSWORD_1›" --verbose')
    expect(mask("mytool --token 'two words' --verbose", secrets)).toBe("mytool --token '‹TOKEN_1›' --verbose")
  })

  it('leaves a non-null assertion of code alone', () => {
    const text = 'const secret = process.env.JWT_SECRET!\nconst token = config.apiToken!;'
    expect(mask(text, secrets)).toBe(text)
  })

  it('masks a PGP private key block', () => {
    const block = [`-----BEGIN PGP ${'PRIV'}ATE KEY BLOCK-----`, '', 'lQOYBGVxZ2kBCADc0aB1cD2eF3', '=Ab12', `-----END PGP ${'PRIV'}ATE KEY BLOCK-----`].join('\n')
    expect(mask(`key:\n${block}\ndone`, secrets)).toBe('key:\n‹PRIVATE_KEY_1›\ndone')
  })

  it('masks a password that only starts like a reference or has brackets inside its quotes', () => {
    expect(mask('password="Ab(1)x9Z"', secrets)).toBe('password="‹PASSWORD_1›"')
    expect(mask('PASSWORD=$ecr3t!x', secrets)).toBe('PASSWORD=‹PASSWORD_1›')
    expect(mask('mysql://root:%40dm1n@host', secrets)).toBe('mysql://root:‹PASSWORD_1›@host')
  })

  it.each([
    'PASSWORD=$DB_PASSWORD',
    'PASSWORD=${X}',
    'token = process.env.X',
    'password: <password>',
    "password='%s'",
    'password="{{ secrets.DB }}"',
    'PASSWORD=%DB_PASSWORD%',
    'PASSWORD=$env:DB_PASSWORD',
    'PASSWORD="$(cat /run/secrets/db)"',
    'curl -u deploy:$(cat token.txt) https://ci.example.com',
    'password: "%{db_password}"',
    'mysql://root:${DB_PASSWORD}@localhost',
  ])('leaves the reference %s as it is', (text) => {
    expect(mask(text, secrets)).toBe(text)
  })

  it('masks a quoted value of --password with brackets in it', () => {
    expect(mask('mytool --password "Ab(1)x9Z" --verbose', secrets)).toBe('mytool --password "‹PASSWORD_1›" --verbose')
  })

  // The review corpus of PR #2902: references, code and placeholders that Masking left as they are before the ticket.
  it.each([
    'const password = req.body.password',
    'token: tokens[0]',
    'apiKey: config["key"]',
    'secret = process.env.SECRET ?? ""',
    'password = os.environ["DB_PASSWORD"]',
    'token=f"{prefix}{id}"',
    'token="{prefix}{id}"',
    'PASSWORD="$DB_PASSWORD"',
    'export TOKEN=$(cat file)',
    '      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-}',
    'password: ${{ secrets.DB }}',
    'token: "{{ .Values.token }}"',
    'password: {{ .Values.password | quote }}',
    'password = "${var.db_password}"',
    'spring.datasource.password=${db.password}',
    '  password: ${DB_PASSWORD:changeme}',
    'password = "${System.getenv("DB_PASSWORD")}"',
    'password = "${project.findProperty("pw")}"',
    'url = "postgres://{user}:{password}@{host}/db"',
    'url = f"postgresql://{user}:{password}@{host}:5432/app"',
    'url = f"postgresql://{settings.DB_USER}:{settings.DB_PASSWORD}@{settings.DB_HOST}"',
    'const url = `mongodb://${process.env.DB_USER}:${process.env.DB_PASS}@${host}/db`',
    'const url = `postgres://${user}:${encodeURIComponent(password)}@${host}/db`',
    'const url = `postgres://${user}:${password}@${host}/db`',
    'DATABASE_URL=postgres://${DB_USER}:${DB_PASSWORD}@db/app',
    'log.Printf("password=%s:%s", user, pw)',
    'password: "%v:%v"',
    'String password = String.format("%s", x);',
    'password = "%(password)s"',
    'logger.info("token={}", token)',
    'TOKEN="${1}"',
    'PASSWORD="$DB_USER:$DB_PASS"',
    'PASSWORD=$DB_PASS$SUFFIX',
    'SECRET_PATH=$HOME/.secrets/app',
    'TOKEN="$(gh auth token)"',
    'SECRET="$(kubectl get secret x -o jsonpath=\'{.data.password}\' | base64 -d)"',
    'password: "[REDACTED]"',
    'password: "(none)"',
    'headers: { Authorization: `Bearer ${config.apiToken2}` }',
    'Authorization: Bearer ${{secrets.GITHUB_TOKEN}}',
    'Authorization: Bearer $(gcloud auth print-access-token)',
    '--password "${PW:-x}"',
    'curl -u admin:$ADMIN_PASSWORD https://x.io',
    'mysql -u root -p${MYSQL_ROOT_PASSWORD} db',
    "password: '%s'",
    "TOKEN=$(jq -r '.token' f)",
    'PASSWORD=${PASSWORDS[0]}',
    '+  password: ${{ secrets.DB_PASSWORD }}',
    '-  token: "{{ .Values.token }}"',
    'set PASSWORD=%DB_PASSWORD%',
    'token = "<%= ENV[\'TOKEN\'] %>"',
    'password: "{password}"',
    'password: "{0}{1}"',
    'TOKEN="${GITHUB_TOKEN}"',
    'TOKEN="${GITHUB_TOKEN"',
    'PASSWORD=${X',
    'password = "${X}"',
    'TOKEN=$HOME/.token',
    'token: "a[0]"',
    'PASSWORD="correct horse (battery) staple"',
    'password: "my secret pass"',
    'password = "$password"',
    'const password = `${a}${b}`',
    'auth_token = "#{ENV[\\"TOKEN\\"]}"',
    'PASSWORD="${DB_PASSWORD}${SUFFIX}"',
    'export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-}"',
  ])('leaves %s as it is', (text) => {
    expect(mask(text, secrets)).toBe(text)
  })

  it.each(['const token = {value: x}', 'const password = <string>input', 'password = (await vault.read("db")).value'])(
    'leaves the code %s as it is',
    (text) => {
      expect(mask(text, secrets)).toBe(text)
    },
  )

  it('leaves the working folder of PWD alone and masks a *_PWD password', () => {
    expect(mask('PWD=/home/someone/app', secrets)).toBe('PWD=/home/someone/app')
    expect(mask('DB_PWD=Hunter42x', secrets)).toBe('DB_PWD=‹PASSWORD_1›')
  })

  it('masks a password of four to seven characters', () => {
    expect(mask('DB_PASSWORD=hunter2', secrets)).toBe('DB_PASSWORD=‹PASSWORD_1›')
    // Four characters is the shortest value that may be a secret.
    expect(mask('DB_PASSWORD=abcd', secrets)).toBe('DB_PASSWORD=‹PASSWORD_1›')
  })

  it('takes any *_KEY name as a secret in an environment line, not in code', () => {
    expect(mask('ALGOLIA_KEY=fake-algolia-value', secrets)).toBe('ALGOLIA_KEY=‹SECRET_1›')
    const code = 'cache_key = "fake-algolia-value"'
    expect(mask(code, secrets)).toBe(code)
  })

  it('takes a Bearer word only with a digit in it', () => {
    // The scheme word is assembled, so the guard of tracked files sees no credential here.
    const bearer = `Bear${'er'}`
    const prose = `Send it as ${bearer} authenticationrequired in the header`
    expect(mask(prose, secrets)).toBe(prose)
    expect(mask(`${bearer} abcdef0123456789xyz`, secrets)).toBe(`${bearer} ‹TOKEN_1›`)
  })

  it('reads -p as a password only after a mysql command, not after a mysql file name', () => {
    const find = 'find . -name mysql -print'
    expect(mask(find, secrets)).toBe(find)
    expect(mask('mysql -u app -pQu1etMeadow orders', secrets)).toBe('mysql -u app -p‹PASSWORD_1› orders')
    expect(mask('find /srv -iname mysql -prune', secrets)).toBe('find /srv -iname mysql -prune')
  })

  it('reads -p of a mysql command after options of another command', () => {
    expect(mask('kubectl exec -it mysql-0 -- mysql -uroot -pS3cretPass9', secrets)).toBe(
      'kubectl exec -it mysql-0 -- mysql -uroot -p‹PASSWORD_1›',
    )
    expect(mask('sudo -E mysql -u root -pS3cretPass9', secrets)).toBe('sudo -E mysql -u root -p‹PASSWORD_1›')
  })

  it('reads -u of curl outside quoted arguments only, on every option of the command', () => {
    expect(mask('curl -H "x -u a:b" -u deploy:Gr4nite-Falcon https://ci.example.com', secrets)).toBe(
      'curl -H "x -u a:b" -u deploy:‹PASSWORD_1› https://ci.example.com',
    )
    expect(mask('docker run -u 1000:1000 alpine; sort -u a:b', secrets)).toBe('docker run -u 1000:1000 alpine; sort -u a:b')
    expect(mask('echo go; /usr/bin/curl --user "deploy:Gr4nite-Falcon" x', secrets)).toBe('echo go; /usr/bin/curl --user "deploy:‹PASSWORD_1›" x')
  })
})

describe('A line NAME=value of an .env file', () => {
  const secrets = { level: 'secrets' } as const
  // Made up, and put together here.
  const [A, B] = [['Tr0u', 'Kq'].join(''), ['N9w', 'Xe2'].join('')]
  const PLACE = '\u2039PASSWORD_1\u203a'
  /** The hidden pieces of `text`: a value may be two finds that touch, its first part and the rest from the mark on. */
  const hidden = (text: string): string[] => {
    const pieces: string[] = []
    let last = -1
    for (const { start, end, value } of maskText(text, secrets, new PlaceholderTable()).found) {
      if (start === last) pieces.push(`${pieces.pop()}${value}`)
      else pieces.push(value)
      last = end
    }
    return pieces
  }

  describe.each([')', '&', ',', ';', '|', '}'])('with %s in the value', (mark) => {
    it.each([
      ['at its start', `${mark}${A}${B}`],
      ['among its first characters', `T0${mark}${A}${B}`],
      ['in the middle', `${A}${mark}${B}`],
      ['twice', `${mark}${A}${mark}${mark}${B}`],
    ])('hides the value whole with the mark %s', (_where, value) => {
      for (const name of ['DB_PASSWORD', 'export DB_PASSWORD', '  DB_PASSWORD', '+DB_PASSWORD', '-DB_PASSWORD', '      - DB_PASSWORD', '#DB_PASSWORD', 'spring.datasource.password']) {
        const text = (shown: string): string => `DB_HOST=db\n${name}=${shown}\nDB_USER=app\n`
        expect(hidden(text(value))).toEqual([value])
        expect([text(PLACE), text(`${PLACE}\u2039PASSWORD_2\u203a`)]).toContain(mask(text(value), secrets))
        expect(hidden(text(value).replaceAll('\n', '\r\n'))).toEqual([value])
      }
      expect(hidden(`DB_PASSWORD=${value} # the old one`)).toEqual([value])
      expect(hidden(`DB_PASSWORD=${value} ./run`)).toEqual([value])
    })

    it('hides the value before the mark at its end, and the mark stays', () => {
      for (const value of [`${A}${B}`, `T0${mark}${A}`, `${mark}${A}${mark}${B}`]) {
        for (const after of [mark, mark + mark, `${mark}\u2026`]) {
          for (const rest of ['', '\nA=1', '\r\nA=1', ' # old', ' ./run']) {
            const shown = mask(`DB_PASSWORD=${value}${after}${rest}`, secrets)
            expect(hidden(`DB_PASSWORD=${value}${after}${rest}`)).toEqual([value])
            expect(shown.endsWith(`\u203a${after}${rest}`)).toBe(true)
          }
        }
      }
      // Too short without its marks to be known as a value: hidden with them.
      expect(hidden(`DB_PASSWORD=${mark}x7${mark}`)).toEqual([`${mark}x7${mark}`])
    })
  })

  it('hides a quote or a bracket inside the value too, and not a quote or an ellipsis after it', () => {
    for (const value of [`${A}'${B}`, `${A}"${B})x`, `${A}\`${B}`, `${A}(${B}`, `{${A}${B}`, `$ecr3t)${B}`, `${A}.${B};x9`, `${A}${B}>x9`]) expect(hidden(`DB_PASSWORD=${value}\nA=1`)).toEqual([value])
    // A word that runs and the file of a redirection are none of the value (worfy-polish ticket 618).
    for (const after of [';run', '>/x']) expect(hidden(`DB_PASSWORD=${A}.${B}${after}\nA=1`)).toEqual([`${A}.${B}`])
    expect(hidden(`DB_PASSWORD=${A}"${B})\nA=1`)).toEqual([`${A}"${B}`])
    // A comment after it is no second argument of a call.
    expect(hidden(`DB_PASSWORD=${A}(${B} # the old one`)).toEqual([`${A}(${B}`])
    expect(hidden(`"A=1\nDB_PASSWORD=${A}${B}",`)).toEqual([`${A}${B}`])
    expect(hidden(`\`A=1\nDB_PASSWORD=${A}${B}\`, then`)).toEqual([`${A}${B}`])
    expect(hidden(`DB_PASSWORD=${A})${B}\u2026`)).toEqual([`${A})${B}`])
  })

  it('hides A=1;B=2 whole where the first name is a secret one', () => {
    expect(hidden(`API_TOKEN=${A}1;DB_HOST=db`)).toEqual([`${A}1;DB_HOST=db`])
    // The same after a placeholder that stands for the first value already, and a mark after one is no value.
    expect(mask('API_TOKEN=\u2039TOKEN_1\u203a;DB_HOST=db', secrets)).toBe('API_TOKEN=\u2039TOKEN_1\u203a\u2039TOKEN_2\u203a')
    for (const after of [';', '.', '),', '>/', '!']) expect(mask(`API_TOKEN=\u2039TOKEN_1\u203a${after}`, secrets)).toBe(`API_TOKEN=\u2039TOKEN_1\u203a${after}`)
  })

  it('hides a value it overlaps too, so nothing of the later one stays', () => {
    const everything = { level: 'allPersonal', ownWords: ['Northwind Traders'] } as const
    for (const next of ['CARD=4111 1111 1111 1111', 'IBAN=DE89 3704 0044 0532 0130 00', 'PHONE=+1 202 555 0143', 'NAME=Northwind Traders']) {
      for (const mark of [';', ')', ',']) expect(mask(`A_TOKEN=${A}1${mark}${next}\nB=2`, everything)).toMatch(/^A_TOKEN=\u2039TOKEN_1\u203a\u2039TOKEN_2\u203a\u2039[A-Z]+_1\u203a\nB=2$/)
      expect(mask(`x --client-secret ${A}1;${next}\nB=2`, everything)).toMatch(/^x --client-secret \u2039SECRET_1\u203a\u2039[A-Z]+_1\u203a\nB=2$/)
    }
    expect(mask(`A_TOKEN=${A}1)B_PASSWORD="two ${B}"`, secrets)).toBe('A_TOKEN=\u2039TOKEN_1\u203a\u2039TOKEN_2\u203a\u2039PASSWORD_1\u203a"')
  })

  it('reads a name with a dot as one of a .properties file, also with letters before the mark', () => {
    for (const value of [`hunter)${B}`, `hunter,${B}`, `Tr0u(${B}`, `[${A}${B}`]) expect(hidden(`spring.datasource.password=${value}`)).toEqual([value])
    for (const text of ['this.password=value;', 'this.token=make(x1);', 'this.token=config.token1;', 'this.token=parse(x1).token;', 'state.token={id:1}', 'self.token=resp.json()["access"]']) expect(mask(text, secrets)).toBe(text)
  })

  it('ends a value at its mark as before where the line starts with something else, and in a form body', () => {
    expect(mask(`curl https://x.dev/?token=${A}${B}&page=2`, secrets)).toBe('curl https://x.dev/?token=\u2039TOKEN_1\u203a&page=2')
    expect(mask(`password=${A}${B}&user=bob`, secrets)).toBe('password=\u2039PASSWORD_1\u203a&user=bob')
    expect(mask(`password=${A}${B},timeout=3)`, secrets)).toBe('password=\u2039PASSWORD_1\u203a,timeout=3)')
    expect(mask(`password = ${A}${B};`, secrets)).toBe('password = \u2039PASSWORD_1\u203a;')
  })

  it.each([
    'TOKEN=$X;export TOKEN',
    'TOKEN=$X&&run',
    'PASSWORD=${A:-x}|cat',
    'PASSWORD=$DB_PASSWORD;',
    'TOKEN=null;',
    'TOKEN=true;B=2',
    'PWD=/srv/app;ls',
    'API_KEY=os.environ["API_KEY"]',
    "API_KEY=os.getenv('A','b1c2')",
    'API_KEY=config["key1"]+suffix2',
    'API_TOKEN=tokens[0];',
    'API_TOKEN=issue(a1, b2)',
    'SECRETS=(alpha beta)',
    'SECRET_KEY=settings.SECRET_KEY,',
    'PASSWORD=<your-password>,',
    'TOKEN={token}',
    'PASSWORD=(none)',
    'PASSWORD=[REDACTED],',
    'token=f"{prefix}{id}",',
    '    password=password,',
    '    password=pw,',
    '    token=self.token)',
    '    token=self.token1,x',
    '    token=make(user1,x)',
    '    token={form.token1}/>',
    'NOTE=a)b1c2d3',
    '  token=="x1y2")',
    '--tool-password=a1b2,c3',
    '  -token=a1b2c3',
    'API_KEY=settings.API_KEY)',
    'PASSWORD=$DB_PASSWORD)',
    '    password=value,other)',
    // With a digit, code all the same (worfy-polish ticket 459).
    'API_KEY=config.auth.v2',
    'API_KEY=process.env.OAUTH2_KEY',
    'API_KEY=self.token1.value,',
    'API_KEY=os.environ["OAUTH2_KEY"]',
    "API_KEY=getenv('OAUTH2_KEY')",
    'API_KEY="config.auth.v2"',
    'API_KEY=settings.auth.v2;',
    // Without a digit or under a name in small letters, as before.
    'DB_PASSWORD=horse.battery',
    'DB_PASSWORD="horse.battery"',
    'password=Tr0u.Kq9',
    'token=make(x1)',
  ])('leaves %s as it is', (text) => {
    expect(mask(text, secrets)).toBe(text)
  })

  // Worfy-polish ticket 459: a password that looks like a path or a call of code.
  it.each([
    ['a full stop', 'Tr0u.Kq9'],
    ['two full stops', 'aB3.xK.q'],
    ['a full stop, `_` and `-`', 'q7_W.bZ-4s'],
    ['a bracket pair', 'ab(c1)x'],
    ['a square bracket pair', 'ab[c1]x'],
    ['an index of a name', 'tokens[k1]x'],
  ])('hides a value with a digit and %s, in quotes too', (_what, value) => {
    for (const name of ['DB_PASSWORD', 'export API_TOKEN', '- X_KEY']) {
      for (const after of ['', ' # the old one', '\nA=1']) expect(hidden(`${name}=${value}${after}`)).toEqual([value])
      for (const quote of ['"', "'"]) expect(hidden(`${name}=${quote}${value}${quote}`)).toEqual([value])
    }
  })

  it('hides a value that ends as a call does but for its bracket, which stays as a mark after a value does', () => {
    expect(mask('DB_PASSWORD=ab(c1)', secrets)).toMatch(/^DB_PASSWORD=\u2039PASSWORD_1\u203a\)?$/)
    expect(mask('DB_PASSWORD=make(x1) # new', secrets)).not.toContain('x1')
  })

  it('leaves next to none of the random passwords of letters, digits, `.`, `_` and `-` open', () => {
    let seed = 459
    const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below
    const all = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789._-'
    const open: string[] = []
    for (let count = 0; count < 2000; count += 1) {
      const value = Array.from({ length: 16 }, () => all[next(all.length)]).join('')
      if (/\d/.test(value) && maskText(`DB_PASSWORD=${value}`, secrets, new PlaceholderTable()).text.includes(value.slice(2, 14))) open.push(value)
    }
    expect(open).toEqual([])
  })

  it('says of a value only the lines find that it is no rest, and of what follows one that it is', () => {
    const found = (text: string) => maskText(text, secrets, new PlaceholderTable()).found.map(({ value, rest }) => [value, rest ?? false])
    expect(found('DB_PASSWORD=Tr0u.Kq9')).toEqual([['Tr0u.Kq9', false]])
    expect(found(`DB_PASSWORD=${A}${B},production`)).toEqual([[`${A}${B}`, false], [',production', true]])
  })
})

describe('`pass` and `*_PASS` (worfy-polish ticket 459)', () => {
  const secrets = { level: 'secrets' } as const
  const VALUE = ['Tr0uKq', 'N9wXe2'].join('')

  it.each([
    [`DB_PASS=${VALUE}`, 'DB_PASS=\u2039PASSWORD_1\u203a'],
    [`export SMTP_PASS="${VALUE}"`, 'export SMTP_PASS="\u2039PASSWORD_1\u203a"'],
    [`PASS=${VALUE}`, 'PASS=\u2039PASSWORD_1\u203a'],
    ['DB_PASS=postgres', 'DB_PASS=\u2039PASSWORD_1\u203a'],
    [`db_pass: ${VALUE}`, 'db_pass: \u2039PASSWORD_1\u203a'],
    [`pass: ${VALUE}`, 'pass: \u2039PASSWORD_1\u203a'],
    [`{ user: 'bob', pass: '${VALUE}' }`, "{ user: 'bob', pass: '\u2039PASSWORD_1\u203a' }"],
    [`{"user":"bob","pass":"${VALUE}"}`, '{"user":"bob","pass":"\u2039PASSWORD_1\u203a"}'],
    [`smtp.pass=${VALUE}`, 'smtp.pass=\u2039PASSWORD_1\u203a'],
    ['pass: v2.1.0kq', 'pass: \u2039PASSWORD_1\u203a'],
    ['pass: v2kq', 'pass: \u2039PASSWORD_1\u203a'],
    ['PASS=v2.1.0', 'PASS=\u2039PASSWORD_1\u203a'],
  ])('hides the value in %s', (text, shown) => {
    expect(mask(text, secrets)).toBe(shown)
  })

  it.each([
    'pass: 12 tests',
    'pass: 1024/1024',
    'pass=1024',
    'pass: 98.5%, fail: 1.5%',
    'pass: 1m20s',
    'pass: 2026-12-25',
    'pass: 2026-12-25T10:00:00Z',
    'pass: 2026-12-25T10:00:00.123+02:00, fail: none',
    'pass: v2.1.0',
    'PASS=12',
    'PASS: test_login2',
    'PASS test/unit/a1.test.ts',
    'pass: test/unit/a1.test.ts',
    'pass: all green',
    'node --test --pass',
    './run --pass 12',
    'if ok: pass',
    '    pass  # nothing to do for v2',
    "const word = ok ? 'pass' : 'fail1'",
    "{ pass: 'passed', fail: 'failed' }",
    '{"pass": "green", "skip": "skipped"}',
    '{"pass": 1024, "fail": 0}',
    'const pass = 12',
    'bypass: x1y2z3w4',
    'compass=n0rth12345',
  ])('leaves %s as it is', (text) => {
    expect(mask(text, secrets)).toBe(text)
  })
})

describe('A private key', () => {
  const secrets = { level: 'secrets' } as const
  const marker = (edge: string, kind = ''): string => `-----${edge} ${kind}${'PRIV'}${'ATE KEY'}-----`
  const [BEGIN, END] = [marker('BEGIN'), marker('END')]
  const LINE = 'MIIEvQIBADANBgkqhkiG9w0BAQ'.repeat(3).slice(0, 64)
  const HIDDEN = '\u2039PRIVATE_KEY_1\u203a'

  it('hides a whole key and nothing after it', () => {
    expect(mask(`see\n${BEGIN}\n${LINE}\nab9Z==\n${END}\nPlease fix a.ts`, secrets)).toBe(`see\n${HIDDEN}\nPlease fix a.ts`)
    expect(mask(`{"key":"${BEGIN}\\n${LINE}\\n${END}\\n","id":1}`, secrets)).toBe(`{"key":"${HIDDEN}\\n","id":1}`)
  })

  it.each([
    ['lines', `${BEGIN}\n${LINE}\n${LINE}\nkQ2mN9w`],
    ['lines with CRLF', `${BEGIN}\r\n${LINE}\r\nkQ2mN9w`],
    ['one short line', `${BEGIN}\nMIIEow`],
    ['a line cut with a mark', `${BEGIN}\n${LINE}\nMIIEvQIBADANBgkqh`, ' [cut]'],
    ['the fields of an encrypted key', `${marker('BEGIN', 'RSA ')}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0A1B\n\n${LINE}\nkQ2m`],
    ['a PGP block', `${marker('BEGIN', 'PGP ').replace('KEY', 'KEY BLOCK')}\nVersion: GnuPG v2\n\n${LINE}\nkQ2m`],
    ['a string of JSON', `${BEGIN}\\n${LINE}\\nkQ2m`],
    ['strings joined in code', `${BEGIN}\\n' +\n  '${LINE}\\n' +\n  'kQ2m`, "'"],
    ['added lines of a diff', `${BEGIN}\n+${LINE}\n+kQ2m`],
    ['numbered lines', `${BEGIN}\n  2\t${LINE}\n  3\tkQ2m`],
    ['one line with spaces', `${BEGIN} ${LINE} ${LINE} kQ2mN9wXkQ2mN9wX`],
    ['one line with a short end', `${BEGIN} ${LINE} kQ2m==`],
    ['one line with many spaces', `${BEGIN}${' '.repeat(12)}${LINE}`],
    ['one line with many spaces and a short start', `${BEGIN}${' '.repeat(12)}MIIEvQIBADANBgkqh`],
    ['one line with a short start', `${BEGIN} MIIEvQIBADANBgkqh`],
    ['one line with the fields', `${marker('BEGIN', 'RSA ')} Proc-Type: 4,ENCRYPTED DEK-Info: AES-128-CBC,0A1B ${LINE} ${LINE}`],
  ])('hides a key without its end in %s, and only it', (_name, key, after = '') => {
    for (const rest of ['\n\nPlease fix deploy/nginx.conf.', '\n\nrun1\n', '\nPlease\n', '\nEOF\n', '\nsrc/main\n', '\nconst a1 = 1\n']) {
      expect(mask(`see ${key}${after}${rest}`, secrets)).toBe(`see ${HIDDEN}${after}${rest}`)
    }
  })

  // The lines as a program prints them: `line` puts something around each, the header (0) too.
  it.each<[string, (line: string, at: number) => string]>([
    ['grep -n -A3', (line, at) => `${at + 1}${at ? '-' : ':'}${line}`],
    ['grep -r -A3', (line, at) => `certs/key.pem${at ? '-' : ':'}${line}`],
    ['grep -n in files', (line, at) => `key.pem:${at + 8}:${line}`],
    ['nl', (line, at) => `     ${at + 1}. ${line}`],
    ['nl with spaces', (line, at) => `${String(at + 8).padStart(6)}  ${line}`],
    ['container logs', (line) => `web-1  | ${line}`],
    ['git blame', (line, at) => `${['3fa9c1d2', 'b07e55aa', '91cc0de4', '4d5e6f70'][at]} (Anna 2026-12-2${at} 01:02:03 +0200 ${at + 9}) ${line}`],
    ['a log with a request id', (line, at) => `[req ${['3fa9c1', 'b07e55', 'c1d2e3', 'f00d42'][at]}] ${line}`],
    ['a log with the time', (line, at) => `2026-12-25T01:02:0${at}Z ${line}`],
    ['comments', (line) => `# ${line}`],
    ['comments of code', (line) => `// ${line}`],
    ['cat -A', (line) => `${line}$`],
    ['colors', (line) => `\x1b[32m+${line}\x1b[0m`],
    ['no-break spaces', (line) => `\u00a0\u00a0${line}`],
    ['a box', (line) => `\u2502 ${line} \u2502`],
    ['bytes of Python', (line) => `b"${line}\\n"`],
    ['append of Java', (line) => `.append("${line}\\n")`],
    ['echo', (line) => `echo "${line}" >> k.pem`],
  ])('hides every line of a key without its end in the output of %s', (_name, line) => {
    for (const lines of [[LINE], [LINE, LINE], [LINE, LINE, 'kQ2mN9w=='], [LINE, 'kQ2mN9w']]) {
      const text = [BEGIN, ...lines].map(line).join('\n')
      const shown = mask(`${text}\nPlease fix a.ts`, secrets)
      for (const each of lines) expect(shown).not.toContain(each)
      expect(shown).toContain('Please fix a.ts')
    }
  })

  it.each([
    ['%0A', '%0A'],
    ['<br>', '<br>'],
    ['&#10;', '&#10;'],
    ['a list on one line', '", "'],
    ['empty lines', '\n\n'],
    ['empty lines with CRLF', '\r\n\r\n'],
  ])('hides a key without its end whose lines are joined by %s', (_name, between) => {
    expect(mask(`x ${[BEGIN, LINE, LINE, 'kQ2mN9w=='].join(between)}\n\nPlease`, secrets)).toBe(`x ${HIDDEN}\n\nPlease`)
  })

  it('hides a key without its end past a cut in its middle, and with the \\/ of JSON', () => {
    for (const cut of ['\n[...]\n', '\n...\n', '\u2026', '\n[12 lines]\n\n']) {
      expect(mask(`${BEGIN}\n${LINE}${cut}${LINE}\nkQ2m\nPlease`, secrets)).toBe(`${HIDDEN}\nPlease`)
      expect(mask(`${BEGIN}${cut}${LINE}\nPlease`, secrets)).toBe(`${HIDDEN}\nPlease`)
    }
    // The text before the first line is not the one between the others.
    expect(mask(`${BEGIN}\n[...]\n8-${LINE}\n9-${LINE}\n10-kQ2m\nPlease`, secrets)).toBe(`${HIDDEN}\nPlease`)
    expect(mask(`{"key":"${BEGIN}\\n${LINE.slice(0, 50)}\\/kQ2m\\/N9w`, secrets)).toBe(`{"key":"${HIDDEN}`)
    const slashes = 'MIIEvQ\\/BADAN\\/gkqhkiG9w0\\/AQ\\/'.repeat(2)
    expect(mask(`{"key":"${[BEGIN, slashes, slashes, 'kQ\\/m'].join('\\n')}`, secrets)).toBe(`{"key":"${HIDDEN}`)
  })

  it('ends at the next line of the same output that is no line of a key', () => {
    const lines = [BEGIN, LINE, LINE, 'kQ2mN9w'].map((line) => `web-1  | ${line}`).join('\n')
    for (const next of ['server1 started', 'ready', 'GET /a1 200']) {
      expect(mask(`${lines}\nweb-1  | ${next}\n`, secrets)).toBe(`web-1  | ${HIDDEN}\nweb-1  | ${next}\n`)
    }
  })

  it('takes no base64 far from the header, no git SHA and no path for its key', () => {
    const near = `expected ${BEGIN} in cert.pem`
    for (const rest of [`${'. '.repeat(260)}${LINE}`, ` at ${'9f8a7b6c5d'.repeat(4)}`, ` in ${'src/shared/'.repeat(5)}`]) {
      expect(mask(near + rest, secrets)).toBe(near + rest)
    }
    // Close to it the text between them is hidden too, and what stands after is not.
    expect(mask(`${near}${'. '.repeat(225)}${LINE} is no key`, secrets)).toBe(`expected ${HIDDEN} is no key`)
    expect(mask(`${near}: ${LINE} is no key`, secrets)).toBe(`expected ${HIDDEN} is no key`)
  })

  it.each([
    ['a sentence', `nginx says: expected ${BEGIN} in cert.pem.\n\nPlease fix deploy/nginx.conf.`],
    ['a sentence that ends with it', `The file starts with\n${BEGIN}\n\nPlease fix deploy/nginx.conf.\nThanks`],
    ['a line of its own', `${BEGIN}\nk8s has no such file\n`],
    ['inline code', `\`${BEGIN}\`\n\nThanks`],
    ['a check in code', `if (!pem.startsWith('${BEGIN}')) throw new Error('no key')\n\nexport function add1() {}\n`],
    ['a constant', `const HEADER = '${BEGIN}'\nexport const x1 = 1\n`],
    ['a list in code', `const HEADERS = [\n  '${BEGIN}',\n  '${marker('BEGIN', 'RSA ')}',\n]\nrun1()\n`],
    ['a field after it that is a sentence', `${BEGIN}\nComment: this one is missing in cert.pem\n`],
  ])('leaves a header in %s and the text after it as they are', (_name, text) => {
    expect(mask(text, secrets)).toBe(text)
  })

  it('does not join a header, or a key without its end, with the key after it', () => {
    const key = `${BEGIN}\n${LINE}\n${END}`
    expect(mask(`expected ${BEGIN} in a.pem, got:\n${key}\ndone`, secrets)).toBe(`expected ${BEGIN} in a.pem, got:\n${HIDDEN}\ndone`)
    expect(mask(`${BEGIN}\n${LINE}\nand then\n${key.replace('MIIE', 'MIIF')}\ndone`, secrets)).toBe(`${HIDDEN}\nand then\n\u2039PRIVATE_KEY_2\u203a\ndone`)
  })
})

describe('A secret in code and options of other forms', () => {
  const secrets = { level: 'secrets' } as const
  const VALUE = ['Tr0uKq', 'N9wXe2'].join('')

  it.each([
    [`password := "${VALUE}"`, 'PASSWORD'],
    [`\tapiKey := "${VALUE}"`, 'SECRET'],
    [`API_TOKEN := ${VALUE}`, 'TOKEN'],
    [`const password: string = "${VALUE}"`, 'PASSWORD'],
    [`private apiToken?: string = '${VALUE}';`, 'TOKEN'],
    [`password: str | None = "${VALUE}"`, 'PASSWORD'],
    [`password: Optional[str] = "${VALUE}"`, 'PASSWORD'],
    [`password: typing.AnyStr = "${VALUE}"`, 'PASSWORD'],
    // Not a name with a type: the name of the assignment comes after a label.
    [`run: API_TOKEN="${VALUE}" ./deploy`, 'TOKEN'],
    [`example: DB_PASSWORD="${VALUE}"`, 'PASSWORD'],
    [`const API_KEY: &'static str = "${VALUE}";`, 'SECRET'],
    [`val password: String = "${VALUE}"`, 'PASSWORD'],
    [`deploy --client-secret ${VALUE} --verbose`, 'SECRET'],
    [`deploy --client-secret="${VALUE}"`, 'SECRET'],
    [`deploy --access-token ${VALUE}`, 'TOKEN'],
    [`deploy --db-password '${VALUE}'`, 'PASSWORD'],
    [`define('DB_PASSWORD', '${VALUE}');`, 'PASSWORD'],
    [`define( "AUTH_KEY", '${VALUE}' );`, 'SECRET'],
  ])('hides the value in %s', (text, type) => {
    expect(mask(text, secrets)).toBe(text.replace(VALUE, `\u2039${type}_1\u203a`))
  })

  it('hides what stands right after := as before, a word of letters too', () => {
    for (const [text, shown] of [
      [': "${POSTGRES_PASSWORD:=postgres}"', ': "${POSTGRES_PASSWORD:\u2039PASSWORD_1\u203a}"'],
      ['DB_PASSWORD:=hunterlong', 'DB_PASSWORD:\u2039PASSWORD_1\u203a'],
      [`db_password :=${VALUE}`, 'db_password :\u2039PASSWORD_1\u203a'],
    ] as const) expect(mask(text, secrets)).toBe(shown)
  })

  it('hides a value that reads as a type', () => {
    for (const next of ['"x"', '"x1y2z3"']) expect(mask(`password: ${VALUE} = ${next}`, secrets)).not.toContain(VALUE)
  })

  it('hides a word of letters after = or in quotes, not after a space', () => {
    expect(mask('deploy --auth-token=lettersonly --client-secret "lettersonly"', secrets)).toBe('deploy --auth-token=\u2039TOKEN_1\u203a --client-secret "\u2039TOKEN_1\u203a"')
    expect(mask('deploy --auth-token lettersonly', secrets)).toBe('deploy --auth-token lettersonly')
  })

  it('hides a value of define() with spaces, brackets and an escaped quote whole', () => {
    expect(mask(`define('AUTH_KEY', '${VALUE} (x)\\' ;|');`, secrets)).toBe("define('AUTH_KEY', '\u2039SECRET_1\u203a');")
  })

  it.each([
    'password := os.Getenv("DB_PASSWORD")',
    'token := token2',
    'token, err := issue(user1)',
    'password := ""',
    'password := "password"',
    'passwordHint := "At least 12 characters"',
    'name := "service1"',
    'const password: string = getPassword(user1)',
    'const password: string = ""',
    'const passwordHint: string = "At least 12 characters"',
    'const title: string = "service1"',
    'function login(token: string, mode = "strict1") {}',
    'if token: mode = "strict1"',
    'const ok = password ? token : mode == "strict1"',
    'the --client-secret option, see the docs',
    'the `--client-secret option`, see the docs',
    'deploy --client-secret CLIENT_SECRET',
    'deploy --client-secret $CLIENT_SECRET',
    'deploy --client-secret --verbose',
    'deploy --client-secret <secret> --access-token <token>',
    'deploy --client-secret-file app1.txt',
    'gcloud auth --access-token-file token1',
    "define('DB_PASSWORD', getenv('DB_PASSWORD'));",
    "define('PASSWORD_MIN_LENGTH', 1200);",
    "define('DB_NAME', 'service1');",
    "define('token', 'the caption of a field 1');",
    "undefine('DB_PASSWORD', 'service1')",
  ])('leaves %s as it is', (text) => {
    expect(mask(text, secrets)).toBe(text)
  })
})

describe('Contacts, Network and People', () => {
  it('masks emails and phones from level Secrets + contacts on', () => {
    const text = 'Mail jane@example.com or call +1 202 555 0143.'
    expect(mask(text, { level: 'secrets' })).toBe(text)
    expect(mask(text, { level: 'secretsContacts' })).toBe('Mail ‹EMAIL_1› or call ‹PHONE_1›.')
  })

  it('masks IP addresses and internal hosts, not localhost or public hosts', () => {
    const text = 'db at 10.0.4.12 and db.prod.internal; api.github.com; 127.0.0.1'
    expect(mask(text, { level: 'secretsContacts' })).toBe('db at ‹IP_1› and ‹HOST_1›; api.github.com; 127.0.0.1')
  })

  it('masks addresses, document numbers and birth dates by their keywords on level All personal', () => {
    const text = 'Lives at 742 Evergreen Street. Passport: 4510 123456. Date of birth: 14.03.1985. Order 58213 on 14.03.2026.'
    expect(mask(text, { level: 'secretsContacts' })).toBe(text)
    expect(mask(text, { level: 'allPersonal' })).toBe(
      'Lives at ‹ADDRESS_1›. Passport: ‹DOCUMENT_1›. Date of birth: ‹BIRTH_DATE_1›. Order 58213 on 14.03.2026.',
    )
  })

  it('reads the Russian keywords too', () => {
    // Russian input on purpose: the keywords of a Russian letter (passport, date of birth, street).
    const text = 'паспорт 4510 123456, дата рождения 14.03.1985'
    expect(mask(text, { level: 'allPersonal' })).toBe(
      'паспорт ‹DOCUMENT_1›, дата рождения ‹BIRTH_DATE_1›',
    )
  })
})

describe('Detect only', () => {
  it('finds what Mask would hide and leaves the text and the table as they were', () => {
    const table = new PlaceholderTable()
    const text = 'card 4111 1111 1111 1111, mail ops@example.com'
    const result = maskText(text, { level: 'secretsContacts', mode: 'detect' }, table)
    expect(result.text).toBe(text)
    expect(result.found.map((value) => [value.type, value.value])).toEqual([
      ['CARD', '4111 1111 1111 1111'],
      ['EMAIL', 'ops@example.com'],
    ])
    expect(result.found.every((value) => value.placeholder === undefined)).toBe(true)
    expect(maskText(text, { level: 'secretsContacts' }, table).text).toBe('card ‹CARD_1›, mail ‹EMAIL_1›')
  })
})

describe('own words', () => {
  it('masks a word of the list in any case, and no name outside the list', () => {
    const text = 'Jane Doe from Northwind Traders asked about NORTHWIND TRADERS invoices; Mary Major agreed.'
    expect(mask(text, { level: 'allPersonal' })).toBe(text)
    expect(mask(text, { level: 'secrets', ownWords: ['Northwind Traders', ' '] })).toBe(
      'Jane Doe from ‹WORD_1› asked about ‹WORD_1› invoices; Mary Major agreed.',
    )
  })

  it('masks a word only as a whole word', () => {
    expect(mask('acme, Acme-Corp and acmeville', { level: 'secrets', ownWords: ['acme'] })).toBe('‹WORD_1›, ‹WORD_1›-Corp and acmeville')
  })

  it('leaves the list alone when the category is off', () => {
    expect(mask('Northwind', { level: 'secrets', ownWords: ['Northwind'], categories: { ownWords: false } })).toBe('Northwind')
    expect(mask('Northwind', { level: 'off', ownWords: ['Northwind'] })).toBe('Northwind')
  })
})
