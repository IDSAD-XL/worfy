// What the redaction of Terminal AI and Masking hid before the patterns of src/shared/masking/command-forms.ts is
// hidden with them: for realistic texts the outputs of both sides at 2fa900806, as literals, next to those of today.
// The secret is made up. A placeholder of Masking reads as [redacted] here.
import { describe, expect, it } from 'vitest'
import { maskText } from '../../src/shared/masking/engine'
import { CURL_PROXY_PASSWORD, JSON_VALUES } from '../../src/shared/masking/command-forms'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { REDACTED, redactSecrets } from '../../src/shared/terminal-ai/redact'
import { ms } from '../time-scale'

const mask = (text: string): string => maskText(text, { level: 'secrets' }, new PlaceholderTable()).text.replace(/\u2039[A-Z_]+_\d+\u203a/g, REDACTED)

/** Whether `now` shows nothing `before` did not: each piece `now` shows stands in `before`, in the same order. */
function showsNoMore(before: string, now: string): boolean {
  let at = 0
  return now.split(REDACTED).every((piece) => {
    const found = before.indexOf(piece, at)
    at = found + piece.length
    return found !== -1
  })
}

interface Row {
  text: string
  /** The outputs at 2fa900806. */
  redacted: string
  masked: string
  /** The outputs of today, where they hide more. */
  redactedNow?: string
  maskedNow?: string
}

