// Whose token gh takes and what GitHub answered (src/main/github/auth-diagnosis.ts, worfy-auth-check ticket 05),
// on the answers of gh 2.97 that ticket 01 recorded (test/fixtures/gh-auth/, scrubbed).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  environmentEntry,
  environmentToken,
  removeVariableCommand,
  repoAccess,
  signInWithoutVariables,
  ssoOf,
  sourceText,
  tokenSource,
} from '../../src/main/github/auth-diagnosis'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'gh-auth')
/** What gh printed for a case, stdout and stderr together, as the runner hands them over. */
const printed = (name: string): string => `${readFileSync(join(FIXTURES, `${name}.stdout`), 'utf8')}\n${readFileSync(join(FIXTURES, `${name}.stderr`), 'utf8')}`
/** A token shaped as gh's, built here so that no token-shaped text sits in the source (scripts/check-personal.mjs). */
const SHAPED = ['ghp', '0123456789abcdefghijklmnopqrstuvwxyzAB'].join('_')
const exitOf = (name: string): number => Number(readFileSync(join(FIXTURES, `${name}.exit`), 'utf8').trim())

describe('whose token gh takes', () => {
  it('GH_TOKEN, then GITHUB_TOKEN, then the keyring; an empty variable is unset', () => {
    expect(environmentToken({ GH_TOKEN: 'x', GITHUB_TOKEN: 'y' }, 'darwin')).toBe('GH_TOKEN')
    expect(environmentToken({ GITHUB_TOKEN: 'y' }, 'darwin')).toBe('GITHUB_TOKEN')
    expect(environmentToken({ GH_TOKEN: '', GITHUB_TOKEN: 'y' }, 'darwin')).toBe('GITHUB_TOKEN')
    expect(environmentToken({ GH_TOKEN: '' }, 'darwin')).toBeNull()
    expect(environmentToken({}, 'darwin')).toBeNull()
  })

  it('on Windows the name compares without case, as the system does; elsewhere it does not', () => {
    expect(environmentToken({ Gh_Token: 'x' }, 'win32')).toBe('GH_TOKEN')
    expect(environmentToken({ Gh_Token: 'x' }, 'darwin')).toBeNull()
  })

  it("the Profile's account wins over any variable; without one the variable, else the keyring", () => {
    expect(tokenSource({ account: 'alice', env: { GH_TOKEN: 'x' }, platform: 'darwin' })).toEqual({ kind: 'account', login: 'alice' })
    expect(tokenSource({ account: null, env: { GITHUB_TOKEN: 'x' }, platform: 'darwin' })).toEqual({ kind: 'environment', variable: 'GITHUB_TOKEN' })
    expect(tokenSource({ account: null, env: {}, platform: 'darwin' })).toEqual({ kind: 'keyring' })
  })

  it('the source in words names the variable or the login, never a value', () => {
    const secret = SHAPED
    const texts = [
      sourceText(tokenSource({ account: null, env: { GH_TOKEN: secret }, platform: 'darwin' })),
      sourceText(tokenSource({ account: 'alice', env: { GH_TOKEN: secret }, platform: 'darwin' })),
      sourceText(tokenSource({ account: null, env: {}, platform: 'darwin' })),
    ]
    expect(texts).toEqual(['GH_TOKEN from the environment', "the token of alice from gh's keyring", "the token of gh's active account"])
    for (const text of texts) expect(text).not.toContain(secret)
  })

  it('`gh auth status`: the entry of GH_TOKEN with its state, or none for the keyring alone', () => {
    expect(environmentEntry(printed('auth-status-keyring'))).toBeNull()
    expect(environmentEntry(printed('auth-status-gh-token-valid'))).toEqual({ variable: 'GH_TOKEN', host: 'github.com', state: 'success', active: true, login: 'alice' })
    expect(environmentEntry(printed('auth-status-gh-token-invalid'))).toEqual({ variable: 'GH_TOKEN', host: 'github.com', state: 'error', active: true, login: null })
    expect(environmentEntry(printed('auth-status-gh-token-invalid-no-login'))).toMatchObject({ variable: 'GH_TOKEN', state: 'error', login: null })
    expect(environmentEntry(printed('auth-status-no-login'))).toBeNull()
  })

  it('the commands the user copies: worfy changes no variable itself', () => {
    expect(removeVariableCommand('GH_TOKEN', 'darwin')).toBe('launchctl unsetenv GH_TOKEN')
    expect(removeVariableCommand('GITHUB_TOKEN', 'win32')).toBe("[Environment]::SetEnvironmentVariable('GITHUB_TOKEN', $null, 'User')")
    expect(signInWithoutVariables('darwin')).toBe('env -u GH_TOKEN -u GITHUB_TOKEN gh auth login')
    expect(signInWithoutVariables('win32')).toContain('Remove-Item Env:GH_TOKEN')
  })
})

