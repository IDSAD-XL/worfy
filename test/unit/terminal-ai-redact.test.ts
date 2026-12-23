// Redaction of the Terminal AI context (src/shared/terminal-ai/redact.ts): the usual forms of a
// secret in a command line or in command output become [redacted], ordinary commands stay as they are.
// The sample secrets are made up and assembled from parts, so no scanner takes this file for a leak.
import { describe, expect, it } from 'vitest'
import { REDACTED, redactSecrets } from '../../src/shared/terminal-ai/redact'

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

describe('redactSecrets', () => {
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
  ])('replaces %s', (_name, input, expected) => {
    expect(redactSecrets(input)).toBe(expected)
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

  // Made up, in a shape no scanner takes for a token: what stands for the password in the forms below.
  const S = 'hunter2madeup'

  // A value goes whole, in every form a shell reads as one word.
  it.each([
    [`redis-cli -u redis://:${S}@cache.example.com:6379`, `redis-cli -u redis://:${REDACTED}@cache.example.com:6379`],
    [`export REDIS_URL=redis://:${S}@cache.example.com:6379`, `export REDIS_URL=redis://:${REDACTED}@cache.example.com:6379`],
    [`curl -H "Authorization: ApiKey ${S}" https://x.dev`, `curl -H "Authorization: ApiKey ${REDACTED}" https://x.dev`],
    [`curl -H 'Authorization: Bot ${S}' https://x.dev`, `curl -H 'Authorization: Bot ${REDACTED}' https://x.dev`],
    [`curl -H "Authorization: Other lettersonly" https://x.dev`, `curl -H "Authorization: Other ${REDACTED}" https://x.dev`],
    [`curl -H "Authorization: Digest username=a, response=${S}" https://x.dev`, `curl -H "Authorization: Digest ${REDACTED}" https://x.dev`],
    [`curl -H "Authorization: ${S} two" https://x.dev`, `curl -H "Authorization: ${REDACTED}" https://x.dev`],
    [`> Authorization: ApiKey ${S}`, `> Authorization: ApiKey ${REDACTED}`],
    ['> authorization: apikey lettersonly', `> authorization: apikey ${REDACTED}`],
    [`> Authorization: Other ${S}`, `> Authorization: Other ${REDACTED}`],
    [`Authorization: Bearer "${S}"`, `Authorization: Bearer "${REDACTED}"`],
    [`the mysql client doesn't take -p${S} as it isn't there`, `the mysql client doesn't take -p${REDACTED} as it isn't there`],
    [`authorization:ApiKey --password ${S}`, `authorization:ApiKey ${REDACTED} ${REDACTED}`],
    ['> Authorization: lettersonly', `> Authorization: ${REDACTED}`],
    ['http x.dev Authorization:lettersonly a=b', `http x.dev Authorization:${REDACTED} a=b`],
    [`curl -uadmin:${S} https://x.dev`, `curl -uadmin:${REDACTED} https://x.dev`],
    [`curl -u'admin:${S}' https://x.dev`, `curl -u'admin:${REDACTED}' https://x.dev`],
    [`curl -su admin:${S} https://x.dev`, `curl -su admin:${REDACTED} https://x.dev`],
    [`curl -sSfuadmin:${S} https://x.dev`, `curl -sSfuadmin:${REDACTED} https://x.dev`],
    [`curl -u admin:"${S}" https://x.dev`, `curl -u admin:"${REDACTED}" https://x.dev`],
    [`curl -u "admin":'${S}' https://x.dev`, `curl -u "admin":'${REDACTED}' https://x.dev`],
    [`curl -u "admin:two words ${S}" https://x.dev`, `curl -u "admin:${REDACTED}" https://x.dev`],
    [`curl -u admin:two\\ ${S} https://x.dev`, `curl -u admin:${REDACTED} https://x.dev`],
    [`curl -u :${S} https://x.dev`, `curl -u :${REDACTED} https://x.dev`],
    [`http -aadmin:${S} x.dev`, `http -aadmin:${REDACTED} x.dev`],
    [`curl https://x.dev \\\n  -u admin:${S}`, `curl https://x.dev \\\n  -u admin:${REDACTED}`],
    [`mysql -u root -p'${S}' db`, `mysql -u root -p'${REDACTED}' db`],
    [`mysql -uroot -p"a;b ${S}" db`, `mysql -uroot -p"${REDACTED}" db`],
    [`mysql -uroot -p$'${S}' db`, `mysql -uroot -p$'${REDACTED}' db`],
    [`mysql -port 3306 -p${S} db`, `mysql -port 3306 -p${REDACTED} db`],
    [`mysql -e "select 1; select 2" -p${S}`, `mysql -e "select 1; select 2" -p${REDACTED}`],
    [`export DB_PASSWORD=$'${S}'`, `export DB_PASSWORD=${REDACTED}`],
    [`export DB_PASSWORD=$'a\\'${S}' x`, `export DB_PASSWORD=${REDACTED} x`],
    [`export DB_PASSWORD="a\\"${S}" x`, `export DB_PASSWORD=${REDACTED} x`],
    [`export DB_PASSWORD=ab\\&${S} x`, `export DB_PASSWORD=${REDACTED} x`],
    [`export DB_PASSWORD=ab"c ${S}" x`, `export DB_PASSWORD=${REDACTED} x`],
    [`tool --password $'${S}' x`, `tool --password ${REDACTED} x`],
    [`tool --token "a\\"${S}" x`, `tool --token ${REDACTED} x`],
    [`tool --password a&${S} x`, `tool --password ${REDACTED} x`],
    [`JAVA_OPTS="-Dpassword=${S}" java`, `JAVA_OPTS="-Dpassword=${REDACTED}" java`],
    // A backslash before the closing quote may be a plain one, as in a Windows path.
    ['DB_PASSWORD="C:\\keys\\"', `DB_PASSWORD=${REDACTED}`],
    // The line is still being typed.
    [`DB_PASSWORD="two ${S}`, `DB_PASSWORD=${REDACTED}`],
    [`curl -u "admin:two ${S}`, `curl -u "admin:${REDACTED}`],
    [`mysql -p'two ${S}`, `mysql -p'${REDACTED}`],
  ])('hides the whole value in %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected)
  })

  // The command in quotes of its own: a quote after the value closes those, and the next command stays.
  it.each([
    [`bash -c "curl -u admin:${S}" ; echo "a b"`, `bash -c "curl -u admin:${REDACTED}" ; echo "a b"`],
    [`bash -c "mysql -u root -p'${S}' db" "a b"`, `bash -c "mysql -u root -p'${REDACTED}' db" "a b"`],
    [`bash -c "DB_PASSWORD=${S}" && ls "a b"`, `bash -c "DB_PASSWORD=${REDACTED}" && ls "a b"`],
    [`bash -c "curl https://x.dev" && curl -u admin:${S} -d "y"`, `bash -c "curl https://x.dev" && curl -u admin:${REDACTED} -d "y"`],
    [`bash -c "mysql -uroot" && mysql -uroot -p${S} && echo "hi"`, `bash -c "mysql -uroot" && mysql -uroot -p${REDACTED} && echo "hi"`],
  ])('keeps what stands around the command in %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected)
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
    'mysql -port 3306 -h db.example.com',
    'mysql -port=3306',
    'mysql -p mydb',
    'bash -c "mysql -u root -p" && echo "x"',
    'find . -name mysql -print',
    'curl http://localhost:8080/@scope/name',
    'curl https://x.dev:443/a@b:c@d',
    'Authorization: see the docs',
    'The page says "Authorization: see the docs" and no more.',
    'curl -output a:b https://x.dev',
    'export PATH=$HOME/bin:/usr/bin:$PATH',
    'git clone git@example.com:o/r.git',
    'git log -p --author a:b',
    'ssh -p 22 deploy@example.com',
    'rsync -av -e "ssh -p 22" a/ deploy@example.com:/srv/a/',
    'echo "DB_PASSWORD=" > .env.example',
  ])(
    'leaves %s as it is',
    (command) => {
      expect(redactSecrets(command)).toBe(command)
    },
  )

  // The time for a text of 16 parts against the 16 parts alone: near 1 for a linear reader, near 16 for a quadratic
  // one. It is the CPU time of this thread, so a loaded machine does not move it.
  it.each(['a', ' -u', '://', 'a://:', '\\"', 'curl ', 'curl -u a: -u ', 'curl -u "a\\" ', 'curl "', 'mysql -x ', 'mysql -port ', "mysql -p'\\' ", 'a=', 'TOKEN="\\"', 'authorization:', 'authorization: ', '-H "Authorization: '])(
    'reads a long line of %j in linear time',
    (unit) => {
      const PARTS = 16
      const line = (length: number): string => unit.repeat(Math.ceil(length / unit.length))
      const cpuTime = (run: () => void): number => {
        const before = process.threadCpuUsage()
        run()
        const spent = process.threadCpuUsage(before)
        return (spent.user + spent.system) / 1000
      }
      const [whole, part] = [line(400_000), line(400_000 / PARTS)]
      const parts = cpuTime(() => {
        for (let i = 0; i < PARTS; i++) redactSecrets(part)
      })
      expect(cpuTime(() => redactSecrets(whole)) / parts).toBeLessThan(4)
    },
  )
})
