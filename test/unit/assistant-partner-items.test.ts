// When what the home of a pair knows of the other Machine's items counts as up to date (src/main/assistant/home/
// partner-items.ts; worfy-assistant-home ticket 02): every read, its answer and the pause after it happen when the test says
// so. What the section, the wakes and the Snoozes make of it is in test/contract/assistant-home-items.test.ts.
import { describe, expect, it } from 'vitest'
import { PartnerItems, type PartnerFile } from '../../src/main/assistant/home/partner-items'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { PartnerItemsAnswer } from '../../src/shared/ipc/assistant-home'
import type { IpcResult } from '../../src/shared/ipc/channels'

const PC = '22222222-2222-4222-8222-222222222222'
const DOCS = 'docs-9a8b7c6d'
const FAR = `${PC}/${DOCS}`
const NOW = Date.parse('2026-11-24T10:00:00Z')

const itemOf = (id: string, over: Partial<AttentionItem> = {}): AttentionItem => ({ id, source: 'session', projectId: DOCS, subject: { kind: 'session', id: 's', label: 's' }, kind: 'question', text: 'Asks', startedAt: NOW, updatedAt: NOW, revision: 'r', state: 'new', duty: null, events: 1, ...over })
const rule = { id: 'land', title: 'After a land', when: { task: 'land' }, quietMinutes: 10 }
const snapshot = (items: AttentionItem[], over: Partial<PartnerItemsAnswer> = {}): PartnerItemsAnswer => ({ readAt: NOW, projects: [{ id: DOCS, name: 'docs' }], items, rules: [], journal: [], ...over })

/** The Mac, home of a pair with the PC, over one connection. Nothing goes on by itself. */
function home() {
  const world = {
    partner: PC as string | null,
    link: { name: 'PC', online: true, refuses: false, epoch: 1 },
    file: null as PartnerFile | null,
    /** The reads that have no answer yet. */
    asked: [] as ((result: IpcResult<unknown>) => void)[],
    /** The pauses between two reads that go on. */
    pauses: [] as { run: () => void }[],
  }
  const items = new PartnerItems({
    partner: () => world.partner,
    link: () => world.link,
    call: () => new Promise((resolve) => world.asked.push(resolve)),
    store: { read: () => world.file, write: (file) => void (world.file = file) },
    later: (run) => {
      const pause = { run }
      world.pauses.push(pause)
      return () => void (world.pauses = world.pauses.filter((each) => each !== pause))
    },
    log: () => undefined,
  })
  /** The oldest read is answered. */
  const answer = async (result: PartnerItemsAnswer | string): Promise<void> => {
    world.asked.shift()!(typeof result === 'string' ? { ok: false, error: result } : { ok: true, value: result })
    for (let turn = 0; turn < 5; turn++) await Promise.resolve()
  }
  return {
    world,
    items,
    answer,
    /** The pause after a read is over. */
    pauseOver: () => world.pauses.shift()?.run(),
    shown: () => items.items(FAR).map((item) => item.id.slice(PC.length + 1)),
    away: () => items.away(FAR),
  }
}
/** Read once, its pause over: what is known is up to date. */
async function read(ids: string[] = ['one']) {
  const mac = home()
  mac.items.look()
  await mac.answer(snapshot(ids.map((id) => itemOf(id))))
  mac.pauseOver()
  expect([mac.shown(), mac.away(), mac.world.asked.length]).toEqual([ids, false, 0])
  return mac
}

it('a worfy there that knows no closed over the link: the reason names the Machine to update, and nothing counts as lost', async () => {
  const mac = await read()
  const closed = mac.items.close(`${PC}/one`, 'new', 'Done')
  await Promise.all([expect(closed).rejects.toThrow(/^Update worfy on PC: /u), mac.answer('assistantHome.mark: invalid input\n✖ Invalid option')])
  expect([mac.shown(), mac.away()]).toEqual([['one'], false])
})

