// The pairs "name of a secret: value" of YAML, JSON and code that Masking hides and those it leaves as they are
// (worfy-polish ticket 475), for the engine's test and for what reaches each Vendor. The passwords are made up for this
// table and stand on no service. In a hidden text each `~` is a password, and nothing of it may stay readable.
import type { Found } from '../src/shared/masking/detectors'

/** Values that read as a path of code: words, digits and full stops. */
export const DOTTED_PASSWORDS = ['Tr0u.Kq9', 'aB3.xK.q', 'horse.battery1', 'x7Kq_m.P2'] as const
/** Values that read as a call or an index, or have a mark in the middle. */
export const MARKED_PASSWORDS = ['ab(c1)x', 'Tr[0u]Kq9', 'q7W)bZ4s', 'Kq9;xR2t', 'mP2&Lw8d'] as const

/** A pair whose value stands in quotes, or without quotes beside other text: every DOTTED_PASSWORDS is hidden there. */
export const HIDDEN_PAIRS: readonly (readonly [string, string])[] = [
  ['a line of YAML', 'password: ~'],
  ['YAML in double quotes', 'password: "~"'],
  ['YAML in single quotes', "password: '~'"],
  ['YAML with the name in quotes', '"password": ~'],
  ['nested YAML', 'db:\n  host: db.example.com\n  password: ~\n  port: 5432'],
  ['YAML with a comment', 'smtp:\n  pass: ~ # the old one'],
  ['YAML with the line ends of Windows', 'db:\r\n  password: ~\r\n  port: 5432\r\n'],
  ['a YAML list', 'users:\n  - name: app\n    password: ~\n  - password: ~'],
  ['a YAML map on one line', 'db: {user: app, password: ~, port: 5432}'],
  ['an anchor and a tag of YAML', 'password: &db_password !!str ~\n'],
  ['docker-compose', 'services:\n  db:\n    image: postgres:16\n    environment:\n      POSTGRES_USER: app\n      POSTGRES_PASSWORD: ~\n    ports:\n      - "5432:5432"'],
  ['a GitHub workflow', 'jobs:\n  build:\n    env:\n      NPM_TOKEN: ~\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          token: "~"'],
  ['a line of a diff', '@@ -1,3 +1,3 @@\n db:\n-  password: ~\n+  password: ~'],
  ['a header', 'X-Api-Key: ~'],
  ['JSON on one line', '{"user":"app","password":"~","port":5432}'],
  ['JSON on several lines', '{\n  "user": "app",\n  "password": "~",\n  "apiKey": "~"\n}'],
  ['JSON in a string of JSON', '{"body":"{\\"user\\":\\"app\\",\\"password\\":\\"~\\"}"}'],
  ['JSON in a string of JSON twice', '{"a":"{\\"b\\":\\"{\\\\\\"password\\\\\\":\\\\\\"~\\\\\\"}\\"}"}'],
  ['a TypeScript object', "const db = {\n  user: 'app',\n  password: '~',\n  token: \"~\",\n}"],
  ['a TypeScript object on one line', "connect({ user: 'app', password: '~' })"],
  ['a Python dictionary', "db = {'user': 'app', 'password': '~'}"],
  ['a declaration with a type', "const password: string = '~'"],
  ['a sentence', 'The db password: ~, and the port is 5432'],
  ['inline code', 'Set `password: ~` in the file'],
  ['a list of docker-compose in quotes', 'environment:\n  - "POSTGRES_PASSWORD=~"\n  - "POSTGRES_USER=app"'],
  ['the settings of a container', '"Env":["PATH=/usr/bin","POSTGRES_PASSWORD=~"]'],
  ['an option of docker', 'docker run -e DB_PASSWORD=~ postgres:16'],
  // worfy-polish ticket 482.
  ['a block of YAML', 'db:\n  password: |\n    ~\n  port: 5432'],
  ['a folded block of YAML', 'users:\n  - password: >-\n      ~\n    name: app'],
  ['a bold name in Markdown', '- **user**: app\n- **password**: ~\n- **port**: 5432'],
  ['a name as inline code in Markdown', 'The database:\n\n`user`: app\n`password`: ~'],
  ['YAML in a string of JSON', '{"body":"db:\\n  password: \\"~\\"\\n  port: 5432"}'],
  // worfy-polish ticket 487.
  ['a pair of Markdown in bold as a whole', '- **`user`: app**\n- **`password`: ~**'],
]

