// What the GitHub features tell Health check (worfy-auth-check ticket 07, src/main/github/github-health.ts): which of
// gh's reasons are a refused sign-in, the Project of a folder, one report per failure and an ok only after one.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { HealthReports } from '../../src/main/first-run/health-reports'
import { accessDetail, githubHealth, isConnectionFailure, isSignInFailure, projectOfFolder } from '../../src/main/github/github-health'
import { NO_ACCOUNT as SEND_NO_ACCOUNT, noAccountReason } from '../../src/main/github/pr-reply-send'
import { NO_ACCOUNT as SUBMIT_NO_ACCOUNT } from '../../src/main/github/pr-review-submit'
import type { Check, FirstRunReport } from '../../src/shared/ipc/first-run'
import { removeTestTree } from '../remove'

describe('isSignInFailure', () => {
  it.each([
    'gh: Bad credentials (HTTP 401)',
    'HTTP 401: Requires authentication (https://api.github.com/graphql)',
    "no gh login for dev-me, the Project's GitHub account: no oauth token found for github.com account dev-me; run `gh auth login` and sign in as dev-me",
    'gh auth token -u dev-me printed no token; run `gh auth login` and sign in as dev-me',
    'To get started with GitHub CLI, please run:  gh auth login',
    'GraphQL: Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.',
  ])('takes %s as a refused sign-in', (reason) => {
    expect(isSignInFailure(reason)).toBe(true)
  })

  it.each([
    'error connecting to api.github.com',
    'HTTP 502: Bad Gateway (https://api.github.com/graphql)',
    'HTTP 503: Service Unavailable',
    'GitHub rate limit: 10 of 5000 left; the PR inbox waits until 2026-11-19T10:00:00Z',
    'API rate limit exceeded for user ID 1 (HTTP 403)',
    'gh not found (gh)',
    'Command failed: gh pr list (timeout)',
    '',
  ])('does not take %s as one', (reason) => {
    expect(isSignInFailure(reason)).toBe(false)
  })

  it('takes no reason as none', () => {
    expect(isSignInFailure(null)).toBe(false)
    expect(isSignInFailure(undefined)).toBe(false)
  })
})

// worfy-polish 233: gh got no answer from GitHub, as opposed to an answer GitHub gave (HTTP 4xx/5xx, a refused sign-in,
// a rate limit). The texts are gh's own and Go's net and net/http errors gh prints as they are.
describe('isConnectionFailure', () => {
  it.each([
    'error connecting to api.github.com',
    'Post "https://api.github.com/graphql": dial tcp: lookup api.github.com: no such host',
    'Post "https://api.github.com/graphql": dial tcp 140.82.121.6:443: connect: connection refused',
    'Post "https://api.github.com/graphql": dial tcp 140.82.121.6:443: i/o timeout',
    'Post "https://api.github.com/graphql": read tcp 10.0.0.2:51234->140.82.121.6:443: read: connection reset by peer',
    'Post "https://api.github.com/graphql": net/http: TLS handshake timeout',
    // macOS: a read that timed out on the socket.
    'Post "https://api.github.com/graphql": read tcp 10.0.0.2:51234->140.82.121.6:443: read: operation timed out',
    'Post "https://api.github.com/graphql": dial tcp 140.82.121.6:443: connect: network is unreachable',
    'Post "https://api.github.com/graphql": dial tcp 140.82.121.6:443: connect: no route to host',
    'Post "https://api.github.com/graphql": context deadline exceeded (Client.Timeout exceeded while awaiting headers)',
  ])('takes %s as no answer from GitHub', (reason) => {
    expect(isConnectionFailure(reason)).toBe(true)
  })

  it.each([
    'HTTP 401: Bad credentials (https://api.github.com/graphql)',
    'API rate limit exceeded for user ID 1. (HTTP 403)',
    'GitHub rate limit: 10 of 5000 left; the PR inbox waits until 2026-11-19T10:00:00Z',
    'HTTP 500: Internal Server Error (https://api.github.com/graphql)',
    'HTTP 502: Bad Gateway (https://api.github.com/graphql)',
    "HTTP 504: We couldn't respond to your request in time. Sorry about that. This may be the result of a timeout",
    // accountAuth's reason is a refused sign-in, whatever gh said after it.
    "no gh login for dev-me, the Project's GitHub account: error connecting to api.github.com; run `gh auth login` and sign in as dev-me",
    'gh not found (gh)',
    'Command failed: gh pr list (timeout)',
    '',
  ])('does not take %s as one', (reason) => {
    expect(isConnectionFailure(reason)).toBe(false)
  })

  it('takes no reason as none', () => {
    expect(isConnectionFailure(null)).toBe(false)
    expect(isConnectionFailure(undefined)).toBe(false)
  })
})