describe('what was read before counts no more', () => {
  it.each([
    ['the Assistant goes to the other Machine and comes back', false],
    ['the pair ends and is made again, and the file is gone already', true],
  ])('%s, over the same connection: read again', async (_what, gone) => {
    const mac = await read()
    mac.world.partner = null
    mac.items.look()
    if (gone) mac.items.look()
    expect([mac.shown(), mac.world.file]).toEqual([[], null])
    mac.world.partner = PC
    expect(mac.away()).toBe(true)
    mac.items.look()
    expect(mac.world.asked).toHaveLength(1)
    await mac.answer(snapshot([itemOf('one'), itemOf('two')]))
    expect([mac.shown(), mac.away()]).toEqual([['one', 'two'], false])
  })

  it('a read asked before the Assistant left and answered after it came back', async () => {
    const mac = await read()
    mac.items.changedThere(PC)
    mac.world.partner = null
    mac.items.look()
    // What changes there now is not told here.
    mac.world.partner = PC
    mac.items.look()
    await mac.answer(snapshot([itemOf('one')]))
    expect([mac.shown(), mac.away()]).toEqual([[], true])
    mac.pauseOver()
    await mac.answer(snapshot([itemOf('two')]))
    expect([mac.shown(), mac.away()]).toEqual([['two'], false])
  })

  it('the first read of all, asked before the pair ended and answered once it was made again', async () => {
    const mac = home()
    mac.items.look()
    for (const partner of [null, PC]) {
      mac.world.partner = partner
      mac.items.look()
    }
    await mac.answer(snapshot([itemOf('one')]))
    expect([mac.shown(), mac.away()]).toEqual([[], true])
  })

  it('an answer that comes after the end of the pair is not kept', async () => {
    const mac = home()
    mac.items.look()
    mac.world.partner = null
    await mac.answer(snapshot([itemOf('one')]))
    expect(mac.world.file).toBeNull()
    mac.world.partner = PC
    expect([mac.shown(), mac.away()]).toEqual([[], true])
  })

  it('a read that failed, though the connection is there: the last items stay and may be old, until the next one', async () => {
    const mac = await read()
    mac.items.changedThere(PC)
    await mac.answer('assistantHome.items failed: worfy is still starting there')
    expect([mac.shown(), mac.away()]).toEqual([['one'], true])
    mac.pauseOver()
    mac.items.look()
    await mac.answer(snapshot([itemOf('two')]))
    expect([mac.shown(), mac.away()]).toEqual([['two'], false])
  })

  it('a change told right before the Machine went away, and not read: also when it is back over the same epoch', async () => {
    const mac = home()
    mac.items.look()
    await mac.answer(snapshot([itemOf('one')]))
    // Inside the pause after the read.
    mac.items.changedThere(PC)
    mac.world.link.online = false
    mac.pauseOver()
    expect(mac.world.asked).toHaveLength(0)
    mac.world.link.online = true
    expect(mac.away()).toBe(true)
    mac.items.look()
    await mac.answer(snapshot([itemOf('two')]))
    expect([mac.shown(), mac.away()]).toEqual([['two'], false])
  })

  it('an answer over a connection that is gone by then: the news of the new one was not asked for with it', async () => {
    const mac = home()
    mac.items.look()
    mac.world.link.epoch = 2
    mac.items.look()
    await mac.answer(snapshot([itemOf('one')]))
    expect([mac.shown(), mac.away()]).toEqual([['one'], true])
    mac.pauseOver()
    await mac.answer(snapshot([itemOf('one')]))
    expect(mac.away()).toBe(false)
  })
})

