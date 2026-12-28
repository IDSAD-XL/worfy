// Names of secrets in other languages and of two words (worfy-polish ticket 513; src/shared/masking/names.ts). Masking hid
// `Password: ...` and let `Passwort: ...`, `API key: ...` and the Russian name go to the model. Now:
// - a value after such a name is hidden in every form a value after `password` is, when it looks like a secret;
// - an ordinary word, an amount, a date, a path or a name of code after it stays, and so does the name in a sentence;
// - what was hidden before stays hidden.
// The passwords are made up and put together when the test runs: scripts/check-personal.mjs would see a whole one.
import { describe, expect, it } from 'vitest'
import { HistoryMasker, maskedData } from '../../src/main/agent/session/masking'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { looksLikeSecret, secretNameOf } from '../../src/shared/masking/names'
import { findAllValues, findOfDetectors } from '../../src/shared/masking/pairs'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { DOTTED_PASSWORDS, HIDDEN_LINES, HIDDEN_PAIRS, MARKED_PASSWORDS, VISIBLE_PAIRS } from '../masking-pairs'
import { ms } from '../time-scale'

const SECRETS: MaskingSettings = { level: 'secrets' }
const STRONG = ['Zx81', 'kQ7mP2vT'].join('')
const mask = (text: string, settings: MaskingSettings = SECRETS): string => maskText(text, settings, new PlaceholderTable()).text

/** Names of each language by the type of the secret, in the cases and numbers a text has them in. */
const NAMES: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  Russian: {
    PASSWORD: ['Пароль', 'пароль', 'ПАРОЛЬ', 'Пароли', 'с паролем', 'для пароля', 'к паролю', 'Пароль от базы', 'Пароль root', 'Пароль тестовой учётки', 'Пароль (prod)', 'Новый пароль'],
    TOKEN: ['Токен', 'токены', 'с токеном', 'значение токена', 'Токен для CI'],
    SECRET: ['Секрет', 'Ключ доступа', 'ключи доступа', 'Ключ API', 'API-ключ', 'API ключ', 'Секретный ключ', 'с секретным ключом', 'Приватный ключ', 'Лицензионный ключ', 'Ключ шифрования', 'Учётные данные', 'Учетные данные'],
  },
  Ukrainian: {
    PASSWORD: ['Паролі', 'Пароль користувача', 'з паролем', 'для паролів'],
    TOKEN: ['Токени', 'Токен доступу'],
    SECRET: ['Ключ доступу', 'Секретні ключі', 'Ключ шифрування', 'Облікові дані'],
  },
  English: {
    PASSWORD: ['Passphrase', 'pass phrase', 'Passcode'],
    TOKEN: ['Access token', 'Access tokens', 'Refresh token for CI', 'API token'],
    SECRET: ['API key', 'API keys', 'Api Key', 'Access key', 'Secret key', 'Client secret', 'Private key', 'License key', 'API key for staging', 'API key (prod)', 'Credentials', 'creds'],
  },
  German: {
    PASSWORD: ['Passwort', 'Passwörter', 'Passwoerter', 'Kennwort', 'Datenbankpasswort', 'WLAN-Passwort', 'Passwort für die Datenbank'],
    SECRET: ['API-Schlüssel', 'API Schluessel', 'Zugangsschlüssel', 'Geheimer Schlüssel', 'Zugangsdaten'],
  },
  French: {
    PASSWORD: ['Mot de passe', 'Mots de passe', 'mdp', 'Mot de passe du serveur'],
    TOKEN: ['Jeton', "Jeton d'accès", 'Jeton d’accès'],
    SECRET: ['Clé API', "Clé d'API", 'Clé secrète', 'Clef privée', "Cle d'acces"],
  },
  Spanish: {
    PASSWORD: ['Contraseña', 'Contraseñas', 'contrasena', 'Contraseña del usuario'],
    TOKEN: ['Token de acceso'],
    SECRET: ['Clave de acceso', 'Clave API', 'Clave de la API', 'Clave secreta', 'Credenciales', 'Secreto del cliente'],
  },
  Polish: {
    PASSWORD: ['Hasło', 'Hasła', 'haslo', 'Hasło do bazy', 'Hasło administratora', 'z hasłem'],
    TOKEN: ['Token dostępu'],
    SECRET: ['Klucz API', 'Klucz dostępu', 'Tajny klucz', 'Dane logowania'],
  },
}
const EACH = Object.entries(NAMES).flatMap(([language, types]) =>
  Object.entries(types).flatMap(([type, names]) => names.map((name): [string, string, string] => [language, name, type])),
)

