// Why a service of an Integration gave no answer, fit for a screen (couldNotReach, src/main/integrations/auth/tokens.ts;
// worfy-polish ticket 525): the host and the system's code alone, never a key of the address.
import { describe, expect, it, vi } from 'vitest'
import { checkSignIn, couldNotReach } from '../../src/main/integrations/auth/tokens'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const ADDRESS = 'https://person:pass-word-5d1c9e20@mcp.example.com/s/mcp?key=query-key-5d1c9e20&mode=readonly'

describe('couldNotReach', () => {
  const cause = Object.assign(new Error('getaddrinfo ENOTFOUND mcp.example.com'), { code: 'ENOTFOUND' })
  it.each([
    ['the code of the cause', new TypeError('fetch failed', { cause }), 'Could not reach mcp.example.com: ENOTFOUND'],
    ['the code of the error itself', cause, 'Could not reach mcp.example.com: ENOTFOUND'],
    ['a time limit', Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), 'Could not reach mcp.example.com: no answer in time'],
    ['no code at all', new TypeError('fetch failed'), 'Could not reach mcp.example.com: no connection'],
    ['an answer of the service', new Error('Error POSTing to endpoint: no'), null],
    ['no error', 'fetch failed', null],
  ])('%s', (_name, error, said) => {
    expect(couldNotReach(ADDRESS, error)).toBe(said)
  })

  it('a request that went out may have reached the service: that is said otherwise', () => {
    expect(couldNotReach(ADDRESS, new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }), true)).toBe('No answer from mcp.example.com: ECONNRESET')
  })

  it('the check of a token names no key of the address either', async () => {
    const integration = { id: 'aaaa0001', service: 'custom', label: 'Tracker', transport: { kind: 'http' as const, url: ADDRESS }, auth: 'bearer' as const, headerName: null, signIn: null }
    const refuse = async (error: Error) => JSON.stringify((await checkSignIn(integration, { authorization: 'Bearer tok-5d1c9e20' }, { fetch: () => Promise.reject(error) })).status)
    expect(await refuse(new TypeError('fetch failed', { cause }))).toBe('{"state":"error","message":"Could not reach mcp.example.com: ENOTFOUND"}')
    const unknown = await refuse(new TypeError(`Failed to parse URL from ${ADDRESS}`))
    expect(unknown).toContain('Could not reach mcp.example.com: Failed to parse URL')
    expect(unknown).not.toContain('5d1c9e20')
  })
})
