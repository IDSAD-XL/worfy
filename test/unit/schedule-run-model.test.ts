// The model of a scheduled run, checked with the Vendor before the run (worfy-polish 218, point 1; the spec of
// worfy-schedules: the model the Vendor does not offer → «Skipped: model not available»):
// - the Session registry answers the models a live Session of a Vendor lists (SessionRegistry.modelsOf): the driver's
//   capabilities of its running process, as the pickers of the composer get them; none while no such Session runs;
// - a Codex Schedule whose exact id the list does not name gets null — the run's «model not available»; one the list
//   names, or any while no Codex Session lists models, keeps its exact id;
// - a Claude Code Schedule keeps its exact id: supportedModels() lists aliases (opus, sonnet), not every id Claude Code runs.
// No process and no network: the Vendor's session part and its capabilities are stand-ins.
import { describe, expect, it } from 'vitest'
import { SessionRegistry } from '../../src/main/agent/session/registry'
import type { SessionVendorParts } from '../../src/main/agent/session'
import { vendorModel } from '../../src/main/schedules/run'
import type { SessionHandle, SessionPart } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { Schedule } from '../../src/shared/schedules/schedule'
import { CLAUDE_CAPABILITIES } from '../../src/shared/vendors/capabilities'
import type { VendorId } from '../../src/shared/vendors/vendor'

/** A Vendor's session part whose process runs and says nothing. */
function quietPart(): SessionPart {
  const handle: SessionHandle = {
    send: () => Promise.resolve(),
    interrupt: () => Promise.resolve(),
    close: () => undefined,
    setModel: () => Promise.resolve(),
    setEffort: () => Promise.resolve(),
    setPermissionPreset: () => Promise.resolve(),
    models: () => Promise.resolve([]),
    commands: () => Promise.resolve([]),
    events: { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<AgentEvent>>(() => undefined) }) },
  }
  return { start: () => Promise.resolve(handle), resume: () => Promise.resolve(handle) }
}

/** A driver's capabilities: `ids` for a running process, none without one — as both drivers have it. */
const partsListing = (ids: readonly string[]): SessionVendorParts => ({
  capabilities: (handle) => Promise.resolve(handle === undefined ? CLAUDE_CAPABILITIES : { ...CLAUDE_CAPABILITIES, models: ids.map((id) => ({ id, label: id, effortLevels: [] })) }),
  commands: { list: () => Promise.resolve([]) },
})

const LISTED: Record<VendorId, readonly string[]> = { claude: ['default', 'opus', 'sonnet'], codex: ['gpt-5.5-codex', 'gpt-5.4'] }

const flush = async (): Promise<void> => {
  for (let n = 0; n < 5; n++) await Promise.resolve()
}

describe('SessionRegistry.modelsOf: the models a live Session of the Vendor lists', () => {
  it('none without a Session of that Vendor; the list of its running process once one runs', async () => {
    const registry = new SessionRegistry({ sessionsOf: () => quietPart(), partsOf: (vendor) => partsListing(LISTED[vendor]) })
    expect(await registry.modelsOf('codex')).toEqual([])
    registry.start('/projects/shop', undefined, () => undefined)
    await flush()
    expect(await registry.modelsOf('claude')).toEqual(['default', 'opus', 'sonnet'])
    // A Claude Code Session lists nothing of Codex.
    expect(await registry.modelsOf('codex')).toEqual([])
    registry.start('/projects/shop', undefined, () => undefined, undefined, undefined, undefined, 'codex')
    await flush()
    expect(await registry.modelsOf('codex')).toEqual(['gpt-5.5-codex', 'gpt-5.4'])
    registry.closeAll()
  })

  it('a Session whose capabilities fail lists nothing, and the next one of the Vendor is asked', async () => {
    let calls = 0
    const failingFirst: SessionVendorParts = {
      ...partsListing(LISTED.codex),
      capabilities: (handle) => (++calls === 1 ? Promise.reject(new Error('model/list failed')) : partsListing(LISTED.codex).capabilities(handle)),
    }
    const registry = new SessionRegistry({ sessionsOf: () => quietPart(), partsOf: () => failingFirst })
    registry.start('/projects/shop', undefined, () => undefined, undefined, undefined, undefined, 'codex')
    registry.start('/projects/docs', undefined, () => undefined, undefined, undefined, undefined, 'codex')
    await flush()
    expect(await registry.modelsOf('codex')).toEqual(['gpt-5.5-codex', 'gpt-5.4'])
    registry.closeAll()
  })
})

const schedule = (vendor: VendorId, model: string): Schedule => ({ vendor, model, modelAlias: null }) as Schedule

describe('vendorModel: the exact id a run gets, or null for «model not available»', () => {
  const asked: VendorId[] = []
  const model = vendorModel((vendor) => {
    asked.push(vendor)
    return Promise.resolve(LISTED[vendor])
  })

  it('Codex: the id its live Session lists is kept; one it does not list is not available', async () => {
    expect(await model(schedule('codex', 'gpt-5.4'))).toBe('gpt-5.4')
    expect(await model(schedule('codex', 'gpt-4-retired'))).toBeNull()
  })

  it('Codex without a live Session that lists models: the exact id as recorded', async () => {
    const none = vendorModel(() => Promise.resolve([]))
    expect(await none(schedule('codex', 'gpt-4-retired'))).toBe('gpt-4-retired')
  })

  it('Claude Code: the exact id as recorded, the list of aliases not asked', async () => {
    asked.length = 0
    expect(await model(schedule('claude', 'claude-opus-5-5'))).toBe('claude-opus-5-5')
    expect(asked).toEqual([])
  })
})