describe('projectOfFolder', () => {
  const projects = [
    { id: 'ws', name: 'workspace', path: '/work/space' },
    { id: 'api', name: 'api', path: '/work/space/api' },
    { id: 'shop', name: 'shop', path: '/work/shop' },
  ]

  it('is the Project of its root, the deepest one holding a repository folder, and none outside every Project', () => {
    expect(projectOfFolder(projects, '/work/shop')).toEqual({ id: 'shop', name: 'shop' })
    expect(projectOfFolder(projects, '/work/space/web')).toEqual({ id: 'ws', name: 'workspace' })
    expect(projectOfFolder(projects, '/work/space/api')).toEqual({ id: 'api', name: 'api' })
    expect(projectOfFolder(projects, '/work/shopping')).toBeUndefined()
    expect(projectOfFolder(projects, '/elsewhere')).toBeUndefined()
  })
})

describe('githubHealth', () => {
  const TOKEN = `ghp_${'Ab3'.repeat(12)}`

  function setup(report: FirstRunReport | null = null) {
    const calls: unknown[][] = []
    const health = githubHealth({
      feature: 'PR inbox',
      reports: { reportFailure: (...args) => void calls.push(['fail', ...args]), reportOk: (...args) => void calls.push(['ok', ...args]), current: () => report },
      project: (root) => (root.startsWith('/p') ? { id: 'p', name: 'Project' } : undefined),
    })
    return { calls, health }
  }

  it('reports a refused sign-in once per reason, with the feature and the first line, without a token; ok once after it', () => {
    const { calls, health } = setup()
    health.answered('/p')
    health.failed('/p', `gh: Bad credentials (HTTP 401) ${TOKEN}\nmore text`)
    health.failed('/p', `gh: Bad credentials (HTTP 401) ${TOKEN}\nmore text`)
    health.failed('/p', 'error connecting to api.github.com')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.slice(0, 3)).toEqual(['fail', 'github-access', { id: 'p', name: 'Project' }])
    expect(calls[0]?.[3]).toBe('PR inbox: gh: Bad credentials (HTTP 401) [redacted]')
    expect(JSON.stringify(calls)).not.toContain(TOKEN)
    expect(String(calls[0]?.[4])).toContain('Health check')
    health.answered('/p')
    health.answered('/p')
    expect(calls[1]).toEqual(['ok', 'github-access', { id: 'p', name: 'Project' }])
    expect(calls).toHaveLength(2)
    // A new failure after the success is reported again.
    health.failed('/p', 'gh: Bad credentials (HTTP 401)')
    expect(calls).toHaveLength(3)
  })

  it('reports signInFailed whatever its words; a folder of no Project reports nothing', () => {
    const { calls, health } = setup()
    health.signInFailed('/p', "Not sent: the Project's Profile names no GitHub account (github.account)")
    health.failed('/elsewhere', 'gh: Bad credentials (HTTP 401)')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[3]).toContain('names no GitHub account')
  })

  // worfy-polish 490: a Project over several repositories.
  describe('by the folder of the repository', () => {
    const REFUSED = 'gh: Bad credentials (HTTP 401)'

    function several(folders?: () => Promise<readonly string[] | null>) {
      const calls: string[] = []
      const health = githubHealth({
        feature: 'PR badges',
        reports: { reportFailure: (_id, project, reason) => void calls.push(`fail ${project?.id} ${reason}`), reportOk: (_id, project) => void calls.push(`ok ${project?.id}`), current: () => null },
        project: (root) => ({ id: root, name: root }),
        ...(folders === undefined ? {} : { folders }),
      })
      return { calls, health }
    }
    const settled = async (): Promise<void> => {
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
    }

    it('the row is ok only when no repository is refused any more; one reason for two of them is told once', async () => {
      const { calls, health } = several(async () => ['/p/api', '/p/web', '/p/ops'])
      health.failed('/p', REFUSED, '/p/api')
      health.failed('/p', REFUSED, '/p/web')
      health.answered('/p', '/p/ops')
      health.answered('/p', '/p/api')
      await settled()
      expect(calls).toEqual([`fail /p PR badges: ${REFUSED}`])
      // Another Project has its own.
      health.failed('/q', REFUSED, '/q/api')
      health.answered('/q', '/q/api')
      expect(calls.slice(1)).toEqual([`fail /q PR badges: ${REFUSED}`, 'ok /q'])
      health.answered('/p', '/p/web')
      expect(calls.at(-1)).toBe('ok /p')
      expect(calls).toHaveLength(4)
    })

    it('a repository the Project no longer has holds the row no longer', async () => {
      let folders: readonly string[] | null = null
      const { calls, health } = several(async () => folders)
      health.failed('/p', REFUSED, '/p/web')
      // The layout could not be read: nothing is known to be gone.
      health.answered('/p', '/p/api')
      await settled()
      expect(calls).toHaveLength(1)
      folders = ['/p/api', '/p/web']
      health.answered('/p', '/p/api')
      await settled()
      expect(calls).toHaveLength(1)
      folders = ['/p/api']
      health.answered('/p', '/p/api')
      health.answered('/p', '/p/api')
      await settled()
      expect(calls.slice(1)).toEqual(['ok /p'])
      // Added again, it is told again.
      health.failed('/p', REFUSED, '/p/web')
      expect(calls).toHaveLength(3)
    })

    it('a refusal that comes while the folders are read stays, and folders that cannot be read change nothing', async () => {
      let answer: (folders: readonly string[]) => void = () => undefined
      const late = several(() => new Promise((resolve) => (answer = resolve)))
      late.health.failed('/p', REFUSED, '/p/web')
      late.health.answered('/p', '/p/api')
      late.health.failed('/p', 'gh: Bad credentials (HTTP 401) again', '/p/api')
      answer(['/p/api'])
      await settled()
      expect(late.calls.filter((call) => call.startsWith('ok'))).toEqual([])
      const broken = several(() => Promise.reject(new Error('no layout')))
      broken.health.failed('/p', REFUSED, '/p/web')
      broken.health.answered('/p', '/p/api')
      await settled()
      expect(broken.calls).toHaveLength(1)
    })

    it('a refusal dropped with its folder is no news when the same run of gh is shown again; the next run is', async () => {
      const { calls, health } = several(async () => ['/p/api'])
      health.failed('/p', REFUSED, '/p', 1_000)
      health.answered('/p', '/p/api')
      await settled()
      expect(calls).toEqual([`fail /p PR badges: ${REFUSED}`, 'ok /p'])
      health.failed('/p', REFUSED, '/p', 1_000)
      expect(calls).toHaveLength(2)
      // The same time in another folder is another run of gh.
      health.failed('/p', REFUSED, '/p/api', 1_000)
      expect(calls).toHaveLength(3)
      health.answered('/p', '/p/api')
      health.failed('/p', REFUSED, '/p', 61_000)
      expect(calls.slice(3)).toEqual(['ok /p', `fail /p PR badges: ${REFUSED}`])
    })

    it('one run of gh in a repository two Projects share is told to each', () => {
      const { calls, health } = several()
      health.failed('/p', REFUSED, '/shared/api', 1_000)
      health.failed('/q', REFUSED, '/shared/api', 1_000)
      health.failed('/p', REFUSED, '/shared/api', 1_000)
      expect(calls).toEqual([`fail /p PR badges: ${REFUSED}`, `fail /q PR badges: ${REFUSED}`])
    })

    // worfy-polish 498: an account that is not there is refused in every repository, and good again in every one.
    it('a refusal of the account itself is over with the answer of any repository, also when the root is one', async () => {
      const { calls, health } = several(async () => ['/p', '/p/api', '/p/web'])
      health.signInFailed('/p', 'no gh login for dev-me')
      health.answered('/p', '/p/api')
      expect(calls.slice(1)).toEqual(['ok /p'])
      health.failed('/p', REFUSED, '/p/web')
      health.signInFailed('/p', 'no gh login for dev-me')
      health.answered('/p', '/p/api')
      await settled()
      expect(calls.filter((call) => call.startsWith('ok'))).toHaveLength(1)
    })

    it('a folder of the Project named by another path than the refused one is not gone', async () => {
      const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-github-health-')))
      try {
        mkdirSync(join(base, 'web'))
        symlinkSync(base, join(base, 'link'), 'junction')
        const { calls, health } = several(async () => [join(base, 'link', 'web'), join(base, 'api')])
        health.failed('/p', REFUSED, join(base, 'web'))
        health.answered('/p', join(base, 'api'))
        await settled()
        expect(calls).toHaveLength(1)
      } finally {
        removeTestTree(base)
      }
    })

    it('one folder in two spellings is one', () => {
      const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-github-health-')))
      try {
        mkdirSync(join(base, 'web'))
        symlinkSync(base, join(base, 'link'), 'junction')
        const { calls, health } = several()
        health.failed('/p', REFUSED, join(base, 'link', 'web'))
        health.answered('/p', `${join(base, 'web')}${sep}`)
        expect(calls.at(-1)).toBe('ok /p')
      } finally {
        removeTestTree(base)
      }
    })
  })

  // worfy-polish 490: over the real report, whose row "Check again" repairs behind the feature's back.
  describe('a refusal after the row was checked again', () => {
    const REFUSED = 'gh: Bad credentials (HTTP 401)'
    const PROJECT = { id: 'p', name: 'Project' }

    function checked() {
      const reports = new HealthReports(() => 0)
      const reportFailure = vi.spyOn(reports, 'reportFailure')
      const health = githubHealth({ feature: 'PR badges', reports, project: () => PROJECT })
      const check = (status: Check['status']): void => {
        const row: Check = { id: 'github-access', group: 'Projects', title: 'GitHub access', project: PROJECT, status, severity: 'critical', detail: `checked: ${status}`, hint: '', command: null, actions: [], opensFirstRun: false }
        reports.setChecks({ checks: [row], checkedAt: '2026-12-26T08:00:00Z' }, reports.begin())
      }
      return { health, check, told: () => reportFailure.mock.calls.length, status: () => reports.current()?.checks[0]?.status }
    }

    // `warn` is a gh that works without a github.account; `unknown` a check that did not reach GitHub.
    it.each(['ok', 'warn', 'unknown'] as const)('is told again when the check left the row at %s', (status) => {
      const { health, check, told, status: now } = checked()
      check('ok')
      health.failed('/p', REFUSED)
      check(status)
      expect(now()).toBe(status)
      health.failed('/p', REFUSED)
      expect([now(), told()]).toEqual(['fail', 2])
    })

    it('is a repeat while the check says fail too, in its own words', () => {
      const { health, check, told } = checked()
      health.failed('/p', REFUSED)
      check('fail')
      health.failed('/p', REFUSED)
      expect(told()).toBe(1)
    })

    it('is no news when it is the answer of gh told before, shown again', () => {
      const { health, check, told, status } = checked()
      health.failed('/p', REFUSED, '/p', 1_000)
      check('ok')
      health.failed('/p', REFUSED, '/p', 1_000)
      expect([status(), told()]).toEqual(['ok', 1])
      health.failed('/p', REFUSED, '/p', 61_000)
      expect([status(), told()]).toEqual(['fail', 2])
    })

    // Send, Submit review and the row name a missing github.account each in its own words.
    it.each([SEND_NO_ACCOUNT, SUBMIT_NO_ACCOUNT, noAccountReason('Not sent', SEND_NO_ACCOUNT, 'github.account is not a GitHub login: "dev me"')])('leaves a row that says warn for want of an account: %s', (reason) => {
      const { health, check, told, status } = checked()
      check('warn')
      health.signInFailed('/p', reason)
      health.signInFailed('/p', reason)
      expect([status(), told()]).toEqual(['warn', 0])
      // Sent after the account was set: the row is good.
      health.answered('/p')
      expect(status()).toBe('ok')
      health.signInFailed('/p', reason)
      expect([status(), told()]).toEqual(['fail', 1])
    })

    it('turns warn into fail when the Profile could not be read', () => {
      const { health, check, status } = checked()
      check('warn')
      health.signInFailed('/p', noAccountReason('Not sent', SEND_NO_ACCOUNT, 'profile.json is broken'))
      expect(status()).toBe('fail')
    })

    it('what was refused before a good check holds the row no longer', () => {
      const { health, check, status } = checked()
      health.failed('/p', REFUSED, '/p/api')
      health.failed('/p', REFUSED, '/p/web')
      check('ok')
      health.failed('/p', REFUSED, '/p/web')
      health.answered('/p', '/p/web')
      expect(status()).toBe('ok')
    })

    it('a check that did not reach GitHub ends no refusal', () => {
      const { health, check, status } = checked()
      health.failed('/p', REFUSED, '/p/api')
      check('unknown')
      health.failed('/p', REFUSED, '/p/web')
      health.answered('/p', '/p/web')
      expect(status()).toBe('fail')
    })
  })

  it('reason is the detail of the Project\'s GitHub access row while it is not ok', () => {
    const row = (status: 'ok' | 'fail', detail: string) => ({ checkedAt: '2026-11-19T00:00:00Z', checks: [{ id: 'github-access' as const, group: 'Projects' as const, title: 'GitHub access', project: { id: 'p', name: 'Project' }, status, severity: 'critical' as const, detail, hint: '', command: null, actions: [], opensFirstRun: false as const }] })
    expect(setup(row('fail', 'no access to o/r as dev-me')).health.reason('/p')).toBe('no access to o/r as dev-me')
    expect(setup(row('ok', 'dev-me · o/r')).health.reason('/p')).toBeNull()
    expect(setup(null).health.reason('/p')).toBeNull()
    expect(accessDetail(row('fail', 'x'), 'other')).toBeNull()
  })
})