/** The forms of a pair: each `~` is the value, `@` the name. */
const FORMS: readonly (readonly [string, string])[] = [
  ['a text', 'Bob wrote: @: ~, and the port is 5432.'],
  ['an item of a list', '1. @: ~\n2. Port: 5432'],
  ['a line with `=`', '@ = ~'],
  ['YAML', 'db:\n  user: app\n  @: ~\n  port: 5432\n'],
  ['YAML in quotes', 'db:\r\n  @: "~"\r\n  port: 5432\r\n'],
  ['a block of YAML', 'db:\n  @: |\n    ~\n  port: 5432\n'],
  ['JSON', '{"user":"app","@":"~","port":5432}'],
  ['JSON in a string of JSON', '{"body":"{\\"@\\":\\"~\\"}"}'],
  ['a bold name', '- **@:** ~\n- **Port:** 5432'],
  ['a name in bold and a value in code', '**@**: `~`'],
  ['a table of Markdown', '| Login | @ |\n|---|---|\n| bob | ~ |'],
]

describe('a value after a name of a secret in another language or of two words', () => {
  it.each(EACH)('%s: %s', (_language, name, type) => {
    for (const [title, form] of FORMS) {
      const text = form.replace('@', name)
      expect(mask(text.replaceAll('~', STRONG)), title).toBe(text.replaceAll('~', `‹${type}_1›`))
    }
  })

  it.each(EACH)('%s: %s with its accents decomposed (NFD) and in capitals', (_language, name, type) => {
    for (const each of [name.normalize('NFD'), name.normalize('NFD').toUpperCase(), name.toUpperCase()]) expect(mask(`${each}: ${STRONG}`), each).toBe(`${each}: ‹${type}_1›`)
  })

  it.each([
    ['пароль', 'PASSWORD'],
    ['секретный_ключ', 'SECRET'],
    ['ключ_доступу', 'SECRET'],
    ['passwort', 'PASSWORD'],
    ['Datenbankpasswort', 'PASSWORD'],
    ['zugangsschlüssel', 'SECRET'],
    ['mot_de_passe', 'PASSWORD'],
    ['clé_api', 'SECRET'],
    ['contraseña', 'PASSWORD'],
    ['clave_de_acceso', 'SECRET'],
    ['hasło', 'PASSWORD'],
    ['klucz_api', 'SECRET'],
  ])('%s as the name of a variable, a parameter and a column', (name, type) => {
    for (const each of [name, name.toUpperCase(), name.normalize('NFD'), name.normalize('NFD').replace(/\p{M}/gu, '').replace('ł', 'l')])
      for (const form of ['@=~', 'export APP_@=~ && run', 'deploy --@=~ --force', 'https://shop.example.com/?@=~&user=bob', '@ = "~"', 'login;@\nbob;~\nann;~', "INSERT INTO users (login, @) VALUES ('bob', '~');"]) {
        const text = form.replace('@', each)
        expect(mask(text.replaceAll('~', STRONG)), text).toBe(text.replaceAll('~', `‹${type}_1›`))
      }
  })

  /** The names the forms of test/masking-pairs.ts are tried with: `password` in them is each of these. */
  const SOME = ['Пароль', 'ПАРОЛЬ', 'Пароль от базы', 'API key', 'Passwort', 'mot de passe', 'hasło', 'Credentials']
  const PASSWORD = /(?<![\w_])password(?!\w)/g
  it.each([...HIDDEN_PAIRS.map(([title, form]) => [title, form, DOTTED_PASSWORDS] as const), ...HIDDEN_LINES.map(([title, form]) => [`a line: ${title}`, form, [...DOTTED_PASSWORDS, ...MARKED_PASSWORDS]] as const)].filter(([, form]) => form.search(PASSWORD) !== -1))(
    'is hidden where one after `password` is: %s',
    (_title, form, values) => {
      for (const name of SOME)
        for (const value of values) {
          const text = form.replace(PASSWORD, name).replaceAll('~', value)
          expect(mask(text), text).not.toContain(value)
        }
    },
  )

  it.each([
    ['the marks that close a sentence', 'Er sagte: „Passwort: ~“.', STRONG],
    ['the same in Russian', 'Он написал: «Пароль: ~».', STRONG],
    ['mixed case', 'Passwort: ~', ['qWe', 'RtYui'].join('')],
    ['mixed case and an exclamation mark', 'Passwort: ~', ['qWe', 'RtYui!'].join('')],
    ['a word and a number, as a licence has', 'Passwort: ~', ['Sommer', '2.0'].join('-')],
    ['mixed case, a mark and more', 'Passwort: ~', ['qWeRtYui', 'Zx81'].join(';')],
    ['a capital after every small letter', 'Пароль: ~', ['AbCdE', 'fGhIj'].join('')],
    ['a mark inside', 'Mot de passe : ~', ['red', '#', 'kestrel'].join('')],
    ['digits alone, after the name of a password', 'Hasło: ~', ['1234', '5678'].join('')],
    ['four words', 'Contraseña: ~', ['correct', 'horse', 'battery', 'staple'].join('-')],
    ['an address at its end, which reads as a file', 'Пароль: ~', ['Tr0u', 'box.example.md'].join('@')],
    ['a word of code and more in a variable in capitals', 'export PASSWORT=~ && run', ['auth', 'db2x'].join('.')],
    ['Russian letters', 'Пароль: ~', ['Воробей', '81'].join('')],
  ])('%s', (_title, form, value) => {
    expect(mask(form.replace('~', value))).toBe(form.replace('~', '‹PASSWORD_1›'))
  })

  it.each([
    ['Hier ist der API-Schlüssel: ~', 'SECRET'],
    ['der API Key: ~', 'SECRET'],
    ['Der private Schlüssel: ~', 'SECRET'],
    ['| Login | Der API-Schlüssel |\n|---|---|\n| bob | ~ |', 'SECRET'],
    ['Nowe hasła: ~', 'PASSWORD'],
    ['Twoje hasła: ~', 'PASSWORD'],
    ['Пароль БД: ~', 'PASSWORD'],
    ['Contraseña temporal: ~', 'PASSWORD'],
    ['Mot de passe root : ~', 'PASSWORD'],
    ['Hasło główne: ~', 'PASSWORD'],
    ["clé de l'API : ~", 'SECRET'],
    ['API\u00a0key: ~', 'SECRET'],
    ['mot\u00a0de\u202fpasse\u00a0: ~', 'PASSWORD'],
    ['Zu\u00adgangs\u00addaten: ~, und so weiter', 'SECRET'],
    ['A\u00adb.\nPass\u00adwort: ~, API\u00a0key', 'PASSWORD'],
  ])('a name with an article, an adjective or a mark nobody sees: %s', (form, type) => {
    expect(mask(form.replace('~', STRONG))).toBe(form.replace('~', `‹${type}_1›`))
  })

  it.each([
    ['a UUID', ['3f2a10', '-9b41-4c1d-8a', '0-9e7Kq9x'].join('')],
    ['a licence', ['QW0-9', 'ABCDE', 'FGHJK'].join('-')],
    ['small letters', ['3f20-9b4a', 'z7a'].join('-')],
  ])('%s with `0-9` inside is no class of characters', (_title, value) => {
    expect(mask(`API key: ${value}`)).toBe('API key: ‹SECRET_1›')
  })

  it('Base64 that starts with a slash is no path', () => {
    const value = ['/Ab3dEfGh1jKlMnOp', '/rStUvWxYz0123456789abc'].join('')
    expect(mask(`API key: ${value}`)).toBe('API key: ‹SECRET_1›')
    for (const path of ['/etc/keys/api2', '/etc/ssl/clients/keychains/Login2Database']) expect(mask(`API key: ${path}`)).toBe(`API key: ${path}`)
  })

  it('digits alone: right after the name of a password, six of them behind more words, sixteen after any name', () => {
    const digits = ['1234', '5678'].join('')
    for (const name of ['Пароль от почты', 'Passwort für den Server', 'Mot de passe du serveur ']) expect(mask(`${name}: ${digits}`), name).toBe(`${name}: ‹PASSWORD_1›`)
    expect(mask('Пароль: 4169')).toBe('Пароль: ‹PASSWORD_1›')
    expect(mask(`API key: ${digits}${digits}`)).toBe('API key: ‹SECRET_1›')
    expect(mask(`Токен: ${digits}${digits}`)).toBe('Токен: ‹TOKEN_1›')
    expect(mask(`{"mdp": ${digits}}`)).toBe('{"mdp": ‹PASSWORD_1›}')
    // Exactly six, and exactly sixteen.
    expect(mask(`Пароль от почты: ${digits.slice(2)}`)).toBe('Пароль от почты: ‹PASSWORD_1›')
    expect(mask(`Пароль от почты: ${digits.slice(3)}`)).toBe(`Пароль от почты: ${digits.slice(3)}`)
    // Behind a plural with more words they are a count; right behind it they are hidden as after `passwords`.
    for (const name of ['Mots de passe compromis ', 'Пароли от почты', 'Passwörter für den Server', 'Contraseñas de los usuarios']) expect(mask(`${name}: 1200000`), name).toBe(`${name}: 1200000`)
    expect(mask(`Passwörter: ${digits}`)).toBe('Passwörter: ‹PASSWORD_1›')
    // In a column nothing stands between the name and the value.
    expect(mask(`login;hasło;Access key\nbob;4169;${digits}\nann;4170;${digits}${digits}`)).toBe(`login;hasło;Access key\nbob;‹PASSWORD_1›;${digits}\nann;‹PASSWORD_2›;‹SECRET_1›`)
    for (const text of ['Пароль от 5 серверов: 2024', '{"mdp": 4169, "port": 1}', `API key: ${digits}`, `Токены: ${digits}1234567`]) expect(mask(text)).toBe(text)
  })

  it('a password of letters is found with the pair of the next name on its line, and a second reading finds no more', () => {
    const letters = ['qWe', 'RtYui'].join('')
    const once = mask(`Passwort: ${letters} TOKEN=${STRONG}`)
    expect(once).toBe('Passwort: ‹PASSWORD_1› TOKEN=‹TOKEN_1›')
    expect(mask(once)).toBe(once)
  })

  it('a CSV table is read from its header, and also from one below a line of text', () => {
    for (const before of ['', 'Users, as asked:\n', 'Two users\n', 'bob\n\n', 'demo,2024,two users\n', 'Two of them, as asked;\n']) {
      const text = `${before}login,hasło\nbob,${STRONG}\nann,${STRONG}x`
      expect(mask(text), before).toBe(`${before}login,hasło\nbob,‹PASSWORD_1›\nann,‹PASSWORD_2›`)
    }
  })

  it.each([
    ['Zugänge Server;;', 'Server;Login;Passwort', 'web;bob;~'],
    ['Zugänge;;', 'Server;Login;Passwort', 'web;bob;~'],
    ['sep=;', 'Login;Passwort', 'bob;~'],
    ['Export, 2026-12-27', 'login,hasło', 'bob,~'],
    ['Export;2026-12-27', 'login;hasło', 'bob;~'],
    ['Users,passwords:', 'login,hasło', 'bob,~'],
    ['one,two,three', 'login,hasło', 'bob,~'],
    ['\u0412\u043e\u0442 \u0434\u043e\u0441\u0442\u0443\u043f\u044b, \u0441\u043e\u0445\u0440\u0430\u043d\u0438.', '\u043b\u043e\u0433\u0438\u043d,\u043f\u0430\u0440\u043e\u043b\u044c', 'bob,~'],
    ['\u0414\u043e\u0441\u0442\u0443\u043f\u044b, \u0441\u043e\u0445\u0440\u0430\u043d\u0438', '\u043b\u043e\u0433\u0438\u043d,\u043f\u0430\u0440\u043e\u043b\u044c', 'bob,~'],
  ])('a title above the header with as many delimiters is no row: %s', (title, header, row) => {
    for (const end of ['\n', '\r\n']) {
      const text = [title, header, row, row.replace('bob', 'ann')].join(end)
      expect(mask(text.replaceAll('~', STRONG))).toBe(text.replaceAll('~', '‹PASSWORD_1›'))
    }
  })

  it('the letters of a key or a token have to be mixed as no name of code mixes them', () => {
    expect(mask(`API key: ${['qWe', 'RtYuiOp'].join('')}`)).toBe('API key: ‹SECRET_1›')
  })

  it('a second reading changes nothing, and Masking that is off for secrets hides nothing', () => {
    const text = `Пароль: ${STRONG}\nAPI key: "${STRONG}x"\n`
    const once = mask(text)
    expect(once).toBe('Пароль: ‹PASSWORD_1›\nAPI key: "‹SECRET_1›"\n')
    expect(mask(once)).toBe(once)
    expect(mask(text, { level: 'off' })).toBe(text)
  })

  it('stands beside what the detectors find by themselves, and changes none of it', () => {
    const text = `Пароль: ${STRONG}a, password: ${STRONG}b\n{"API key":"${STRONG}c","token":"${STRONG}d"}\nCredentials: postgres://app:${STRONG}e@db.example.com/shop`
    expect(mask(text)).toBe('Пароль: ‹PASSWORD_2›, password: ‹PASSWORD_1›\n{"API key":"‹SECRET_1›","token":"‹TOKEN_1›"}\nCredentials: postgres://app:‹PASSWORD_3›@db.example.com/shop'.replace('PASSWORD_2', 'PASSWORD_9').replace('PASSWORD_1', 'PASSWORD_2').replace('PASSWORD_9', 'PASSWORD_1'))
    const all = new Set(['secrets'] as const)
    const found = findAllValues(text, all, [])
    for (const { start, end } of findOfDetectors(text, all, [])) expect(found).toContainEqual(expect.objectContaining({ start, end }))
  })
})