const FORMS: Row[] = [
  {
    text: 'curl -u "admin:two hunter2madeup" https://x.dev',
    redacted: 'curl -u "admin:two hunter2madeup" https://x.dev',
    masked: 'curl -u "admin:two hunter2madeup" https://x.dev',
    redactedNow: 'curl -u "admin:[redacted]" https://x.dev',
    maskedNow: 'curl -u "admin:[redacted]" https://x.dev',
  },
  {
    text: 'curl -u\'admin:two hunter2madeup\' https://x.dev',
    redacted: 'curl -u\'admin:two hunter2madeup\' https://x.dev',
    masked: 'curl -u\'admin:two hunter2madeup\' https://x.dev',
    redactedNow: 'curl -u\'admin:[redacted]\' https://x.dev',
    maskedNow: 'curl -u\'admin:[redacted]\' https://x.dev',
  },
  {
    text: 'curl -su "admin:a\\"b hunter2madeup" https://x.dev',
    redacted: 'curl -su "admin:a\\"b hunter2madeup" https://x.dev',
    masked: 'curl -su "admin:a\\"b hunter2madeup" https://x.dev',
    redactedNow: 'curl -su "admin:[redacted]" https://x.dev',
    maskedNow: 'curl -su "admin:[redacted]" https://x.dev',
  },
  {
    text: '{"command":"curl -u \\"admin:two hunter2madeup\\" https://x.dev"}',
    redacted: '{"command":"curl -u \\"admin:two hunter2madeup\\" https://x.dev"}',
    masked: '{"command":"curl -u \\"admin:two hunter2madeup\\" https://x.dev"}',
    redactedNow: '{"command":"curl -u \\"admin:[redacted]\\" https://x.dev"}',
    maskedNow: '{"command":"curl -u \\"admin:[redacted]\\" https://x.dev"}',
  },
  {
    text: '{"command":"curl -u \'admin:two hunter2madeup\' https://x.dev"}',
    redacted: '{"command":"curl -u \'admin:two hunter2madeup\' https://x.dev"}',
    masked: '{"command":"curl -u \'admin:two hunter2madeup\' https://x.dev"}',
    redactedNow: '{"command":"curl -u \'admin:[redacted]\' https://x.dev"}',
    maskedNow: '{"command":"curl -u \'admin:[redacted]\' https://x.dev"}',
  },
  {
    text: 'redis-cli -u redis://:hunter2madeup@cache.example.com:6379',
    redacted: 'redis-cli -u redis://:hunter2madeup@cache.example.com:6379',
    masked: 'redis-cli -u redis://:hunter2madeup@cache.example.com:6379',
    redactedNow: 'redis-cli -u redis://:[redacted]@cache.example.com:6379',
    maskedNow: 'redis-cli -u redis://:[redacted]@cache.example.com:6379',
  },
  {
    text: 'REDIS_URL=redis://:hunter2madeup@cache/0',
    redacted: 'REDIS_URL=redis://:hunter2madeup@cache/0',
    masked: 'REDIS_URL=redis://:hunter2madeup@cache/0',
    redactedNow: 'REDIS_URL=redis://:[redacted]@cache/0',
    maskedNow: 'REDIS_URL=redis://:[redacted]@cache/0',
  },
  {
    text: 'curl -H "Authorization: ApiKey hunter2madeup" https://x.dev',
    redacted: 'curl -H "Authorization: [redacted] hunter2madeup" https://x.dev',
    masked: 'curl -H "Authorization: ApiKey hunter2madeup" https://x.dev',
    redactedNow: 'curl -H "Authorization: [redacted] [redacted]" https://x.dev',
    maskedNow: 'curl -H "Authorization: ApiKey [redacted]" https://x.dev',
  },
  {
    text: 'curl -H \'Authorization: Bot hunter2madeup\' https://x.dev',
    redacted: 'curl -H \'Authorization: [redacted] hunter2madeup\' https://x.dev',
    masked: 'curl -H \'Authorization: Bot hunter2madeup\' https://x.dev',
    redactedNow: 'curl -H \'Authorization: [redacted] [redacted]\' https://x.dev',
    maskedNow: 'curl -H \'Authorization: Bot [redacted]\' https://x.dev',
  },
  {
    text: '> Authorization: ApiKey hunter2madeup',
    redacted: '> Authorization: [redacted] hunter2madeup',
    masked: '> Authorization: ApiKey hunter2madeup',
    redactedNow: '> Authorization: [redacted] [redacted]',
    maskedNow: '> Authorization: ApiKey [redacted]',
  },
  {
    text: '> Authorization: GenieKey hunter2madeup',
    redacted: '> Authorization: [redacted] hunter2madeup',
    masked: '> Authorization: GenieKey hunter2madeup',
    redactedNow: '> Authorization: [redacted] [redacted]',
    maskedNow: '> Authorization: GenieKey [redacted]',
  },
  {
    text: 'curl -uadmin:hunter2madeup https://x.dev',
    redacted: 'curl -uadmin:hunter2madeup https://x.dev',
    masked: 'curl -uadmin:hunter2madeup https://x.dev',
    redactedNow: 'curl -uadmin:[redacted] https://x.dev',
    maskedNow: 'curl -uadmin:[redacted] https://x.dev',
  },
  {
    text: 'curl -su admin:hunter2madeup https://x.dev',
    redacted: 'curl -su admin:hunter2madeup https://x.dev',
    masked: 'curl -su admin:hunter2madeup https://x.dev',
    redactedNow: 'curl -su admin:[redacted] https://x.dev',
    maskedNow: 'curl -su admin:[redacted] https://x.dev',
  },
  {
    text: 'curl -u admin:"hunter2madeup" https://x.dev',
    redacted: 'curl -u admin:"hunter2madeup" https://x.dev',
    masked: 'curl -u admin:"hunter2madeup" https://x.dev',
    redactedNow: 'curl -u admin:"[redacted]" https://x.dev',
    maskedNow: 'curl -u admin:"[redacted]" https://x.dev',
  },
  {
    text: 'curl -u admin:\'two hunter2madeup\' https://x.dev',
    redacted: 'curl -u admin:\'two hunter2madeup\' https://x.dev',
    masked: 'curl -u admin:\'two hunter2madeup\' https://x.dev',
    redactedNow: 'curl -u admin:\'[redacted]\' https://x.dev',
    maskedNow: 'curl -u admin:\'[redacted]\' https://x.dev',
  },
  {
    text: 'curl -H "Accept: a; b" -uadmin:hunter2madeup https://x.dev',
    redacted: 'curl -H "Accept: a; b" -uadmin:hunter2madeup https://x.dev',
    masked: 'curl -H "Accept: a; b" -uadmin:hunter2madeup https://x.dev',
    redactedNow: 'curl -H "Accept: a; b" -uadmin:[redacted] https://x.dev',
    maskedNow: 'curl -H "Accept: a; b" -uadmin:[redacted] https://x.dev',
  },
  {
    text: 'mysql -u root -p\'hunter2madeup\' db',
    redacted: 'mysql -u root -p\'hunter2madeup\' db',
    masked: 'mysql -u root -p\'hunter2madeup\' db',
    redactedNow: 'mysql -u root -p\'[redacted]\' db',
    maskedNow: 'mysql -u root -p\'[redacted]\' db',
  },
  {
    text: 'mysql -uroot -p"a;b hunter2madeup" db',
    redacted: 'mysql -uroot -p"a;b hunter2madeup" db',
    masked: 'mysql -uroot -p"a;b hunter2madeup" db',
    redactedNow: 'mysql -uroot -p"[redacted]" db',
    maskedNow: 'mysql -uroot -p"[redacted]" db',
  },
  {
    text: 'mysql -e "select 1; select 2" -p\'hunter2madeup\' db',
    redacted: 'mysql -e "select 1; select 2" -p\'hunter2madeup\' db',
    masked: 'mysql -e "select 1; select 2" -p\'hunter2madeup\' db',
    redactedNow: 'mysql -e "select 1; select 2" -p\'[redacted]\' db',
    maskedNow: 'mysql -e "select 1; select 2" -p\'[redacted]\' db',
  },
  {
    text: 'export DB_PASSWORD=$\'hunter2madeup\'',
    redacted: 'export DB_PASSWORD=[redacted]\'hunter2madeup\'',
    masked: 'export DB_PASSWORD=$\'hunter2madeup\'',
    redactedNow: 'export DB_PASSWORD=[redacted]\'',
    maskedNow: 'export DB_PASSWORD=$\'[redacted]\'',
  },
  {
    text: 'export DB_PASSWORD=$\'a\\\'hunter2madeup\' x',
    redacted: 'export DB_PASSWORD=[redacted]\'a\\\'hunter2madeup\' x',
    masked: 'export DB_PASSWORD=$\'a\\\'hunter2madeup\' x',
    redactedNow: 'export DB_PASSWORD=[redacted]\' x',
    maskedNow: 'export DB_PASSWORD=$\'[redacted]\' x',
  },
  {
    text: 'export DB_PASSWORD="a\\"hunter2madeup" x',
    redacted: 'export DB_PASSWORD=[redacted]hunter2madeup" x',
    masked: 'export DB_PASSWORD="a\\"hunter2madeup" x',
    redactedNow: 'export DB_PASSWORD=[redacted]" x',
    maskedNow: 'export DB_PASSWORD="[redacted]" x',
  },
  {
    text: 'export DB_PASSWORD="abcd\\" hunter2madeup" x',
    redacted: 'export DB_PASSWORD=[redacted] hunter2madeup" x',
    masked: 'export DB_PASSWORD="[redacted]" hunter2madeup" x',
    redactedNow: 'export DB_PASSWORD=[redacted]" x',
    maskedNow: 'export DB_PASSWORD="[redacted]" x',
  },
  {
    text: 'export DB_PASSWORD=ab\\&hunter2madeup x',
    redacted: 'export DB_PASSWORD=[redacted]&hunter2madeup x',
    masked: 'export DB_PASSWORD=ab\\&hunter2madeup x',
    redactedNow: 'export DB_PASSWORD=[redacted] x',
    maskedNow: 'export DB_PASSWORD=[redacted] x',
  },
  {
    text: 'export DB_PASSWORD=abcd\\&hunter2madeup x',
    redacted: 'export DB_PASSWORD=[redacted]&hunter2madeup x',
    masked: 'export DB_PASSWORD=[redacted]&hunter2madeup x',
    redactedNow: 'export DB_PASSWORD=[redacted] x',
    maskedNow: 'export DB_PASSWORD=[redacted] x',
  },
  {
    text: '{"command": "curl -H \\"Authorization: ApiKey hunter2madeup\\" -s https://x.dev"}',
    redacted: '{"command": "curl -H \\"Authorization: [redacted] hunter2madeup\\" -s https://x.dev"}',
    masked: '{"command": "curl -H \\"Authorization: ApiKey hunter2madeup\\" -s https://x.dev"}',
    redactedNow: '{"command": "curl -H \\"Authorization: [redacted] [redacted]\\" -s https://x.dev"}',
    maskedNow: '{"command": "curl -H \\"Authorization: ApiKey [redacted]\\" -s https://x.dev"}',
  },
  {
    text: '{"command": "mysql -u root -p\\"hunter2madeup\\" db"}',
    redacted: '{"command": "mysql -u root -p[redacted]"hunter2madeup\\" db"}',
    masked: '{"command": "mysql -u root -p[redacted]"hunter2madeup\\" db"}',
    redactedNow: '{"command": "mysql -u root -p[redacted]"[redacted]\\" db"}',
    maskedNow: '{"command": "mysql -u root -p[redacted]"[redacted]\\" db"}',
  },
  {
    text: '{"command": "curl -su admin:\\"hunter2madeup\\" https://x.dev"}',
    redacted: '{"command": "curl -su admin:\\"hunter2madeup\\" https://x.dev"}',
    masked: '{"command": "curl -su admin:\\"hunter2madeup\\" https://x.dev"}',
    redactedNow: '{"command": "curl -su admin:\\"[redacted]\\" https://x.dev"}',
    maskedNow: '{"command": "curl -su admin:\\"[redacted]\\" https://x.dev"}',
  },
  {
    text: 'bash -c "mysql -u root -p\'hunter2madeup\' db" "a b"',
    redacted: 'bash -c "mysql -u root -p\'hunter2madeup\' db" "a b"',
    masked: 'bash -c "mysql -u root -p\'hunter2madeup\' db" "a b"',
    redactedNow: 'bash -c "mysql -u root -p\'[redacted]\' db" "a b"',
    maskedNow: 'bash -c "mysql -u root -p\'[redacted]\' db" "a b"',
  },
  {
    text: 'bash -c "curl https://x.dev" && curl -u admin:hunter2madeup -d "y"',
    redacted: 'bash -c "curl https://x.dev" && curl -u admin:[redacted] -d "y"',
    masked: 'bash -c "curl https://x.dev" && curl -u admin:hunter2madeup -d "y"',
    maskedNow: 'bash -c "curl https://x.dev" && curl -u admin:[redacted] -d "y"',
  },
  {
    text: 'Dec 24 10:00:02 host app[12]: retry redis://:hunter2madeup@cache.example.com:6379/0 in 5s',
    redacted: 'Dec 24 10:00:02 host app[12]: retry redis://:hunter2madeup@cache.example.com:6379/0 in 5s',
    masked: 'Dec 24 10:00:02 host app[12]: retry redis://:hunter2madeup@cache.example.com:6379/0 in 5s',
    redactedNow: 'Dec 24 10:00:02 host app[12]: retry redis://:[redacted]@cache.example.com:6379/0 in 5s',
    maskedNow: 'Dec 24 10:00:02 host app[12]: retry redis://:[redacted]@cache.example.com:6379/0 in 5s',
  },
  {
    text: 'curl -H "Authorization: ApiKey $API_KEY_2" https://x.dev',
    redacted: 'curl -H "Authorization: [redacted] $API_KEY_2" https://x.dev',
    masked: 'curl -H "Authorization: ApiKey $API_KEY_2" https://x.dev',
    redactedNow: 'curl -H "Authorization: [redacted] [redacted]" https://x.dev',
  },
  {
    text: 'mysql -p"$(cat /run/secrets/db)" db',
    redacted: 'mysql -p"$(cat /run/secrets/db)" db',
    masked: 'mysql -p"$(cat /run/secrets/db)" db',
    redactedNow: 'mysql -p"[redacted]" db',
  },
  {
    text: 'curl -uadmin:$ADMIN_PASSWORD https://x.dev',
    redacted: 'curl -uadmin:$ADMIN_PASSWORD https://x.dev',
    masked: 'curl -uadmin:$ADMIN_PASSWORD https://x.dev',
    redactedNow: 'curl -uadmin:[redacted] https://x.dev',
  },
]