/** A line of settings of its own, where a value without quotes is read to its end: MARKED_PASSWORDS are hidden there too. */
export const HIDDEN_LINES: readonly (readonly [string, string])[] = [
  ['a line of YAML', 'password: ~'],
  ['nested YAML', 'db:\n  host: db.example.com\n  password: ~\n  port: 5432'],
  ['a comment after it', 'db:\n  password: ~ # the old one\n'],
  ['docker-compose', 'services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: ~\n      POSTGRES_USER: app'],
  ['a YAML list', 'users:\n  - name: app\n    api_token: ~\n'],
  ['a line of a diff', ' db:\n-  password: ~\n+  password: ~'],
  ['the name in quotes', '"password": ~'],
  ['the line ends of Windows', 'db:\r\n  password: ~\r\n'],
  ['the line ends of an old Mac', 'db:\r  password: ~\r'],
  ['a file as the agent reads it', '     1\u2192db:\n     2\u2192  password: ~\n     3\u2192  port: 5432'],
  ['a file read with tabs after the numbers', '9\tdb:\n10\t  password: ~\n11\t  port: 5432'],
  ['a list of docker-compose in quotes', 'environment:\n  - "POSTGRES_PASSWORD=~"\n  - "POSTGRES_USER=app"'],
  ['an .env file with numbers of lines', '     1\u2192DB_USER=app\n     2\u2192DB_PASSWORD=~'],
  // worfy-polish ticket 482.
  ['a block of YAML', 'password: |\n  ~'],
  ['a block of YAML with a comment and a tag', 'db:\n  password: !!str |- # the old one\n    ~\n  port: 5432'],
  ['a folded block of YAML with its indent', 'db:\n  "password": >2\n    ~\n'],
  ['a block of YAML with the line ends of Windows', 'db:\r\n  password: |+\r\n    ~\r\n  port: 5432\r\n'],
  ['a block of YAML in a diff', ' db:\n-  password: |\n-    ~\n+  password: |\n+    ~\n   port: 5432'],
  ['a block of YAML as the agent reads it', '     1\u2192db:\n     2\u2192  password: |\n     3\u2192    ~\n     4\u2192  port: 5432'],
  ['a bold name in Markdown', '1. **user**: app\n2. **password**: ~  \n3. **port**: 5432'],
  ['a name as inline code in Markdown', '> `password`: ~\r\n> `user`: app'],
  ['YAML in a string of JSON', '{"body":"password: \\"~\\""}'],
  ['YAML in a string of JSON twice', '{"a":"{\\"b\\":\\"password: \\\\\\"~\\\\\\"\\"}"}'],
]

/** What a description of a parameter says its value is; main leaves each after `password: ` too (worfy-polish ticket 482). */
const TYPES_AND_CALLS = [
  'varchar(255)', 'VARCHAR(255)', 'nvarchar(64)', 'char(60)', 'numeric(10,2)', 'decimal(10,2)', 'z.string().min(8)', 'minLength(8)', 'string(8..64)', 'field(max_length=64)',
  'randomBytes(32)', 'Buffer.alloc(32)', 'bcrypt(12)', 'bytes(32)', 'string[32]', 'bytes[32]', 'u8[32]', 'list[Token2]', 'tokens[0]', 'args[1]', 'process.argv[2]', '{8,64}', '{min:8}', '[8,64]',
]
const TYPE_NAMES = ['uint256', 'int64', 'int32[]', 'i128', 'float32', 'bytes32', 'sha256', 'SHA-256', 'HMAC-SHA256', 'AES-256-GCM', 'base64url', 'HS256', 'aes256', 'base64', 'utf8', 'UTF-16', 'OAuth2', 'oauth2.0', 'uuid4', 'ed25519', 'x509', 'argon2id', 'pbkdf2']

