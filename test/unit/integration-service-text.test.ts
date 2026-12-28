// What a service or the system said of an Integration, fit for a screen (src/main/integrations/auth/tokens.ts;
// worfy-polish ticket 525): no key of the Integration's own address, and a failure to reach it by host and code alone.
import { describe, expect, it, vi } from 'vitest'
import { checkSignIn, couldNotReach, scrubServiceText } from '../../src/main/integrations/auth/tokens'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const ADDRESS = 'https://mcp.example.com/s/mcp?key=query-key-5d1c9e20&mode=readonly'

describe('scrubServiceText with the address', () => {
  it.each([
    ['the whole address', `Failed to parse URL from ${ADDRESS}`, 'Failed to parse URL from mcp.example.com'],
    ['another address of the same host', 'see https://mcp.example.com/login?next=/s/secret-path.', 'see mcp.example.com'],
    ['the path as a page of the service quotes it', 'Cannot POST /s/mcp?key=query-key-5d1c9e20&mode=readonly', 'Cannot POST /s/mcp'],
    ['the key alone', 'the key query-key-5d1c9e20 is over', 'the key [redacted] is over'],
    ['a word of the query', 'the server is readonly', 'the server is readonly'],
    ['an address of another host', 'turn it on at https://admin.example.com/mcp', 'turn it on at https://admin.example.com/mcp'],
  ])('%s', (_name, text, shown) => {
    expect(scrubServiceText(text, [], ADDRESS)).toBe(shown)
  })

  it('hides the password of the address, and a text of 100,000 equal characters takes no time', () => {
    const address = 'https://person:pass-word-5d1c9e20@mcp.example.com/mcp'
    expect(scrubServiceText(`refused ${address}; pass-word-5d1c9e20`, [], address)).toBe('refused mcp.example.com; [redacted]')
    for (const text of ['h', '/', ' '].map((each) => each.repeat(100_000))) expect(scrubServiceText(text, [], address).length).toBeLessThanOrEqual(400)
  })
})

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

  it('the check of a token names no key of the address either', async () => {
    const integration = { id: 'aaaa0001', service: 'custom', label: 'Tracker', transport: { kind: 'http' as const, url: ADDRESS }, auth: 'bearer' as const, headerName: null, signIn: null }
    const refuse = (error: Error) => checkSignIn(integration, { authorization: 'Bearer tok-5d1c9e20' }, { fetch: () => Promise.reject(error) })
    expect((await refuse(new TypeError(`Failed to parse URL from ${ADDRESS}`))).status).toEqual({ state: 'error', message: 'Could not reach mcp.example.com: Failed to parse URL from mcp.example.com' })
    expect((await refuse(new TypeError('fetch failed', { cause }))).status).toEqual({ state: 'error', message: 'Could not reach mcp.example.com: ENOTFOUND' })
  })
})
