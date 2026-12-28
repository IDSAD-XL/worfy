// Redaction of the Terminal AI context (src/shared/terminal-ai/redact.ts): the usual forms of a
// secret in a command line or in command output become [redacted], ordinary commands stay as they are.
// The sample secrets are made up and assembled from parts, so no scanner takes this file for a leak.
import { describe, expect, it } from 'vitest'
import { REDACTED, redactSecrets } from '../../src/shared/terminal-ai/redact'
import { ms } from '../time-scale'

const repeat = (text: string, times: number): string => text.repeat(times)

const AWS = `AKIA${'IOSFODNN7EXAMPLE'}`
const GITHUB_CLASSIC = `ghp_${repeat('a1B2', 9)}`
const GITHUB_FINE = `github_pat_${repeat('11ABCD', 4)}_${repeat('xY9', 10)}`
const ANTHROPIC = `sk-ant-api03-${repeat('Zq7_', 10)}`
const SLACK = `xoxb-${'1234567890'}-${'abcdefghij'}`
const STRIPE = `sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'}`
const STRIPE_RESTRICTED = `rk_live_${'51HxYzAbCdEf0123456789'}`
const GOOGLE = `AIza${'SyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY'}`
const ANTHROPIC_REAL = `sk-ant-api03-${'Zq7_aB3-xY9k'.repeat(8).slice(0, 95)}`
const OPENAI_PROJECT = `sk-proj-${'Ab3dEf6hIj9kLm2n'.repeat(4)}`
const JWT = `eyJ${'hbGciOiJIUzI1NiJ9'}.eyJ${'zdWIiOiIxIn0'}.${'sflKxwRJSMeKKF2QT4fwpMeJf36P'}`

// Keys of parts joined by dots: they read as an expression of code.
const DOTTED_KEYS = [`hvs.${'CAESIJ1a2b3'}`, `SG.${'Ab3dEf6h'}.${'Ij9kLm2n'}`, `${'pk7a1b2c'}.${'s3cr3tpart'}`]