/** Ordinary text and code: Masking leaves every one as it is. */
export const VISIBLE_PAIRS: readonly (readonly [string, string])[] = [
  ['a type', 'password: string'],
  ['an optional type', 'token?: string | undefined'],
  ['a type of two words', 'password: string|null'],
  ['a path of code', 'token: user.token'],
  ['a path of code with a digit', 'const next = {\n  token: user1.token,\n  password: form2.password\n}'],
  ['a path of code on one line', 'login({ user, password: creds2.value, token: req.body.auth2 })'],
  ['a path of code that names the secret again', 'password: form2.password'],
  ['a path of settings', 'secret: process.env.SECRET'],
  ['a path of settings with a digit', 'secret: process.env.OAUTH2_SECRET'],
  ['a path of settings in quotes', '"password": "config.password"'],
  ['a path of settings with a digit in quotes', '"password": "config.db1.password"'],
  ['an interface', 'interface Login {\n  user: string\n  token: api.TokenV2\n  secret: types.Secret2\n}'],
  ['a type alias', 'type Login = { password: string; token: auth.Oauth2Token }'],
  ['the arguments of a function', 'function login(password: string, token: auth.Token2): void'],
  ['a schema of zod', 'const login = z.object({\n  password: z.string().min(8),\n  token: z.string().length(32)\n})'],
  ['a line of a schema', '+  password: z.string().min(8)'],
  ['a column of a schema', 'password: varchar(64)'],
  ['a class of Python', 'class Login(BaseModel):\n    user: str\n    token: models.Token2\n    password: str'],
  ['a call', 'const user = {\n  name,\n  password: hash(input1),\n  token: make(x1)\n}'],
  ['a call with a number', 'token: randomBytes(16)'],
  ['an index', 'token: tokens[0]'],
  ['keys of an i18n file', '{\n  "password": "Password",\n  "password_hint": "At least 8 characters",\n  "passwordLabel": "login.step2.label"\n}'],
  ['a key of an i18n file as the value', "{ password: 'login.step2.password', token: 'form.v2.tokenHint' }"],
  ['docker-compose', 'environment:\n  POSTGRES_PASSWORD: ${DB2_PASSWORD}\n  API_TOKEN: ${API_TOKEN:-}\n  POSTGRES_PASSWORD_FILE: db1.txt'],
  ['a GitHub workflow', 'env:\n  NPM_TOKEN: ${{ secrets.NPM_TOKEN }}\nwith:\n  token: ${{secrets.GH_TOKEN2}}\n  password: ${{ steps.step1.outputs.password }}'],
  ['a Helm template', 'password: {{ .Values.db1.password }}\ntoken: "{{ .Values.auth2.token }}"'],
  ['a Helm template without spaces', 'password: {{.Values.db1.password}}'],
  ['a reference of Python', 'password: %(db1)s'],
  ['a list of YAML', 'token: [auth1.token]'],
  ['a type cast', 'token: <string>user1.name'],
  ['two paths of code', 'token: user1.token||other1.token'],
  ['a caption in an .env file', 'HINT_TOKEN="Enter the code (step 2)"'],
  ['a key of a path with a word that has a digit', '"password": "i18n.k8s.password"'],
  ['the name of a file', 'private_key: deploy2.pem\n"privateKey": "id_ed25519.pem"'],
  ['a block of YAML', 'secrets:\n  db_password:\n    file: ./db1.txt\n  api_token:\n    external: true'],
  ['a placeholder in brackets', 'password: <your-password1>\ntoken: "[REDACTED]"'],
  ['a report of tests', 'pass: 12 tests\npass: suite1.test.ts\npass: 1m20s'],
  ['a field after another with the line ends of Windows', '  id: 1,\r\n  token: make(x1)\r\n  name: x'],
  ['the end of an object with the line ends of Windows', '  token: make(x1)\r\n}\r\n'],
  ['the end of an object as the agent reads it', '    11\u2192  token: make(x1)\n    12\u2192}'],
  ['a number', 'token: 12,345'],
  ['a pattern', 'passwordPattern: ^[a-zA-Z0-9]{8,}$\npasswordFormat: a1.b2'],
  ['types with a digit', 'privateKey: u8[32]\ntoken: list[Token2]\nsecret: Buffer|Uint8Array'],
  ['a path of code with a common word', 'accept({ token: invite1.code })'],
  ['a path a compiler wrote', 'privateKey: messages_1.Messages.X'],
  ['a title of an i18n file', '{ "password": "auth.step2.title" }'],
  ['a key of Apple', 'private_key: AuthKey_X1.p8'],
  ['code as the agent reads it', '     8\u2192const user = {\n     9\u2192  name\n    10\u2192  token: make(x1)\n    11\u2192  id: 1\n    12\u2192}'],
  ['code read with tabs after the numbers', '9\tclass Login:\n10\t    user: str\n11\t    token: models(Token2)x'],
  ['the name of a file in an option of docker', 'docker run -e POSTGRES_PASSWORD_FILE=db1.txt -e DB_PASSWORD_HINT=form2.hint postgres:16'],
  ['a key of a cache', 'echo "CACHE_KEY=node20.lock" >> $GITHUB_ENV'],
  ['the name of a file in a command', 'set PRIVATE_KEY=rsa_key.p8.gpg && set API_KEY=key_2b.pem'],
  ['what stands after an anchor of YAML', 'password: &db changeme\npwd: &home /srv/app1\npass: &last 2026-12-25\ntoken: &ref ${API_TOKEN2}'],
  ['the two outcomes of a check', "const outcome = isRight ? 'pass' : 'suite1.fail'"],
  ['a call in a sentence and in a string', 'token: make(x1) gives a new one\n"password: hash(input1)"\npassword:hash(input1)'],
  ['a line of a form in quotes', '- "password=hash(input1)"\n- "password=user1.state"\n- "PASS=2026-12-25"\n- "PASS=suite1.test.ts"'],
  ['a folder with brackets', 'pwd: /srv/app1(old)'],
  ['an anchor with no value', 'db_password: &db1.main\n  user: app'],
  ['a variable of PHP', '$token: step1.next'],
  ['text in quotes that ends with a name', '{ "the password": "form2.value", "note": "the password: \\"form2.value\\" is read" }'],
  ['an empty value', 'password: null\ntoken: ""\nsecret: none'],
  // worfy-polish ticket 482.
  ['a block of YAML with a text', 'password: |\n  At least 8 characters\ntoken: >\n  Required\nsecret: |-\n  The key of step2, see the docs'],
  ['a block of YAML with a reference', 'password: |\n  ${DB2_PASSWORD}\ntoken: |\n  ${{secrets.NPM_TOKEN2}}\nsecret: >-\n  {{.Values.db1.password}}'],
  ['a block of YAML with settings', 'with:\n  secrets: |\n    NODE_ENV=production1\n    npm_config=./npmrc1'],
  ['a block of YAML with a list', 'token: |\n  - step1'],
  ['a block of YAML with nothing in it', 'db:\n  password: |\n  port1: x2\n  token: >\nuser1.name'],
  ['a block of YAML with the name of a file', 'private_key: |\n  deploy2.pem\nPASSWORD_FILE: |\n  db1.txt'],
  ['a type over several lines', 'interface Login {\n  token: |\n    auth1.Token2\n    | string\n}'],
  ['the arguments of a call in Markdown', '- `password`: string\n- `token`: string | undefined\n- **secret**: the key of step2\n- `max_token`: 4096\n- **token**: 45.2k'],
  ['numbers and times in Markdown', '- **token**: ~1.2M\n- **token**: 2026-12-25\n- **token**: 10:30\n- `token`: 98.5%\n- `token`: v2.1.0\n- **pass**: run2'],
  ['a string of code with Markdown', "const rows = ['- `token`: 45.2k', `- **token**: 4096`, '- **token**: 45.2k'],"],
  ...TYPES_AND_CALLS.flatMap((value): [string, string][] => [
    [`${value} in a block of YAML`, `password: |\n  ${value}\n`],
    [`${value} in Markdown`, `- **password**: ${value}\n- \`token\`: ${value}.\n(\`secret\`: ${value})\n**\`password\`: ${value}**`],
    [`${value} in a string of code with Markdown`, `const text = '- **password**: ${value}',`],
  ]),
  ['names of types, hashes and encodings in Markdown', TYPE_NAMES.map((name) => `- **token**: ${name}\n- \`password\`: ${name}.\n(\`secret\`: ${name})`).join('\n')],
  ['paths and links in Markdown', '- `token`: ./src/auth2.ts\n- **secret**: https://example.com/v2\n- **token**: [docs2](https://example.com/v2)\n- `privateKey`: id_ed25519.pem\n- `password`: form2.password'],
  ['a word in bold with text after it', '**token**: OAuth2 of the user\n`token`: x1 or x2'],
  ['a reference in Markdown', '- **password**: ${DB2_PASSWORD}\n- `token`: <your-token1>\n- `secret`: `step1`'],
  // worfy-polish ticket 487.
  ['a type, a call and the name itself with a mark of a note in a block of YAML', 'password: |\n  string*\ntoken: |\n  Required*\nsecret: |\n  varchar(255)*\ndb_password: |\n  db_password*'],
  ['a type in a string of a source map', '"function read(token: \\"extends\\" | \\"implements\\"): void"\n"Unexpected token: \\"await\\""'],
  ['a sentence in quotes in a string', '{"note":"password: \\"Password\\"","of":"token: \\"${TOKEN2}\\"","to":"password: \\"config.password\\"","in":"token: \\"two words\\""}'],
]

/** The finds of `finds` in `text` that `others` do not cover, whole or in part. */
export function notCovered(text: string, finds: readonly Found[], others: readonly Found[]): string[] {
  const covered = new Uint8Array(text.length)
  for (const { start, end } of others) covered.fill(1, start, end)
  return finds.filter(({ start, end }) => covered.subarray(start, end).includes(0)).map(({ start, end }) => text.slice(start, end))
}

/** `text` with each `~` as `value`. */
export const withPassword = (text: string, value: string): string => text.replaceAll('~', () => value)