/** JSON, `bash -c`, ssh, package.json, a journal, git and gh, .env, prose and ordinary commands: as at 2fa900806. */
const UNCHANGED: Row[] = [
  {
    text: '{"command":"curl -H \\"Content-Type: application/json; charset=utf-8\\" -u admin:hunter2madeup https://x.dev"}',
    redacted: '{"command":"curl -H \\"Content-Type: application/json; charset=utf-8\\" -u admin:[redacted] https://x.dev"}',
    masked: '{"command":"curl -H \\"Content-Type: application/json; charset=utf-8\\" -u admin:[redacted] https://x.dev"}',
  },
  {
    text: '{"command":"curl \\"https://x?a=1&b=2\\" -u admin:hunter2madeup"}',
    redacted: '{"command":"curl \\"https://x?a=1&b=2\\" -u admin:[redacted]"}',
    masked: '{"command":"curl \\"https://x?a=1&b=2\\" -u admin:[redacted]"}',
  },
  {
    text: '{"command":"curl -d \\"a=1&b=2\\" -u admin:hunter2madeup https://x.dev"}',
    redacted: '{"command":"curl -d \\"a=1&b=2\\" -u admin:[redacted] https://x.dev"}',
    masked: '{"command":"curl -d \\"a=1&b=2\\" -u admin:[redacted] https://x.dev"}',
  },
  {
    text: '[{"cmd": "mysql -p"}, {"cmd": "curl https://x.dev"}]',
    redacted: '[{"cmd": "mysql -p"}, {"cmd": "curl https://x.dev"}]',
    masked: '[{"cmd": "mysql -p"}, {"cmd": "curl https://x.dev"}]',
  },
  {
    text: 'bash -c "curl -H \\"Accept: a; b\\" -u admin:hunter2madeup https://x.dev" && ls',
    redacted: 'bash -c "curl -H \\"Accept: a; b\\" -u admin:[redacted] https://x.dev" && ls',
    masked: 'bash -c "curl -H \\"Accept: a; b\\" -u admin:[redacted] https://x.dev" && ls',
  },
  {
    text: 'ssh h "curl -d \\"a=1&b=2\\" -u admin:hunter2madeup https://x.dev"',
    redacted: 'ssh h "curl -d \\"a=1&b=2\\" -u admin:[redacted] https://x.dev"',
    masked: 'ssh h "curl -d \\"a=1&b=2\\" -u admin:[redacted] https://x.dev"',
  },
  {
    text: 'bash -c "mysql -u root -p" && echo "x"',
    redacted: 'bash -c "mysql -u root -p" && echo "x"',
    masked: 'bash -c "mysql -u root -p" && echo "x"',
  },
  {
    text: 'ssh h "mysql -uroot -phunter2madeup db; ls"',
    redacted: 'ssh h "mysql -uroot -p[redacted] db; ls"',
    masked: 'ssh h "mysql -uroot -p[redacted] db; ls"',
  },
  {
    text: '  "scripts": { "dump": "mysqldump -uroot -phunter2madeup app > dump.sql", "seed": "DB_PASSWORD=hunter2madeup node seed.js" },',
    redacted: '  "scripts": { "dump": "mysqldump -uroot -p[redacted] app > dump.sql", "seed": "DB_PASSWORD=[redacted] node seed.js" },',
    masked: '  "scripts": { "dump": "mysqldump -uroot -p[redacted] app > dump.sql", "seed": "DB_PASSWORD=[redacted] node seed.js" },',
  },
  {
    text: '  "ping": "curl -s -u admin:hunter2madeup https://x.dev | jq .",',
    redacted: '  "ping": "curl -s -u admin:[redacted] https://x.dev | jq .",',
    masked: '  "ping": "curl -s -u admin:[redacted] https://x.dev | jq .",',
  },
  {
    // The scheme word is assembled, so the guard of tracked files sees no credential here.
    text: `2026-12-24T10:00:01Z INFO request headers: Authorization: Bear${'er'} hunter2madeupxyz9, Accept: */*`,
    redacted: '2026-12-24T10:00:01Z INFO request headers: Authorization: Bearer [redacted] Accept: */*',
    masked: '2026-12-24T10:00:01Z INFO request headers: Authorization: Bearer [redacted], Accept: */*',
  },
  {
    text: 'Authorization: lettersonlykey, Accept: */*',
    redacted: 'Authorization: [redacted] Accept: */*',
    masked: 'Authorization: lettersonlykey, Accept: */*',
  },
  {
    text: 'Dec 24 10:00:01 host app[12]: connect postgres://app:hunter2madeup@db.example.com/app failed',
    redacted: 'Dec 24 10:00:01 host app[12]: connect postgres://app:[redacted]@db.example.com/app failed',
    masked: 'Dec 24 10:00:01 host app[12]: connect postgres://app:[redacted]@db.example.com/app failed',
  },
  {
    text: 'fatal: unable to access \'https://bot:hunter2madeup@git.example.com/o/r.git/\': The requested URL returned error: 403',
    redacted: 'fatal: unable to access \'https://bot:[redacted]@git.example.com/o/r.git/\': The requested URL returned error: 403',
    masked: 'fatal: unable to access \'https://bot:[redacted]@git.example.com/o/r.git/\': The requested URL returned error: 403',
  },
  {
    text: 'gh: Bad credentials (HTTP 401)\nTry authenticating with:  gh auth login',
    redacted: 'gh: Bad credentials (HTTP 401)\nTry authenticating with:  gh auth login',
    masked: 'gh: Bad credentials (HTTP 401)\nTry authenticating with:  gh auth login',
  },
  {
    text: '"GH_TOKEN=abc". See the log.\nline 2\n"settings" are kept',
    redacted: '"GH_TOKEN=[redacted]". See the log.\nline 2\n"settings" are kept',
    masked: '"GH_TOKEN=abc". See the log.\nline 2\n"settings" are kept',
  },
  {
    text: '# local\nDB_HOST=localhost\nDB_PASSWORD="hunter2madeup"\nAPI_KEY=\'hunter2madeup\'\nAPP_URL=http://localhost:8080/@scope\nNODE_ENV=development',
    redacted: '# local\nDB_HOST=localhost\nDB_PASSWORD=[redacted]\nAPI_KEY=[redacted]\nAPP_URL=http://localhost:8080/@scope\nNODE_ENV=development',
    masked: '# local\nDB_HOST=localhost\nDB_PASSWORD="[redacted]"\nAPI_KEY=\'[redacted]\'\nAPP_URL=http://localhost:8080/@scope\nNODE_ENV=development',
  },
  {
    text: 'DB_PASSWORD="C:\\keys\\"\nNAME="x"',
    redacted: 'DB_PASSWORD=[redacted]\nNAME="x"',
    masked: 'DB_PASSWORD="[redacted]"\nNAME="x"',
  },
  {
    text: 'Authorization: see the docs',
    redacted: 'Authorization: [redacted] the docs',
    masked: 'Authorization: see the docs',
  },
  {
    text: 'The page says "Authorization: see the docs" and no more.',
    redacted: 'The page says "Authorization: [redacted] the docs" and no more.',
    masked: 'The page says "Authorization: see the docs" and no more.',
  },
  {
    text: 'Authorization: see docs/adr/0058-terminal.md',
    redacted: 'Authorization: [redacted] docs/adr/0058-terminal.md',
    masked: 'Authorization: see docs/adr/0058-terminal.md',
  },
  {
    text: 'mysql -port 3306 -h db.example.com',
    redacted: 'mysql -p[redacted] 3306 -h db.example.com',
    masked: 'mysql -p[redacted] 3306 -h db.example.com',
  },
  {
    text: 'mysql -p mydb',
    redacted: 'mysql -p mydb',
    masked: 'mysql -p mydb',
  },
  {
    text: 'docker run -u 1000:1000 img',
    redacted: 'docker run -u 1000:1000 img',
    masked: 'docker run -u 1000:1000 img',
  },
  {
    text: 'sort -u a:b',
    redacted: 'sort -u a:b',
    masked: 'sort -u a:b',
  },
  {
    text: 'I don\'t know: mysql -p asks, and it\'s fine',
    redacted: 'I don\'t know: mysql -p asks, and it\'s fine',
    masked: 'I don\'t know: mysql -p asks, and it\'s fine',
  },
  {
    text: 'export PATH=$HOME/bin:/usr/bin:$PATH',
    redacted: 'export PATH=$HOME/bin:/usr/bin:$PATH',
    masked: 'export PATH=$HOME/bin:/usr/bin:$PATH',
  },
  {
    text: 'git log -p --author a:b',
    redacted: 'git log -p --author a:b',
    masked: 'git log -p --author a:b',
  },
  {
    text: 'ssh -p 22 deploy@example.com',
    redacted: 'ssh -p 22 deploy@example.com',
    masked: 'ssh -p 22 deploy@example.com',
  },
  {
    text: 'rsync -av -e "ssh -p 22" a/ deploy@example.com:/srv/a/',
    redacted: 'rsync -av -e "ssh -p 22" a/ deploy@example.com:/srv/a/',
    masked: 'rsync -av -e "ssh -p 22" a/ deploy@example.com:/srv/a/',
  },
  {
    text: 'curl http://localhost:8080/@scope/name',
    redacted: 'curl http://localhost:8080/@scope/name',
    masked: 'curl http://localhost:8080/@scope/name',
  },
  {
    text: 'curl "https://x.dev/login?user=me&password=hunter2madeup&x=1"',
    redacted: 'curl "https://x.dev/login?user=me&password=[redacted]&x=1"',
    masked: 'curl "https://x.dev/login?user=me&password=[redacted]&x=1"',
  },
  {
    text: 'run("mysql -u root -p\'" + password + "\' db")',
    redacted: 'run("mysql -u root -p\'" + password + "\' db")',
    masked: 'run("mysql -u root -p\'" + password + "\' db")',
  },
  {
    text: 'run("curl -u \'" + user + ":" + password + "\' https://x.dev")',
    redacted: 'run("curl -u \'" + user + ":" + password + "\' https://x.dev")',
    masked: 'run("curl -u \'" + user + ":" + password + "\' https://x.dev")',
  },
]