describe('an ordinary text with such a name stays as it is', () => {
  it.each([
    // A sentence.
    'пароль нужно сменить',
    'the API key is stored in the vault',
    'ключ: значение',
    'Passwort vergessen? Schritt2 hilft.',
    // An ordinary word, or a text, after the colon.
    'Пароль: обязателен',
    'Пароль: см. ADR-0128',
    'API key: required',
    'API key: read-only',
    'Passwort: Zwei-Faktor',
    'Mot de passe : obligatoire',
    'Hasło: wymagane',
    'Contraseña: obligatoria',
    'Пароль: логин+пароль',
    "credentials: 'include'",
    'Credentials: same-origin',
    // A word that names much besides secrets.
    'ключ: Zx81kQ',
    'Schlüssel: Epic1',
    'clave: id2',
    'clé: étape2',
    'klucz: wiersz2',
    // The name of a service, of a variable, of code, of a key of an issue.
    'API key: 1Password',
    'API key: GitHub',
    'Токен: OAuth2',
    'API key: OPENAI_API_KEY',
    'API key: OPENAI_KEY_2',
    'Пароль: `config.password`',
    'API key: string | null',
    'apiKeys: string[]',
    'Пароль: PROJ-1234',
    // An amount, a date, a version, an address, a path.
    'Токены: 45000',
    'Токены: 45.2k',
    'Пароль: 8-64',
    'Пароль: 256-bit',
    'Пароль: 2026-12-27',
    'Токен: v2.1.0',
    'Пароль: https://docs.example.com/a1',
    'API key: ~/.config/key1',
    'API key: ./secrets/key1.pem',
    // The name says something about the secret, and the value is of that.
    'Длина пароля: 12abc',
    'Срок токена: 30d2h',
    '{"Длина пароля": "12abc"}',
    '| Длина пароля | Порт |\n|---|---|\n| 12abc | 5432 |',
    'length of the API key: 32ab',
    'Type de clé API: rsa4096x',
    'credentials_id: jenkins2ab',
    'MDP_LENGTH=12ab',
    'Länge der API-Schlüssel: 32ab',
    'Anzahl der Zugangsdaten: 12ab',
    'Menge der Passwörter: 1200',
    'Verwaltung der Zugangsdaten: Vault2',
    'Rotation der API Keys: Vault2',
    'Zmiana hasła: 12abc',
    'Ustawienie hasła: 12abc',
    'credential_source: env2x',
    'Passwort ändern: Schritt2',
    'Mot de passe oublié : étape2',
    // One word with capitals of code, of a brand or of a variable (SunShine is the price).
    'const passphrase = userInput',
    'contraseña = valorIngresado;',
    'passcode: enteredCode',
    'interface A { passwort: FormFeld; }',
    'passphrase = getUserPassphraseFromInput',
    'credentials: kEnumerableProperty,',
    'Пароль: iPhone',
    'Passwort: WhatsApp',
    'Пароль: SunShine',
    // Amounts with their units, two of them, a class of characters.
    'Пароль: 8–64 символа',
    'Passwort: 8–64 Zeichen',
    'Passphrase: 20–40 characters',
    'Пароль: 8−64',
    'Токены: 12тыс.',
    'Токены: 12—15 тыс.',
    'Токены: 1.2млн',
    'Токены: 200k→50k',
    'Токены: 12k/3k',
    'Токены: ≈45к',
    'Токены: ≤200к',
    'Токены: ±12k',
    'Токен: 1024x768',
    'Пароль: [a-z0-9]{8,}',
    'Пароль: a-zA-Z0-9_-',
    'Пароль: ^[A-Za-z\\d]{8,64}$',
    // Keys pressed together, a file with the number of a line.
    'Access key: Alt+Shift+S',
    'Access key: `Alt+Shift+2`',
    '| Command | Access key |\n|---|---|\n| save | Alt+Shift+2 |',
    'Пароль: Ctrl+V',
    'Пароль: Cmd+Shift+4',
    'Passwort: Strg+V',
    'Пароль: Option+F5',
    'Пароль: src/auth/token.ts:42',
    'Пароль: `src/auth/token.ts:42`',
    'API key: src/auth2/token.ts:42:7',
    'API key: src/token.ts#L42',
    // A verb of a format, a curve, a licence.
    'Пароль: %1$s',
    'API key: secp256k1',
    'License key: Apache-2.0',
    'License key: LGPL-2.1',
    // No pair, or no value.
    'API key == abc123x',
    'API key==abc123x',
    'Пароль:',
    'Пароль: ‹PASSWORD_7›',
    'Passwortlos: Zx81kQ',
    'sacreds: Zx81kQ',
    'API key: readOnly',
    'Passwort: apiKey',
    'Пароль: one-time-code',
    'Пароль: abcd‹WORD_7›',
    // Tables whose cells are words, and headers alone.
    '| Пароль | Срок |\n|---|---|\n| обязателен | 90 дней |',
    '| API key | Пароль |\n|---|---|',
    '| Hasło | Port |\n|---|---|\n| wymagane | 5432 |',
    'login;hasło\nbob;wymagane\nann;brak',
    // A cell of several words, a line of code that reads as a header, a row of a dictionary.
    '| Пароль | Срок |\n|---|---|\n| сменить до 2026-го | 90 |',
    "    ['Comment', base.TYPE],\n    ['Credential', base.TYPE_VALUE],\n    ['CryptoKey2', base.TYPE],\n    ['CSS2Rule', base.TYPE],",
    '[Passcode, Login\nKq9x1, bob\nKq9x2, ann',
    "'Kind', 'Credential\n'Comment', 'Key2x\n'Error', 'Key3x",
    'en,ru\nPasscode,Пароль\nWhatsApp,WhatsApp\nWindows11x,Windows11x',
    'en,ru\r\nPasscode,Пароль\r\nWhatsApp,WhatsApp\r\nWindows11x,Windows11x',
    '"en";"ru"\n"Passcode";"Пароль"\n"Windows11x";"Windows11x"',
    // The digit of a placeholder is none of the text beside it.
    'login,hasło\nbob,wymagane|‹PASSWORD_7›\nann,brak',
  ])('%s', (text) => {
    expect(mask(text)).toBe(text)
    const composed = text.normalize('NFD')
    expect(mask(composed)).toBe(composed)
  })

  it.each(VISIBLE_PAIRS)('as it does with `password`: %s', (_title, text) => {
    for (const name of ['Passwort', 'Пароль', 'API key']) {
      const other = text.replace(/(?<![\w_$.-])password(?![\w_.-])/g, name)
      expect(mask(other), name).toBe(other)
    }
  })

  it('a value after the genitive of a name is hidden only when the word before it does not say what it is', () => {
    expect(mask(`для пароля: ${STRONG}`)).toBe('для пароля: ‹PASSWORD_1›')
    expect(mask(`для нового пароля: ${STRONG}`)).toBe('для нового пароля: ‹PASSWORD_1›')
    expect(mask(`значение пароля: ${STRONG}`)).toBe('значение пароля: ‹PASSWORD_1›')
    expect(mask(`value of the API key: ${STRONG}`)).toBe('value of the API key: ‹SECRET_1›')
    expect(mask(`Формат пароля: ${STRONG}`)).toBe(`Формат пароля: ${STRONG}`)
  })
})