describe('the reads', () => {
  it('one at a time, however long it takes: what came meanwhile is read once after it', async () => {
    const mac = home()
    mac.items.look()
    mac.pauseOver()
    for (let n = 0; n < 3; n++) mac.items.changedThere(PC)
    expect(mac.world.asked).toHaveLength(1)
    await mac.answer(snapshot([itemOf('one')]))
    expect(mac.world.asked).toHaveLength(1)
    await mac.answer(snapshot([itemOf('two')]))
    mac.pauseOver()
    expect([mac.shown(), mac.world.asked.length]).toEqual([['two'], 0])
  })

  it('stopped, nothing is read and no pause goes on', async () => {
    const mac = home()
    mac.items.look()
    await mac.answer(snapshot([itemOf('one')]))
    mac.items.changedThere(PC)
    const [pause] = mac.world.pauses
    mac.items.stop()
    expect(mac.world.pauses).toEqual([])
    // Cancelled too late: it runs all the same.
    pause!.run()
    expect(mac.world.asked).toEqual([])
  })

  it('the rules of a Project that went go with it; those of one whose settings could not be read stay', async () => {
    const mac = home()
    mac.items.look()
    await mac.answer(snapshot([], { projects: [{ id: DOCS, name: 'docs' }, { id: 'old', name: 'old' }], rules: [{ projectId: DOCS, rules: [rule] }, { projectId: 'old', rules: [rule] }] }))
    mac.pauseOver()
    mac.items.changedThere(PC)
    await mac.answer(snapshot([]))
    expect([mac.items.rules(FAR), mac.items.rules(`${PC}/old`)]).toEqual([[rule], []])
    expect(mac.world.file?.snapshot.rules.map((each) => each.projectId)).toEqual([DOCS])
  })

  it('a Project whose items could not be read there keeps those known; one that went takes them with it; each look reads again until it could', async () => {
    const mac = await read(['one'])
    mac.items.changedThere(PC)
    await mac.answer(snapshot([], { notRead: [DOCS] }))
    mac.pauseOver()
    expect([mac.shown(), mac.away(), mac.items.notRead(), mac.items.away(`${PC}/one`), mac.world.asked.length]).toEqual([['one'], true, [FAR], true, 0])
    mac.items.look()
    expect(mac.world.asked).toHaveLength(1)
    await mac.answer(snapshot([itemOf('two')]))
    mac.pauseOver()
    expect([mac.shown(), mac.away(), mac.items.notRead()]).toEqual([['two'], false, []])
    mac.items.look()
    expect(mac.world.asked).toHaveLength(0)
    mac.items.changedThere(PC)
    await mac.answer(snapshot([], { projects: [{ id: 'new', name: 'new' }], notRead: ['new'] }))
    expect([mac.shown(), mac.world.file?.snapshot.items]).toEqual([[], []])
  })

  it('a line escalated of a Project that could not be read there waits until its item is known here; one of a known item does not', async () => {
    const line = (item: string, at = NOW): PartnerItemsAnswer['journal'][number] => ({ at, action: 'wake-orchestrator', by: 'main', item, duty: null, projectId: DOCS, itemKind: null, itemText: null, mode: null, sessionId: null, outcome: 'escalated' })
    const mac = await read(['one'])
    const woke: string[] = []
    const look = (): string[] => {
      mac.items.escalations((id) => void woke.push(id.slice(PC.length + 1)))
      return woke.splice(0)
    }
    expect(look()).toEqual([])
    mac.items.changedThere(PC)
    await mac.answer(snapshot([], { notRead: [DOCS], journal: [line('one'), line('two')] }))
    mac.pauseOver()
    expect([look(), look()]).toEqual([['one'], []])
    mac.items.look()
    await mac.answer(snapshot([itemOf('one'), itemOf('two')], { journal: [line('one'), line('two')] }))
    expect([look(), look()]).toEqual([['two'], []])
  })

  it.each([
    ['startedAt', snapshot([itemOf('one', { startedAt: 9e15 })])],
    ['lastAt', snapshot([itemOf('one', { lastAt: 9e15 })])],
    ['updatedAt', snapshot([itemOf('one', { updatedAt: -9e15 })])],
    ['readAt', snapshot([], { readAt: 9e15 })],
    ['at of a line of the journal', snapshot([], { journal: [{ at: 9e15, action: 'a', by: 'main', item: 'i', duty: null, projectId: DOCS, itemKind: null, itemText: null, mode: null, sessionId: null, outcome: 'done' }] })],
  ])('a time no Date can hold (%s) voids the answer: writing it for the model would stop a wake', async (_field, wrong) => {
    const mac = await read()
    mac.items.changedThere(PC)
    await mac.answer(wrong)
    expect([mac.shown(), mac.away()]).toEqual([['one'], true])
  })

  it('a wrong year before 1970, as a source may name it, costs nothing: the answer is taken', async () => {
    const mac = await read()
    mac.items.changedThere(PC)
    await mac.answer(snapshot([itemOf('one', { startedAt: Date.UTC(1926, 10, 25), lastAt: Date.UTC(1926, 10, 25) }), itemOf('two')]))
    expect([mac.shown(), mac.away()]).toEqual([['one', 'two'], false])
  })
})
