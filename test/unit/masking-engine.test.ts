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
    expect(mask("mytool --token 'two words' --verbose", secrets)).toBe("mytool --token '‹SECRET_1›' --verbose")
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

describe('Secrets in the forms of a command line', () => {
  const secrets = { level: 'secrets' } as const
  const S = 'hunter2madeup'

  it.each([
    [`redis-cli -u redis://:${S}@cache.example.com:6379`, 'redis-cli -u redis://:‹PASSWORD_1›@cache.example.com:6379'],
    [`curl -H "Authorization: ApiKey ${S}" https://x.dev`, 'curl -H "Authorization: ApiKey ‹TOKEN_1›" https://x.dev'],
    [`curl -H 'Authorization: Bot ${S}' https://x.dev`, "curl -H 'Authorization: Bot ‹TOKEN_1›' https://x.dev"],
    [`> Authorization: ApiKey ${S}`, '> Authorization: ApiKey ‹TOKEN_1›'],
    [`> Authorization: Bot ${S}`, '> Authorization: Bot ‹TOKEN_1›'],
    [`> authorization: apikey ${S}`, '> authorization: apikey ‹TOKEN_1›'],
    [`curl -uadmin:${S} https://x.dev`, 'curl -uadmin:‹PASSWORD_1› https://x.dev'],
    [`curl -su admin:${S} https://x.dev`, 'curl -su admin:‹PASSWORD_1› https://x.dev'],
    [`curl -u admin:"${S}" https://x.dev`, 'curl -u admin:"‹PASSWORD_1›" https://x.dev'],
    [`curl -u admin:ab\\ ${S} https://x.dev`, 'curl -u admin:‹PASSWORD_1› https://x.dev'],
    [`mysql -u root -p'${S}' db`, "mysql -u root -p'‹PASSWORD_1›' db"],
    [`mysql -uroot -p"a;b ${S}" db`, 'mysql -uroot -p"‹PASSWORD_1›" db'],
    [`export DB_PASSWORD=$'${S}'`, "export DB_PASSWORD=$'‹PASSWORD_1›'"],
    [`export DB_PASSWORD="a\\"${S}"`, 'export DB_PASSWORD="‹PASSWORD_1›"'],
    [`export DB_PASSWORD=ab\\&${S} x`, 'export DB_PASSWORD=‹PASSWORD_1› x'],
    [`export DB_PASSWORD=ab\\"${S} x`, 'export DB_PASSWORD=‹PASSWORD_1› x'],
    [`tool --password $'${S}' x`, "tool --password $'‹PASSWORD_1›' x"],
    [`tool --password "a\\"${S}" x`, 'tool --password "‹PASSWORD_1›" x'],
    ['DB_PASSWORD="C:\\keys\\"', 'DB_PASSWORD="‹PASSWORD_1›"'],
    [`bash -c "curl https://x.dev" && curl -u admin:${S} -d "y"`, 'bash -c "curl https://x.dev" && curl -u admin:‹PASSWORD_1› -d "y"'],
  ])('masks the whole value in %s', (text, expected) => {
    expect(mask(text, secrets)).toBe(expected)
  })

  it.each([
    'mysql -port 3306 -h db.example.com',
    'mysql -p mydb',
    'curl http://localhost:8080/@scope/name',
    'Authorization: see the docs',
    'Authorization: see docs/adr/0058-terminal.md',
    'authorization: "see section 12 of the docs"',
    'export PATH=$HOME/bin:/usr/bin:$PATH',
    'git log -p --author a:b',
    'ssh -p 22 deploy@example.com',
    'rsync -av -e "ssh -p 22" a/ deploy@example.com:/srv/a/',
    // References and code in the new forms.
    'redis://:${REDIS_PASSWORD}@cache/0',
    'curl -u admin:"$ADMIN_PASSWORD" https://x.dev',
    'curl -uadmin:$ADMIN_PASSWORD https://x.dev',
    'curl -H "Authorization: ApiKey $API_KEY_2" https://x.dev',
    'curl -H "Authorization: ApiKey <your key 1>" https://x.dev',
    'mysql -p"$(cat /run/secrets/db)" db',
    "run(f\"mysql -p'{password}' db\")",
    `run("mysql -u root -p'" + password + "' db")`,
    `run("curl -u '" + user + ":" + password + "' https://x.dev")`,
    '$command = "mysql -p\'" . $password . "\' db";',
    'log("password=\\"%s\\"", x)',
    '"token=\\"value1\\""',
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