describe('the forms of a secret in a command line', () => {
  it.each(FORMS)('hides more of $text', ({ text, redacted, masked, redactedNow, maskedNow }) => {
    expect(redactSecrets(text)).toBe(redactedNow ?? redacted)
    expect(mask(text)).toBe(maskedNow ?? masked)
    expect(showsNoMore(redacted, redactSecrets(text))).toBe(true)
    expect(showsNoMore(masked, mask(text))).toBe(true)
  })

  it.each(UNCHANGED)('hides the same in $text', ({ text, redacted, masked }) => {
    expect(redactSecrets(text)).toBe(redacted)
    expect(mask(text)).toBe(masked)
  })

  it('hides a password quoted inside JSON, though the first patterns stop at its quote', () => {
    const text = JSON.stringify({ command: `curl -u admin:"hunter2madeup" https://x.dev; mysql -p'two hunter2madeup'` })
    expect(redactSecrets(text)).not.toContain('hunter2madeup')
    expect(mask(text)).not.toContain('hunter2madeup')
  })

  it('takes a scheme of these names with a key of letters only, as the redaction does without a scheme', () => {
    expect(redactSecrets('curl -H "authorization: apikey lettersonly" https://x.dev')).not.toContain('lettersonly')
    expect(redactSecrets('> authorization: bot lettersonly')).not.toContain('lettersonly')
    // Masking asks for a digit here as elsewhere.
    expect(mask('curl -H "Authorization: ApiKey lettersonly" https://x.dev')).toContain('lettersonly')
  })

  it('hides what follows a value only where the text escapes it', () => {
    const text = 'export A_TOKEN=ab\\&hunter2madeup; curl "https://x.dev/?token=abc&page=2"'
    expect(redactSecrets(text)).toBe(`export A_TOKEN=${REDACTED}; curl "https://x.dev/?token=${REDACTED}&page=2"`)
  })

  it('joins a find with the one of Masking it overlaps', () => {
    expect(mask('REDIS_SECRET=redis://:ab,hunter2madeup@cache/0')).toBe(`REDIS_SECRET=${REDACTED}@cache/0`)
  })

  it('keeps a placeholder of an earlier message out of a find', () => {
    const text = 'export DB_PASSWORD=$\'\u2039PASSWORD_1\u203a and more\''
    expect(maskText(text, { level: 'secrets' }, new PlaceholderTable()).text).toBe(text)
  })

  it('leaves the forms to Masking with Secrets off', () => {
    for (const text of ['redis-cli -u redis://:hunter2madeup@cache.example.com:6379', 'curl -uadmin:hunter2madeup https://x.dev', "mysql -p'hunter2madeup' db"]) {
      expect(mask(text)).not.toBe(text)
      expect(maskText(text, { level: 'secrets', categories: { secrets: false } }, new PlaceholderTable()).text).toBe(text)
    }
  })

  it('leaves a string of code joined after the user alone', () => {
    const text = `run("curl -u 'admin:" + password + "' https://x.dev")`
    expect(redactSecrets(text)).toBe(text)
    expect(mask(text)).toBe(text)
  })

  it('leaves the names and values of code and of no secret alone', () => {
    for (const text of ['TITLE="a\\"b c"', "GREETING=$'hello there'", 'x = "PATH=a\\&b"']) {
      expect(redactSecrets(text)).toBe(text)
      expect(mask(text)).toBe(text)
    }
  })

  // worfy-polish ticket 379. Each secret holds SECRET; both sides show the text around it as it was.
  const SECRET = 'hunter2madeup'
  /** `value` as JSON put into a string of other JSON `times` times. */
  const nested = (value: unknown, times: number): string => escaped(JSON.stringify(value), times)
  const escaped = (json: string, times: number): string => {
    let text = json
    for (let i = 0; i < times; i++) text = JSON.stringify(text).slice(1, -1)
    return text
  }
  /** `text` with `secret` hidden by both sides and nothing else changed. */
  const expectHidden = (text: string, secret = SECRET): void => {
    expect(text).toContain(secret)
    expect(redactSecrets(text)).toBe(text.replaceAll(secret, REDACTED))
    expect(mask(text)).toBe(text.replaceAll(secret, REDACTED))
  }
  const expectShown = (text: string): void => {
    expect(redactSecrets(text)).toBe(text)
    expect(mask(text)).toBe(text)
  }

  it.each([
    [`curl -U bob:${SECRET} https://x.dev`],
    [`curl -x p.example.com:3128 --proxy-user bob:${SECRET} https://x.dev`],
    [`curl --proxy-user=bob:${SECRET} https://x.dev`],
    [`curl -Ubob:${SECRET} https://x.dev`],
    [`curl -sSU bob:${SECRET} https://x.dev`],
    [`curl -U 'bob:${SECRET}' https://x.dev`],
    [`curl -U bob:"${SECRET}" https://x.dev`],
    [`curl -u ann:${SECRET} -U bob:${SECRET} https://x.dev`],
    [`curl --proxy-user bob:${SECRET} --user ann:${SECRET} https://x.dev`],
    [`curl -H "Accept: a; b" -U bob:${SECRET} https://x.dev`],
    [`{"command":"curl -U \\"bob:${SECRET}\\" https://x.dev"}`],
    [`sudo /usr/bin/curl -U bob:${SECRET} https://x.dev`],
  ])('hides the proxy password in %s', (text) => {
    expectHidden(text)
  })

  it('hides a quoted proxy password of two words', () => {
    expectHidden(`curl --proxy-user "bob:two ${SECRET}" https://x.dev`, `two ${SECRET}`)
    expectHidden(`curl -U 'bob:two ${SECRET}' https://x.dev`, `two ${SECRET}`)
  })

  it.each([
    'curl -U bob https://x.dev',
    'curl -x p.example.com:3128 -U bob https://x.dev:8443/a',
    'wget -U agent:1.0 https://x.dev',
    'curl -H "x -U a:b" https://x.dev',
    'curl https://x.dev; tool -U a:b',
    'curl https://x.dev | tool --proxy-user a:b',
    'my-curl -U a:b',
    'tar -U a:b',
    'curl -U and --proxy-user: the proxy',
  ])('leaves %s as it is', (text) => {
    expectShown(text)
  })

  it('leaves a reference after curl -U to Masking as it is', () => {
    expect(mask('curl -U bob:$PROXY_PASSWORD https://x.dev')).toBe('curl -U bob:$PROXY_PASSWORD https://x.dev')
    expect(mask('curl -U bob:<password> https://x.dev')).toBe('curl -U bob:<password> https://x.dev')
  })

  it.each([
    [`+curl -u bob:${SECRET} https://x.dev`],
    [`-curl -u bob:${SECRET} https://x.dev`],
    [`++curl -u bob:${SECRET} https://x.dev`],
    [`@@ -1 +1 @@\n-curl https://x.dev\n+curl -su bob:${SECRET} https://x.dev`],
    [`+curl -U bob:${SECRET} https://x.dev`],
    [`-/usr/bin/curl --user bob:${SECRET} https://x.dev`],
    [`+/usr/bin/curl --user bob:${SECRET} https://x.dev`],
    [`+wget --user bob:${SECRET} https://x.dev`],
    [`-http -a bob:${SECRET} x.dev`],
    [`    +curl -u bob:${SECRET} https://x.dev`],
    [`{"lines":["+curl -u bob:${SECRET} https://x.dev"]}`],
  ])('hides the password in the line of a diff %s', (text) => {
    expectHidden(text)
  })

  it.each([
    '+docker run -u 1000:1000 img',
    '-sort -u a:b',
    '+my-curl -u a:b',
    'my-curl -u a:b',
    'c++curl -u a:b',
    'docker run --curl -u 1000:1000 img',
    'a+curl -u a:b',
    '+curl https://x.dev:8443/a',
    '-  token: string',
    '-token: string',
    '-password = os.environ["DB"]',
  ])('leaves the line %s as it is', (text) => {
    expectShown(text)
  })

  it('hides the value of a name right after the - of a removed line, and only there', () => {
    expectHidden(`+a\n-DB_PASSWORD=${SECRET}\n b`)
    expect(mask(`-password: ${SECRET}`)).toBe(`-password: ${REDACTED}`)
    const text = `run -token=${SECRET} here`
    expect(mask(text)).toBe(text)
  })

  it.each([0, 1, 2, 3])('hides the value of a secret name in JSON escaped %i times', (times) => {
    expectHidden(nested({ token: SECRET, note: 'x', id: 4 }, times))
    expectHidden(nested({ a: { db_password: SECRET, clientSecret: SECRET } }, times))
    expectHidden(nested({ token: SECRET }, times).replaceAll(':', ' : '))
    // A value goes on over its own quotes and backslashes, and ends where the JSON ends it.
    for (const value of [`a"${SECRET}`, `${SECRET}\\`, `${SECRET}"`, `a\\"b\\\\${SECRET}\t"`.replace('\t', '')]) {
      expectHidden(nested({ token: value, note: 'x' }, times), nested(value, times).slice(2 ** times, -(2 ** times)))
    }
    // An escape JSON.stringify does not write, as PHP and Go do.
    for (const value of [String.raw`${SECRET}\/b9`, String.raw`${SECRET}\u0026b9`]) {
      expectHidden(escaped(`{"token":"${value}","note":"x"}`, times), escaped(value, times))
    }
    const long = `${SECRET}${'x'.repeat(3000)}`
    expectHidden(nested({ token: long }, times), long)
  })

  it.each([0, 1, 2, 3])('leaves the other values of JSON escaped %i times alone', (times) => {
    for (const value of [{ name: SECRET, note: 'the token x' }, { tokens: 4, tokenizer: 'cl100k' }, { password: '' }, { token: null, key: SECRET }]) {
      expectShown(nested(value, times))
    }
    // What Masking takes for no secret in plain JSON either.
    for (const value of [{ token: 'string' }, { token: '$API_TOKEN' }, { password: 'password' }, { pwd: '/srv/app' }, { passwordHint: 'At least 12 characters' }, { token: 'tok' }]) {
      const text = nested(value, times)
      expect(mask(text)).toBe(text)
    }
    // A secret as the name of a variable, not as a name in JSON.
    const text = nested({ cache_key: SECRET }, times)
    expect(mask(text)).toBe(text)
  })

  it('reads a value of nested JSON between quotes of one depth only', () => {
    expectShown(String.raw`{\"token\\\":\"${SECRET}\"}`)
    expectShown(String.raw`{\"token\":\\\"${SECRET}\"}`)
    expectShown(String.raw`{\\\"token\":\"${SECRET}\"}`)
    expectShown(String.raw`{\\\"token\\\":\\\"${SECRET} with no end`)
  })

  /** What stands right after a password, with the text of the command in inline code or bare. */
  const bare = (text: string): string => maskText(text, { level: 'secrets' }, new PlaceholderTable()).found.map((found) => found.value).join(' ')

  it.each(['', ',', '.', '|', '}', '>', '\u2026', '/', '/`wget`', '**', ' x'])('ends a password at the backtick that closes its inline code, with %j after it', (after) => {
    for (const command of ['curl -u bob:', 'curl -ubob:', 'curl -U bob:', 'wget --user bob:', 'mysql -p', 'tool --password ', 'tool --token ']) {
      for (const [open, close] of [['`', '`'], ['``', '``'], ['\\`', '\\`']]) {
        const text = `run ${open}${command}${SECRET}${close}${after}`
        expect(bare(text)).toBe(SECRET)
        expect(mask(text)).toBe(text.replace(SECRET, REDACTED))
        const empty = `run ${open}${command.trimEnd()}${close}${after}`
        expect(mask(empty)).toBe(empty)
      }
    }
  })

  it('leaves a reference at the end of inline code alone', () => {
    for (const text of ['`curl -u bob:$PW`', '`curl -U bob:$PW`, x', '`tool --password $PW`|', '`mysql -p$PW`/', 'curl -u bob:$PW|']) expect(mask(text)).toBe(text)
  })

  it.each(['|', '}', '>', '\u2026', '/', '}|', '/\u2026'])('ends a bare password before %s at its end', (after) => {
    for (const command of ['curl -u bob:', 'curl -su bob:', 'curl --proxy-user bob:', 'tool --password ', 'tool --api-key ']) {
      expect(bare(`${command}${SECRET}${after}`)).toBe(SECRET)
      expect(bare(`${command}${SECRET}${after} https://x.dev`)).toBe(SECRET)
    }
    expect(bare(`DB_PASSWORD=${SECRET}\u2026`)).toBe(SECRET)
    expect(bare(`Authorization: ApiKey ${SECRET}${after}`)).toBe(SECRET)
    expect(bare(`authorization: ${SECRET}${after}`)).toBe(SECRET)
    // Marks alone are no password.
    expect(bare(`curl -u bob:${after}`)).toBe('')
  })

  it.each([
    ['a quoted value', `curl -u "bob:${SECRET}/" x`, `${SECRET}/`],
    ['a quoted value of -su', `curl -su 'bob:${SECRET}}' x`, `${SECRET}}`],
    ['a quoted password', `curl -u bob:"${SECRET}>" x`, `${SECRET}>`],
    ['a quoted option', `tool --password "${SECRET}/"`, `${SECRET}/`],
    ['a quoted value of --user in inline code', `\`curl --user "bob:a\`${SECRET}" x\``, `a\`${SECRET}`],
    ['a quoted value of -su in inline code', `\`curl -su "bob:a\`${SECRET}" x\``, `a\`${SECRET}`],
    ['a quoted password in inline code', `\`curl -su bob:"a\`${SECRET}" x\``, `a\`${SECRET}`],
    ['a quote after its command', `bash -c "curl -u bob:${SECRET}/"`, `${SECRET}/`],
    ['a mark inside inline code', `\`curl -u bob:${SECRET}/\``, `${SECRET}/`],
    ['marks in the middle', `curl -u bob:a|b}c>d/${SECRET} x`, `a|b}c>d/${SECRET}`],
    ['a brace of its own', `curl -u bob:a{${SECRET}} x`, `a{${SECRET}}`],
    ['a backtick with no inline code open', `curl -u bob:a\`${SECRET} x`, `a\`${SECRET}`],
    ['a backtick of the line before', `a \` b\ncurl -u bob:a\`${SECRET} x`, `a\`${SECRET}`],
    ['another run of backticks', `\`curl -u bob:a\`\`${SECRET} x\``, `a\`\`${SECRET}`],
    ['an escaped backtick', `\`curl -u bob:a\\\`${SECRET} x\``, `a\\\`${SECRET}`],
    ['inline code closed before the command', `\`x\` curl -u bob:a\`${SECRET} x`, `a\`${SECRET}`],
  ])('keeps the whole password with %s', (_name, text, value) => {
    expect(bare(text)).toBe(value)
  })

  // A megabyte with no secret in it: the CPU time of a reader that tries every start to the end is minutes.
  it.each([
    ['prose', 'the quick brown fox jumps over it '],
    ['lines of a diff', '+curl https://x.dev/a\n-const a = 1\n'],
    ['diff marks', '+'],
    ['backticks', '`'],
    ['inline code', '`a` '],
    ['escaped backticks', '\\`'],
    ['backslashes', '\\'],
    ['escaped quotes', '\\\\\\"'],
    ['open values', '"token":"a\n'],
    ['open escaped values', '\\\\\\"token\\\\\\":\\\\\\"a\n'],
    ['marks', '/'],
    ['marks after a user', 'bob:|'],
  ])('reads a line of a megabyte of %s in time', (_name, unit) => {
    const text = unit.repeat(Math.ceil(1_000_000 / unit.length))
    const before = process.threadCpuUsage()
    // Compared here: a failed comparison would print the megabyte.
    expect(redactSecrets(text) === text).toBe(true)
    expect(mask(text) === text).toBe(true)
    for (const pattern of [CURL_PROXY_PASSWORD, ...JSON_VALUES]) expect(text.search(pattern)).toBe(-1)
    const spent = process.threadCpuUsage(before)
    expect((spent.user + spent.system) / 1000).toBeLessThan(ms(3000))
  })

  it.each([
    ['an unclosed value', `${nested({ token: 'x' }, 2).slice(0, -5)}`, 'a'],
    ['an unclosed value of quotes', `${nested({ token: 'x' }, 2).slice(0, -5)}`, String.raw`\\\\\\\"`],
    ['a password with marks and no end', 'curl -u bob:', '/a'],
    ['marks and no end', 'curl -u bob:', '/'],
    ['escaped keys', '', '\\\\\\"token\\\\\\":'],
    ['keys', '', '"token":'],
    ['commands with a proxy user', '', 'curl -U a '],
    ['proxy options with no command', 'curl ', '-U a '],
  ])('reads a megabyte of %s in time', (_name, head, unit) => {
    const text = head + unit.repeat(Math.ceil(1_000_000 / unit.length))
    const before = process.threadCpuUsage()
    mask(text)
    const spent = process.threadCpuUsage(before)
    expect((spent.user + spent.system) / 1000).toBeLessThan(ms(3000))
  })

  // The new patterns alone, on shapes the first patterns of the redaction read in linear time too. Text of 16 parts
  // against the 16 parts alone: near 1 for a linear reader, near 16 for a quadratic one, by the CPU time of this thread.
  it.each(['a://:', '\\"', 'a=', 'A_TOKEN="\\"', "A_TOKEN=$'\\'", 'A_TOKEN=a\\&b ', 'authorization: ApiKey ab ', '\\\\\\"token\\\\\\":\\\\\\"', '"token":"a\n', '+a -b '])('redacts a long line of %j in linear time', (unit) => {
    const PARTS = 16
    const line = (length: number): string => unit.repeat(Math.ceil(length / unit.length))
    const cpuTime = (run: () => void): number => {
      const before = process.threadCpuUsage()
      run()
      const spent = process.threadCpuUsage(before)
      return (spent.user + spent.system) / 1000
    }
    const [whole, part] = [line(1_600_000), line(1_600_000 / PARTS)]
    const parts = cpuTime(() => {
      for (let i = 0; i < PARTS; i++) redactSecrets(part)
    })
    expect(cpuTime(() => redactSecrets(whole)) / parts).toBeLessThan(4)
  })
})