describe('what GitHub answered to gh api -i repos/<owner>/<repo>', () => {
  it('401 of the fixture: the token does not work', () => {
    expect(exitOf('api-401')).toBe(1)
    expect(repoAccess({ output: printed('api-401') })).toEqual({ kind: 'bad-token' })
  })

  it('404 of the fixture: no access', () => {
    expect(repoAccess({ output: printed('api-404') })).toEqual({ kind: 'no-access' })
  })

  it('exit 4 without a token: gh has none', () => {
    expect(exitOf('api-no-auth')).toBe(4)
    expect(repoAccess({ output: printed('api-no-auth') })).toEqual({ kind: 'no-token' })
  })

  it('200: access', () => {
    expect(repoAccess({ output: 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"full_name":"acme/app"}' })).toEqual({ kind: 'ok' })
  })

  it.each([500, 502, 503, 429])('HTTP %i: unknown, never a failure', (status) => {
    expect(repoAccess({ output: `HTTP/2.0 ${status} Server Error\r\n\r\n{"message":"Server Error"}\ngh: Server Error (HTTP ${status})` })).toEqual({ kind: 'unknown', reason: `GitHub answered HTTP ${status}` })
  })

  it('a 403 of the rate limit, as the PR inbox reads it: unknown, never a failure', () => {
    const limited = { kind: 'unknown', reason: "GitHub's rate limit (HTTP 403)" }
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\nRetry-After: 60\r\n\r\n{"message":"Forbidden"}' })).toEqual(limited)
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: 1700000000\r\n\r\n{}' })).toEqual(limited)
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\n\r\n{"message":"You have exceeded a secondary rate limit."}\ngh: You have exceeded a secondary rate limit. (HTTP 403)' })).toEqual(limited)
    // Plenty of the limit left and no word of it: a refusal of this repository.
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: 4999\r\n\r\n{"message":"Forbidden"}' })).toEqual({ kind: 'refused', status: 403 })
    // A body after the blank line is not read as a header.
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\n\r\nRetry-After: 60' })).toEqual({ kind: 'refused', status: 403 })
  })

  it('another 4xx: refused with its status (a 403 of SSO is ticket 06)', () => {
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\n\r\n{}' })).toEqual({ kind: 'refused', status: 403 })
  })

  it('no network, a timeout: unknown with the last line gh printed, never the body', () => {
    expect(repoAccess({ output: 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n' })).toEqual({
      kind: 'unknown',
      reason: 'check your internet connection or https://githubstatus.com',
    })
    expect(repoAccess({ failure: 'Command failed: gh api -i repos/acme/app' })).toEqual({ kind: 'unknown', reason: 'Command failed: gh api -i repos/acme/app' })
    expect(repoAccess({ failure: '' })).toEqual({ kind: 'unknown', reason: 'gh did not answer' })
  })

  it('the 401 and 404 of the fixtures name X-GitHub-SSO only in Access-Control-Expose-Headers: no SSO is read from them', () => {
    expect(ssoOf(printed('api-401'))).toBeNull()
    expect(ssoOf(printed('api-404'))).toBeNull()
  })

  it('a token-shaped word in what gh printed does not reach the reason', () => {
    const answer = repoAccess({ output: `something went wrong with ${SHAPED}` })
    expect(JSON.stringify(answer)).not.toContain(SHAPED.slice(0, 8))
  })
})

// SAML single sign-on (worfy-auth-check ticket 06), on the fixtures written from GitHub's documentation until ticket 02's
// recorded answers come (test/fixtures/gh-auth/README.md).
describe('X-GitHub-SSO', () => {
  const LINK = 'https://github.com/orgs/acme/sso?authorization_request=0000000000000000000000000000000000000000'
  /** A 403 of `gh api -i repos/acme/web` whose X-GitHub-SSO header is `value`. */
  const refusedWith = (value: string): string => `HTTP/2.0 403 Forbidden\r\nX-Github-Sso: ${value}\r\n\r\n{"message":"Resource protected by organization SAML enforcement."}`

  it('`required; url=…` of the fixture: SSO with the organization and the link to authorize the token', () => {
    expect(exitOf('api-sso-required')).toBe(1)
    expect(ssoOf(printed('api-sso-required'))).toEqual({ kind: 'required', organization: 'acme', url: LINK })
    expect(repoAccess({ output: printed('api-sso-required') })).toEqual({ kind: 'sso', organization: 'acme', url: LINK })
  })

  it('`partial-results; organizations=…` of the fixture: part of the organizations is hidden, the answer itself is 200', () => {
    expect(exitOf('search-sso-partial-results')).toBe(0)
    expect(ssoOf(printed('search-sso-partial-results'))).toEqual({ kind: 'partial-results', organizations: ['1001', '1002'] })
    // A repository that answers 200 is reached, whatever else is hidden.
    expect(repoAccess({ output: printed('search-sso-partial-results') })).toEqual({ kind: 'ok' })
  })

  it('an answer without the header: the reading of ticket 05 unchanged', () => {
    expect(ssoOf('HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{}')).toBeNull()
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\n\r\n{}' })).toEqual({ kind: 'refused', status: 403 })
    // A header-shaped line in the body is not a header.
    expect(repoAccess({ output: `HTTP/2.0 403 Forbidden\r\n\r\nX-Github-Sso: required; url=${LINK}` })).toEqual({ kind: 'refused', status: 403 })
  })

  it("a 403 with gh's words of SAML enforcement but no header: SSO without a link", () => {
    expect(repoAccess({ output: 'HTTP/2.0 403 Forbidden\r\n\r\n{}\ngh: Resource protected by organization SAML enforcement. (HTTP 403)' })).toEqual({ kind: 'sso', organization: null, url: null })
  })

  it('`required` without a url, or with one of an enterprise: SSO, the organization from the link when there is one', () => {
    expect(repoAccess({ output: refusedWith('required') })).toEqual({ kind: 'sso', organization: null, url: null })
    const enterprise = 'https://github.com/enterprises/acme-corp/sso?authorization_request=0000'
    expect(repoAccess({ output: refusedWith(`required; url=${enterprise}`) })).toEqual({ kind: 'sso', organization: 'acme-corp', url: enterprise })
  })

  // The link is shown to the user and opened in the browser: only GitHub's own https page of an organization's SSO.
  it.each([
    ['http, not https', 'http://github.com/orgs/acme/sso?authorization_request=0000'],
    ['another host', 'https://evil.example/orgs/acme/sso?authorization_request=0000'],
    ['a host that only starts with github.com', 'https://github.com.evil.example/orgs/acme/sso'],
    ['a subdomain of github.com', 'https://gist.github.com/orgs/acme/sso'],
    // Joined here so that no address-shaped text sits in the source (scripts/check-personal.mjs).
    ['credentials before the host', ['https://github.com', 'evil.example/orgs/acme/sso'].join('@')],
    ['a user name on github.com', ['https://user', 'github.com/orgs/acme/sso'].join('@')],
    ['a port', 'https://github.com:8443/orgs/acme/sso'],
    ['another page of github.com', 'https://github.com/login/oauth/authorize?client_id=0000'],
    ['another scheme', 'javascript:alert(1)'],
    ['not an address', 'not-a-url'],
    ['more than the report takes', `https://github.com/orgs/acme/sso?authorization_request=${'0'.repeat(2000)}`],
  ])('a link with %s is not offered: SSO without a link', (_, url) => {
    expect(repoAccess({ output: refusedWith(`required; url=${url}`) })).toEqual({ kind: 'sso', organization: null, url: null })
  })

  it('the header name compares without case, as HTTP has it', () => {
    expect(ssoOf(`HTTP/2.0 403 Forbidden\r\nx-github-sso: required; url=${LINK}\r\n\r\n{}`)).toEqual({ kind: 'required', organization: 'acme', url: LINK })
  })
})