describe('redactSecrets', () => {
  it.each(DOTTED_KEYS)('replaces the key %s of parts joined by dots behind each name', (key) => {
    expect(redactSecrets(`X-Vault-Token: ${key}`)).toBe(`X-Vault-Token: ${REDACTED}`)
    expect(redactSecrets(`curl -H "X-Api-Key: ${key}" https://x.dev`)).toBe(`curl -H "X-Api-Key: ${REDACTED}" https://x.dev`)
    for (const name of ['DB_PASS', 'MYSQL_PWD', 'PASS', 'db_pass']) {
      expect(redactSecrets(`${name}=${key} ./run.sh`)).toBe(`${name}=${REDACTED} ./run.sh`)
      expect(redactSecrets(`${name}="${key}" ./run.sh`)).toBe(`${name}=${REDACTED} ./run.sh`)
    }
    expect(redactSecrets(`tool --access-token ${key} list`)).toBe(`tool --access-token ${REDACTED} list`)
    expect(redactSecrets(`tool --client-secret=${key}`)).toBe(`tool --client-secret=${REDACTED}`)
  })

  it.each([
    ['an AWS access key id', `aws configure set aws_access_key_id ${AWS}`, `aws configure set aws_access_key_id ${REDACTED}`],
    ['a classic GitHub token', `gh auth login --with-token ${GITHUB_CLASSIC}`, `gh auth login --with-token ${REDACTED}`],
    ['a fine-grained GitHub token', `git clone https://${GITHUB_FINE}@github.com/o/r.git`, `git clone https://${REDACTED}@github.com/o/r.git`],
    ['an Anthropic key', `curl -H "x-api-key: ${ANTHROPIC}" https://api.anthropic.com`, `curl -H "x-api-key: ${REDACTED}" https://api.anthropic.com`],
    ['a Slack token', `slack-cli --auth ${SLACK} post`, `slack-cli --auth ${REDACTED} post`],
    ['a JWT', `http GET api.example.com/me cookie:session=${JWT}`, `http GET api.example.com/me cookie:session=${REDACTED}`],
    ['a Bearer credential', 'curl -H "Authorization: Bearer abc.DEF-123_xyz" https://x.dev', `curl -H "Authorization: Bearer ${REDACTED}" https://x.dev`],
    ['a *_TOKEN variable', 'GITHUB_TOKEN=plainvalue123 gh pr list', `GITHUB_TOKEN=${REDACTED} gh pr list`],
    ['an exported *_KEY variable', 'export OPENAI_API_KEY="some value"', `export OPENAI_API_KEY=${REDACTED}`],
    ['a *SECRET* variable', "CLIENT_SECRET_VALUE='s3cr3t' ./run.sh", `CLIENT_SECRET_VALUE=${REDACTED} ./run.sh`],
    ['a PASSWORD variable', 'PASSWORD=hunter2 mysql -u root', `PASSWORD=${REDACTED} mysql -u root`],
    ['a lower-case password in a query string', 'curl "https://x.dev/login?user=me&password=hunter2&x=1"', `curl "https://x.dev/login?user=me&password=${REDACTED}&x=1"`],
    ['a password in a URL', 'psql postgres://admin:hunter2@db.example.com:5432/app', `psql postgres://admin:${REDACTED}@db.example.com:5432/app`],
    ['a --password option', 'mysql --password hunter2 -u root', `mysql --password ${REDACTED} -u root`],
    ['a --token= option', 'vault login --token=s.abcdef', `vault login --token=${REDACTED}`],
    ['a curl -u password', 'curl -u admin:hunter2 https://x.dev', `curl -u admin:${REDACTED} https://x.dev`],
    ['a curl --user= password in quotes', `curl --user='admin:hunter2' https://x.dev`, `curl --user='admin:${REDACTED}' https://x.dev`],
    ['a mysql -p password', 'mysql -u root -pSecret db', `mysql -u root -p${REDACTED} db`],
    ['a mysqldump -p password', 'mysqldump -h db.example.com -ps3cr3t app > dump.sql', `mysqldump -h db.example.com -p${REDACTED} app > dump.sql`],
    ['an Authorization: Basic header', 'curl -H "Authorization: Basic dXNlcjpwYXNzd29yZA==" https://x.dev', `curl -H "Authorization: Basic ${REDACTED}" https://x.dev`],
    ['an Authorization: token header', 'curl -H "Authorization: token abc123def456" https://api.github.com', `curl -H "Authorization: token ${REDACTED}" https://api.github.com`],
    ['an npm _authToken', 'npm config set //registry.npmjs.org/:_authToken=npm_abcdef123456', `npm config set //registry.npmjs.org/:_authToken=${REDACTED}`],
    ['an APIKEY variable', 'APIKEY=abc123 ./deploy.sh', `APIKEY=${REDACTED} ./deploy.sh`],
    ['a Stripe secret key', `stripe charges list --api ${STRIPE}`, `stripe charges list --api ${REDACTED}`],
    ['a Stripe restricted key', `export K=${STRIPE_RESTRICTED}`, `export K=${REDACTED}`],
    ['an Anthropic key file after a slash', `cat ~/keys/${ANTHROPIC_REAL}`, `cat ~/keys/${REDACTED}`],
    ['an OpenAI key in a URL path', `curl https://x.io/v1/${OPENAI_PROJECT}/run`, `curl https://x.io/v1/${REDACTED}/run`],
    ['an Anthropic key after a dot', `echo foo.${ANTHROPIC_REAL}`, `echo foo.${REDACTED}`],
    ['a wget --user= password', 'wget --user=admin:hunter2 https://x.dev/f', `wget --user=admin:${REDACTED} https://x.dev/f`],
    ['an httpie -a password', 'http -a admin:hunter2 api.example.com/me', `http -a admin:${REDACTED} api.example.com/me`],
    ['a curl -u password after other options', 'curl -s -H "Accept: x" -u admin:hunter2 https://x.dev', `curl -s -H "Accept: x" -u admin:${REDACTED} https://x.dev`],
    ['a Google API key', `curl "https://maps.googleapis.com/x?key=${GOOGLE}"`, `curl "https://maps.googleapis.com/x?key=${REDACTED}"`],
    // worfy-polish ticket 532: names Masking hides and this redaction did not.
    ['a *_PASS variable', 'export DB_PASS=Tr0ub4dor9', `export DB_PASS=${REDACTED}`],
    ['a *_PWD variable', 'MYSQL_PWD=Tr0ub4dor9 mysql -u root', `MYSQL_PWD=${REDACTED} mysql -u root`],
    ['a *PASSPHRASE variable', 'GPG_PASSPHRASE="two words" ./sign.sh', `GPG_PASSPHRASE=${REDACTED} ./sign.sh`],
    ['an X-Api-Key header', 'curl -H "X-Api-Key: Tr0ub4dor9" https://x.dev', `curl -H "X-Api-Key: ${REDACTED}" https://x.dev`],
    ['an X-Auth-Token header with no space', "curl -H 'x-auth-token:Tr0ub4dor9' https://x.dev", `curl -H 'x-auth-token:${REDACTED}' https://x.dev`],
    ['a PRIVATE-TOKEN header', 'curl --header "PRIVATE-TOKEN: Tr0ub4dor9" https://x.dev', `curl --header "PRIVATE-TOKEN: ${REDACTED}" https://x.dev`],
    ['an X-Api-Key header of letters', 'curl -H "X-Api-Key: hunterhunter" https://x.dev', `curl -H "X-Api-Key: ${REDACTED}" https://x.dev`],
    ['a header on a line of its own', 'X-Api-Key: Tr0ub4dor9', `X-Api-Key: ${REDACTED}`],
    ['a *_PASS variable of letters', 'DB_PASS=correcthorse ./run.sh', `DB_PASS=${REDACTED} ./run.sh`],
    ['a password with a bracket', 'DB_PASS=Kq9x[7Wz2 ./run.sh', `DB_PASS=${REDACTED} ./run.sh`],
    ['a quoted password that reads as a call', "DB_PASS='Kq9x(7Wz2)' ./run.sh", `DB_PASS=${REDACTED} ./run.sh`],
    ["a password in $'\u2026'", String.raw`DB_PASS=$'Kq\'9x' ./run.sh`, `DB_PASS=$'${REDACTED}' ./run.sh`],
    ['a password with an escaped quote near its start', String.raw`DB_PASS="K\"q9x7" ./run.sh`, `DB_PASS="${REDACTED}" ./run.sh`],
    ['a password with an escaped mark near its start', String.raw`DB_PASS=K\&q9x7 ./run.sh`, `DB_PASS=${REDACTED} ./run.sh`],
    ['a header before another command', 'X-Api-Key: Tr0ub4dor9;curl -u bob:hunter2 https://x.dev', `X-Api-Key: ${REDACTED};curl -u bob:${REDACTED} https://x.dev`],
    ['two headers with a mark between them', 'X-Api-Key:Tr0ub4dor9|X-Auth-Token:Tr0ub4dor8&', `X-Api-Key:${REDACTED}|X-Auth-Token:${REDACTED}&`],
    ['a header in quotes with a mark in it', 'curl -H "X-Api-Key: Tr0ub;4dor&9|x" https://x.dev', `curl -H "X-Api-Key: ${REDACTED}" https://x.dev`],
    ['an option before another command', 'tool --access-token Tr0ub4dor9;curl -u bob:hunter2 https://x.dev', `tool --access-token ${REDACTED};curl -u bob:${REDACTED} https://x.dev`],
    ['a db_pass of JSON that reads as a call', '{"db_pass":"Kq9x(7Wz2)"}', `{"db_pass":"${REDACTED}"}`],
    ['a db_pass of JSON', '{"db_pass":"Tr0ub4dor9"}', `{"db_pass":"${REDACTED}"}`],
    ['a --db-password option', 'tool --db-password Tr0ub4dor9 --db app', `tool --db-password ${REDACTED} --db app`],
    ['an --access-token option', 'tool --access-token=Tr0ub4dor9 list', `tool --access-token=${REDACTED} list`],
    ['a --client-secret option', "tool --client-secret 'two words' list", `tool --client-secret ${REDACTED} list`],
  ])('replaces %s', (_name, input, expected) => {
    expect(redactSecrets(input)).toBe(expected)
  })

  it.each([
    'PWD=/projects/shop OLDPWD=/projects make',
    'COMPASS=north ./run.sh',
    'psql --no-password -h db.example.com',
    'docker login --password-stdin registry.example.com',
    'gcloud auth --client-secret-file client.json',
    'cache-key: npm-linux-20',
    'curl -H "Idempotency-Key: order-17" https://x.dev',
    'the token: what it is for',
    // Texts worfy keeps, as the prompt of a Schedule: what the names count or choose there.
    'pass=12 fail=1',
    'pass=$((pass + 1))',
    'PASS=1024',
    'id-token: write',
    'cancel-token: 30s',
    '--max-token 4096 --max-tokens 8000',
    'the --access-token option, --client-secret --verbose',
    'tool --db-password $DB_PASSWORD',
    'curl -H "X-Api-Key: $API_KEY" https://x.dev',
    'curl -H "X-Api-Key: ${API_KEY}" https://x.dev',
    'DB_PASS=$DB_PASS ./run.sh',
    'DB_PASS="${DB_PASS:-x}" ./run.sh',
    '{"pass":"green","fail":"failed"}',
    '{"pass":"\u8981\u7d20\u306b\u306f\u5c5e\u6027","fail":"x"}',
    '{"pass":"All 12 roles are supported"}',
    'run `DB_PASS=$PW`, then',
    'max-token: 4096',
    'pass=pass+1',
    '((pass=pass+1)); ((PASS=PASS+1))',
    'pass=$((pass+1)); PASS=$((PASS+1)); PASS=$[PASS+1]',
    'pass=$pass+1 fail=1',
    '(PASS=12)',
    '(PASS=1024/1024)',
    '(DB_PASS=$PW1)',
    '[DB_PASS=${PW1}]',
    '--ask-pass host',
    'DB_PASS=password',
    'DB_PASS=getPass()',
    'DB_PASS=tokens[0]',
    'DB_PASS=$USER1.$HOST1',
    'DB_PASS="see make(x1) there"',
    'DB_PASS=process.env.DB1_PASS',
    'X-Api-Key: config.auth.v2',
    'tool --access-token process.env.TOKEN2',
    'db_pass=make(x1)',
    'tool [--access-token TOKEN1] [--client-secret SECRET1]',
    'refresh-token: 15000ms, then',
    'curl http://localhost:$PORT/@scope/pkg',
  ])('leaves a name that only looks like one of a secret in %s', (command) => {
    expect(redactSecrets(command)).toBe(command)
  })

  it('reads a long hostile text in time that grows with its length', () => {
    const time = (text: string): number => {
      const runs = Array.from({ length: 3 }, () => {
        const start = performance.now()
        redactSecrets(text)
        return performance.now() - start
      })
      return Math.min(...runs)
    }
    for (const piece of ['a-', 'api-', '--a-', '--db-password', 'x-api-key:', 'x-api-key \t', 'A_PASS', 'postgres://a:b@', 'sshpass -P ', 'redis-cli "a" ', 'pass=a.b1+', '{']) {
      const small = time(piece.repeat(8_000 / piece.length))
      const large = time(piece.repeat(64_000 / piece.length))
      // Eight times the text: linear work takes about 8 times as long (5 ms here), quadratic 64 (9 s for `a-` on the first patterns).
      expect(large, piece).toBeLessThan(Math.max(small * 30, ms(300)))
    }
  })

  it('replaces a secret in the middle of a long line, every occurrence', () => {
    const line = `${'echo start; '.repeat(20)}deploy --key ${GITHUB_CLASSIC} --other ${AWS} && ${'ls -la; '.repeat(20)}`
    const redacted = redactSecrets(line)
    expect(redacted).not.toContain(GITHUB_CLASSIC)
    expect(redacted).not.toContain(AWS)
    expect(redacted).toBe(`${'echo start; '.repeat(20)}deploy --key ${REDACTED} --other ${REDACTED} && ${'ls -la; '.repeat(20)}`)
  })

  // The password of -u/--user (httpie -a/--auth) goes in every form a curl, wget or http call takes.
  it.each([
    ['curl -u admin:hunter2 https://x', `curl -u admin:${REDACTED} https://x`],
    ['sudo curl -u admin:hunter2 https://x', `sudo curl -u admin:${REDACTED} https://x`],
    ['env X=1 curl -u admin:hunter2 https://x', `env X=1 curl -u admin:${REDACTED} https://x`],
    ['command curl -u admin:hunter2 https://x', `command curl -u admin:${REDACTED} https://x`],
    ['cat list | curl -u admin:hunter2 -d @- https://x', `cat list | curl -u admin:${REDACTED} -d @- https://x`],
    ['cat urls | xargs curl -u admin:hunter2', `cat urls | xargs curl -u admin:${REDACTED}`],
    ['make && curl -u admin:hunter2 https://x', `make && curl -u admin:${REDACTED} https://x`],
    ['ls;curl -u admin:hunter2 https://x', `ls;curl -u admin:${REDACTED} https://x`],
    ['echo $(curl -u admin:hunter2 https://x)', `echo $(curl -u admin:${REDACTED} https://x)`],
    ['/usr/bin/curl -u admin:hunter2 https://x', `/usr/bin/curl -u admin:${REDACTED} https://x`],
    ['./curl -u admin:hunter2 https://x', `./curl -u admin:${REDACTED} https://x`],
    ['~/bin/wget --user=admin:hunter2 https://x', `~/bin/wget --user=admin:${REDACTED} https://x`],
    ['bash -c "curl -u admin:hunter2 https://x"', `bash -c "curl -u admin:${REDACTED} https://x"`],
    ["sh -c 'curl --user admin:hunter2 https://x'", `sh -c 'curl --user admin:${REDACTED} https://x'`],
    ['echo `curl -u admin:hunter2 https://x`', `echo \`curl -u admin:${REDACTED} https://x\``],
    ['curl -H "Content-Type: application/json; charset=utf-8" -u admin:hunter2 https://x', `curl -H "Content-Type: application/json; charset=utf-8" -u admin:${REDACTED} https://x`],
    ['curl "https://x.io/a?b=1&c=2" -u admin:hunter2', `curl "https://x.io/a?b=1&c=2" -u admin:${REDACTED}`],
    ["curl -H 'X-A: 1|2' -u admin:hunter2 https://x", `curl -H 'X-A: 1|2' -u admin:${REDACTED} https://x`],
    ['https -a admin:hunter2 api.example.com/me', `https -a admin:${REDACTED} api.example.com/me`],
    ['http --auth=admin:hunter2 api.example.com/me', `http --auth=admin:${REDACTED} api.example.com/me`],
  ])('replaces the -u password in %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected)
  })

  it.each([
    'docker run -u 1000:1000 img',
    'docker exec --user root:root c sh',
    'podman run --user=nobody:nogroup img',
    'sort -u a:b',
    'docker run --name my-curl -u 1000:1000 img',
    'docker run -e URL=https://x.io/curl -u 1000:1000 img',
    'curl https://x ; docker run -u 1000:1000 img',
    'curl https://x && docker run -u 1000:1000 img',
    'curl https://x | sort -u a:b',
    'curl https://x\ndocker run -u 1000:1000 img',
    'bash -c "curl https://x; docker run -u 1000:1000 img"',
  ])('leaves -u of other commands in %s', (command) => {
    expect(redactSecrets(command)).toBe(command)
  })

  it('replaces a bare Basic credential, base64 with a digit or padding, or base64 of user:password', () => {
    expect(redactSecrets('Basic dXNlcjpwYXNzd29yZA==')).toBe(`Basic ${REDACTED}`)
    expect(redactSecrets(`header Basic ${btoa('abc:defgh')} sent`)).toBe(`header Basic ${REDACTED} sent`)
    expect(btoa('abc:defgh')).toMatch(/^[A-Za-z]+$/) // the decoding branch decides, not a digit or padding
  })

  it('replaces a private key block of command output', () => {
    const output = ['cat id_ed25519', `-----BEGIN ${'OPENSSH'} PRIVATE KEY-----`, 'b3BlbnNzaC1rZXktdjEAAAAA', '-----END OPENSSH PRIVATE KEY-----', 'done'].join('\n')
    expect(redactSecrets(output)).toBe(['cat id_ed25519', REDACTED, 'done'].join('\n'))
  })

  it.each([
    'git status',
    'export PATH=/usr/bin',
    'ls -la',
    'git log --oneline -n 5',
    'npm run task-runner',
    'KEYBOARD=us setxkbmap',
    'curl https://example.com/path?q=1',
    'ssh git@github.com',
    'echo $GITHUB_TOKEN',
    'git checkout feature/sk-learn-upgrade-for-models',
    'pip install sk-learn-upgrade-for-models',
    'git push -u origin main',
    'mkdir -p build/out',
    'mysql -p',
    'sort -u names.txt',
    'MONKEY=1 make',
    'docker run -u 1000:1000 img',
    'docker exec --user root:root c sh',
    'podman run --user=nobody:nogroup img',
    'sort -u a:b',
    'docker run -e URL=https://x.io -u 1000:1000 img',
    'docker run --name my-curl -u 1000:1000 img',
    'echo "Basic configuration done"',
    'Basic authentication failed',
    '## Basic Requirements',
  ])(
    'leaves %s as it is',
    (command) => {
      expect(redactSecrets(command)).toBe(command)
    },
  )
})