describe('the name of a field', () => {
  it.each(EACH)('%s: %s', (_language, name, type) => {
    const known = { PASSWORD: 'password', TOKEN: 'token', SECRET: 'secret' }[type]
    for (const each of [name, `${name}:`, name.normalize('NFD'), name.toUpperCase()]) expect(secretNameOf(each), each).toBe(known)
  })
  it.each(['Ключ', 'Schlüssel', 'Длина пароля', 'Password policy', 'Пароль обязателен для входа в систему через портал', 'Acceptance criteria', `Пароль ${'x'.repeat(300)}`])('%s is none', (name) => {
    expect(secretNameOf(name)).toBeNull()
  })
})

describe('a value in an object of the agent', () => {
  const store = { table: () => new PlaceholderTable(), saveTable: () => undefined }
  const shown = (value: unknown): unknown => {
    const masker = new HistoryMasker(store, { vendor: 'claude', id: 'session-1' }, '/projects/demo', SECRETS)
    return maskedData(value, (text, name) => masker.text(text, name))
  }
  const WORDS = ['horse', 'battery'].join('.')

  it('is hidden under a new name when it looks like a secret; a text of several words stays', () => {
    expect(shown({ Пароль: STRONG, port: 5432 })).toEqual({ Пароль: '‹PASSWORD_1›', port: 5432 })
    for (const value of [{ 'API key': 'Change it by 2026' }, { Passwort: 'Mindestens 8 Zeichen' }, { Пароль: 'обязателен' }]) expect(shown(value)).toEqual(value)
  })

  it('two words joined by a full stop are a password when they stand alone under a name of one, and no path of code', () => {
    expect(shown({ password: WORDS })).toEqual({ password: '‹PASSWORD_1›' })
    expect(shown({ input: { client_secret: WORDS } })).toEqual({ input: { client_secret: '‹SECRET_1›' } })
    for (const value of [{ password: 'config.password' }, { token: 'user.token' }, { password: 'auth.title' }, { password: 'session.value' }, { privateKey: 'deploy.pem' }, { pass: 'suite.login' }, { note: WORDS }]) expect(shown(value)).toEqual(value)
  })

  it('a scope under the name of a token, a host, a file and the key of a caption stay', () => {
    for (const value of [{ token: 'keyword.control' }, { token: 'color.text.subtle' }, { api_key: 'platform.openai.com' }, { password: 'login.php' }, { password: 'accounts.example.com' }, { client_secret: 'horse.battery.staple' }]) expect(shown(value)).toEqual(value)
  })
})

