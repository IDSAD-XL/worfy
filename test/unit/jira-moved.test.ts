// Which keys changed since an epic was read, and where they stand (worfy-jira ticket 20; src/main/jira/moved.ts). What becomes of
// the files is in test/contract/jira-decisions.test.ts.
import { describe, expect, it } from 'vitest'
import { movedKeys, withKeys } from '../../src/main/jira/moved'
import type { JiraSnapshot } from '../../src/main/jira/snapshot'

const read = (...keys: string[]): JiraSnapshot => {
  const [epic, ...stories] = keys.map((key, at) => ({ id: String(at + 1), key }))
  return { epic, stories } as unknown as JiraSnapshot
}

describe('the keys that changed', () => {
  it('are told by the ids; an issue that left keeps its key', () => {
    expect(movedKeys([read('ST-1', 'ST-2', 'ST-3', 'ST-4')], read('OPS-1', 'ST-2', 'OPS-3'))).toEqual(new Map([['ST-1', 'OPS-1'], ['ST-3', 'OPS-3']]))
    expect(movedKeys([undefined], read('ST-1'))).toEqual(new Map())
  })

  it('that changed twice both lead to the one of now', () => {
    expect(movedKeys([read('ST-1'), read('OPS-1')], read('PAY-1'))).toEqual(new Map([['ST-1', 'PAY-1'], ['OPS-1', 'PAY-1']]))
  })

  it('of which another issue has one since are of that issue: the later reading says so', () => {
    expect(movedKeys([read('ST-1', 'ST-2', 'ST-3'), read('ST-1', 'OPS-2', 'ST-2')], read('ST-1', 'OPS-2', 'ST-2'))).toEqual(new Map([['ST-3', 'ST-2']]))
  })
})

it('a key is turned where a key stands, and not in the words of a model or of the person', () => {
  const moved = new Map([['ST-2', 'OPS-2']])
  const kept = { out: ['ST-2', 'new q1 0 ST-2'], answers: [{ about: ['ST-2', 'ST-3'], options: ['ST-2'], answer: { kind: 'option', text: 'ST-2' } }], stories: [{ key: 'ST-2', title: 'ST-2', after: ['ST-2'] }], facts: [{ story: null, on: 'ST-2' }], tests: null }
  expect(withKeys(kept, moved)).toEqual({ out: ['OPS-2', 'new q1 0 ST-2'], answers: [{ about: ['OPS-2', 'ST-3'], options: ['ST-2'], answer: { kind: 'option', text: 'ST-2' } }], stories: [{ key: 'OPS-2', title: 'ST-2', after: ['OPS-2'] }], facts: [{ story: null, on: 'OPS-2' }], tests: null })
})
