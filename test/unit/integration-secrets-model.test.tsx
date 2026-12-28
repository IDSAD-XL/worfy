// The secrets typed on the Integrations screens as they are kept (src/renderer/integrations/model.ts, secretsOf;
// worfy-polish ticket 525): without the spaces around them, for every way to sign in with one.
import { describe, expect, it } from 'vitest'
import { secretFields, secretsOf } from '../../src/renderer/integrations/model'
import type { Integration } from '../../src/shared/integrations/types'

const integration = (extra: Partial<Integration>): Integration => ({
  id: 'aaaa0001',
  service: 'custom',
  label: 'Tracker',
  transport: { kind: 'http', url: 'https://example.com/mcp' },
  auth: 'bearer',
  headerName: null,
  signIn: null,
  ...extra,
})

describe('a pasted secret', () => {
  it.each([
    { way: 'basic', each: integration({ auth: 'basic' }), part: 'access', kept: 'a@example.com:tok-1234' },
    { way: 'bearer', each: integration({}), part: 'access', kept: 'tok-1234' },
    { way: 'header', each: integration({ auth: 'header', headerName: 'X-Key' }), part: 'access', kept: 'tok-1234' },
    { way: 'variable', each: integration({ auth: 'none', transport: { kind: 'stdio', command: 'npx', args: [], env: {}, secretEnv: ['KEY'] } }), part: 'env:KEY', kept: 'tok-1234' },
  ])('$way: is kept without the spaces around it, and spaces alone are no secret', ({ each, part, kept }) => {
    const fields = secretFields(each)
    expect(secretsOf(fields, { email: ' a@example.com ', [part]: ' tok-1234\n' })).toEqual({ secrets: [{ part, value: kept }] })
    expect(secretsOf(fields, { email: 'a@example.com', [part]: '  ' })).toHaveProperty('problem')
  })
})