describe('time', () => {
  it.each([
    ['one letter', 'a'],
    ['one Russian letter', '\u043f'],
    ['spaces', ' '],
    ['names', 'Пароль: '],
    ['names of a key', 'ключ '],
    ['a name and a long tail', 'Пароль от базы '],
    ['names and values', 'API key: Zx81, '],
    ['bars', '| Пароль '],
    ['a value of marks', '.-'],
  ])('is linear on 100 000 characters: %s', (_title, unit) => {
    const text = `Пароль: ${unit.repeat(Math.ceil(100_000 / unit.length))}`
    const at = performance.now()
    findAllValues(text, new Set(['secrets']), [])
    secretNameOf(text)
    looksLikeSecret(text, 'PASSWORD')
    expect(performance.now() - at).toBeLessThan(ms(500))
  })

  // A pattern over a value goes back over its marks: the first 512 characters of a value are read.
  it.each(['{', '{1}', '{},', '{1,', '0-9', '[', '-', '\\d', 'a-z', '1.', '12k-', '/a', '/Ab1', 'Ctrl+', '#', '.a', '"'])('a value of 512 characters of `%s` takes no time', (unit) => {
    const value = `0-9${unit.repeat(512)}`.slice(0, 510)
    const at = performance.now()
    for (const text of [value, `${value}q`, value.slice(3), `${value.slice(3)}!`]) {
      for (const type of ['PASSWORD', 'SECRET'] as const) looksLikeSecret(text, type)
      mask(`API key: ${text}`)
      mask(`login,passcode\nbob,${text}`)
    }
    expect(performance.now() - at).toBeLessThan(ms(300))
  })
})
