// The notation of a live block, `worfy-ui` (worfy-live-blocks ticket 08): src/shared/live-blocks/parse.ts. What is not
// read whole is broken whole, and no text throws or runs away with the work.
import { describe, expect, it } from 'vitest'
import { BLOCK_TASKS_MAX, LIVE_BLOCK_MAX, liveBlocksIn, parseLiveBlock, TASKS_MAX } from '../../src/shared/live-blocks/parse'

const GOOD = 'root = Blocks([tasks])\ntasks = Tasks(["item-0001", "item-0002"])'
const tasks = (...lists: string[][]) => ({ kind: 'blocks', blocks: lists.map((ids) => ({ kind: 'tasks', ids })) })
const broken = (reason: RegExp) => ({ kind: 'broken', reason: expect.stringMatching(reason) as unknown })

describe('a block that reads', () => {
  it.each([
    ['as the instruction writes it', GOOD],
    ['the names in the other order', 'tasks = Tasks(["item-0001", "item-0002"])\nroot = Blocks([tasks])'],
    ['blank lines, spaces and a comma at the end of a list', '\n\nroot  =  Blocks( [ tasks, ] )\r\n\r\n  tasks = Tasks([\n  "item-0001",\n  "item-0002",\n])\n\n'],
    ['without names of its own', 'root = Blocks([Tasks(["item-0001", "item-0002"])])'],
    ['the ids by names', 'root = Blocks([t])\nt = Tasks(ids)\nids = [one, two]\none = "item-0001"\ntwo = "item-0002"'],
    ['an id written twice counts once', 'root = Blocks([Tasks(["item-0001", "item-0002", "item-0001"])])'],
  ])('%s', (_name, source) => {
    expect(parseLiveBlock(source)).toEqual(tasks(['item-0001', 'item-0002']))
  })

  it('two lists of tasks, in the order of Blocks', () => {
    expect(parseLiveBlock('root = Blocks([b, a])\na = Tasks(["1"])\nb = Tasks(["2"])')).toEqual(tasks(['2'], ['1']))
  })

  it('strings as JSON writes them: quotes, a line break, a sign by its number, Cyrillic', () => {
    const id = 'a "quoted" \\ line\nnext \u0434\u0435\u043b\u043e \u{1F600}'
    expect(parseLiveBlock(`root = Blocks([Tasks([${JSON.stringify(id)}, "\\u0434"])])`)).toEqual(tasks([id, '\u0434']))
  })

  it(`${TASKS_MAX} tasks, no more`, () => {
    const ids = Array.from({ length: TASKS_MAX }, (_, at) => `item-${at}`)
    expect(parseLiveBlock(`root = Blocks([Tasks(${JSON.stringify(ids)})])`)).toEqual(tasks(ids))
    expect(parseLiveBlock(`root = Blocks([Tasks(${JSON.stringify([...ids, 'one-more'])})])`)).toEqual(broken(/more than 20/))
  })
})

describe('a block that is broken', () => {
  it.each([
    ['nothing', '', /root is not written/],
    ['no root', 'tasks = Tasks(["1"])', /root is not written/],
    ['a name that is not written', 'root = Blocks([tasks, more])\ntasks = Tasks(["1"])', /more is not written/],
    ['a name that holds itself', 'root = Blocks([a])\na = b\nb = [a]', /holds itself/],
    ['the root in itself', 'root = Blocks([root])', /root holds itself/],
    ['a name nobody uses: what it holds would go unseen', `${GOOD}\nmore = Tasks(["item-0003"])`, /never used: more/],
    ['a name written twice', `${GOOD}\ntasks = Tasks(["item-0003"])`, /written twice/],
    ['an unknown component', 'root = Blocks([Stats(["1"])])', /unknown component Stats/],
    ['a name every object has', 'root = constructor(["1"])', /unknown component constructor/],
    ['the prototype by its name', 'root = Blocks([__proto__])', /__proto__ is not written/],
    ['a known component with more in it: the title is worfy\'s to tell', 'root = Blocks([Tasks(["1"], "Pay the invoice")])', /Tasks takes one list/],
    ['a task with more than its id', 'root = Blocks([Tasks([["1", "done"]])])', /is a string/],
    ['a number for an id', 'root = Blocks([Tasks([1.5e3])])', /is a string/],
    ['true, false and null for ids', 'root = Blocks([Tasks([true, false, null])])', /is a string/],
    ['a list with nothing in it', 'root = Blocks([Tasks([])])', /not empty/],
    ['the root is no Blocks', 'root = Tasks(["1"])', /Blocks expected/],
    ['Blocks in Blocks', 'root = Blocks([Blocks([Tasks(["1"])])])', /Tasks expected/],
    ['a constant as a name', 'true = Tasks(["1"])', /a name expected/],
    ['a line break in a string', 'root = Blocks([Tasks(["1\n2"])])', /unexpected text/],
    ['an escape JSON does not have', 'root = Blocks([Tasks(["\\x41"])])', /as in JSON/],
    ['a number JSON does not have', 'root = Blocks([Tasks([007])])', /"\]" expected/],
    ['a string in single quotes', "root = Blocks([Tasks(['1'])])", /unexpected text/],
    ['a word after the end', `${GOOD}\nand that is all`, /"=" expected/],
    ['JSON', '{"tasks":["1"]}', /unexpected text/],
  ])('%s', (_name, source, reason) => {
    expect(parseLiveBlock(source)).toEqual(broken(reason))
  })

  it('more tasks in all its lists than a block may hold, one list written once and named many times too', () => {
    const list = (from: number) => `Tasks([${Array.from({ length: TASKS_MAX }, (_, at) => `"${from + at}"`).join()}])`
    const lists = Array.from({ length: BLOCK_TASKS_MAX / TASKS_MAX }, (_, at) => list(at * TASKS_MAX))
    const whole = parseLiveBlock(`root = Blocks([${lists.join()}])`)
    expect(whole.kind === 'blocks' && whole.blocks.flatMap(({ ids }) => ids)).toHaveLength(BLOCK_TASKS_MAX)
    expect(parseLiveBlock(`root = Blocks([${lists.join()}, Tasks(["more"])])`)).toEqual(broken(/more than 100 tasks/))
    expect(parseLiveBlock(`root = Blocks([${Array(3200).fill('t').join()}])\nt = ${list(0)}`)).toEqual(broken(/more than 100 tasks/))
  })

  it('longer than the limit, though it reads', () => {
    const long = GOOD + '\n'.repeat(LIVE_BLOCK_MAX - GOOD.length)
    expect(parseLiveBlock(long)).toEqual(tasks(['item-0001', 'item-0002']))
    expect(parseLiveBlock(`${long}\n`)).toEqual(broken(/too long/))
  })

  it('cut off at each character it never throws, and what still reads holds ids of the whole one', () => {
    const whole = 'root = Blocks([tasks])\n\ntasks = Tasks(["item-\\u0434\\"\\n", "\u0434\u0435\u043b\u043e", true, null, -1.5e3])\n'
    for (const source of [whole, GOOD]) {
      for (let at = 0; at <= source.length; at += 1) {
        const read = parseLiveBlock(source.slice(0, at))
        if (read.kind === 'blocks') expect(read).toEqual(tasks(['item-0001', 'item-0002']))
      }
    }
  })

  it('names that stand for ten times more at each step, and lists a thousand deep, end at once', () => {
    const growing = Array.from({ length: 12 }, (_, at) => `n${at} = [${Array(10).fill(`n${at + 1}`).join()}]`).join('\n')
    expect(parseLiveBlock(`root = Blocks([n0])\n${growing}\nn12 = Tasks(["1"])`)).toEqual(broken(/Tasks expected/))
    const deep = 20_000
    expect(parseLiveBlock(`root = ${'['.repeat(deep)}${']'.repeat(deep)}`)).toEqual(broken(/too deep/))
    const chain = Array.from({ length: 2_000 }, (_, at) => `n${at} = n${at + 1}`).join('\n')
    expect(parseLiveBlock(`root = n0\n${chain}\nn2000 = "1"`)).toEqual(broken(/too deep/))
  })
})

describe('a task named in two lists of a block', () => {
  it('stands in the first one alone, and a list left empty is none', () => {
    expect(parseLiveBlock('root = Blocks([Tasks(["1", "2"]), Tasks(["2", "1"]), Tasks(["2", "3"])])')).toEqual({ kind: 'blocks', blocks: [{ kind: 'tasks', ids: ['1', '2'] }, { kind: 'tasks', ids: ['3'] }] })
  })
})

describe('the blocks of a message', () => {
  const fence = (source: string, mark = '```', info = 'worfy-ui') => `${mark}${info}\n${source}\n${mark}`

  it('those at its top level, a fence of tildes and one the text ends in too', () => {
    expect(liveBlocksIn(`Here:\n\n${fence('a')}\n\nand\n\n${fence('b', '~~~~')}\n\n\`\`\`worfy-ui\nc`)).toEqual(['a', 'b', 'c'])
  })

  it.each([
    ['in a quote', `> \`\`\`worfy-ui\n> a\n> \`\`\``],
    ['in a list', `- \`\`\`worfy-ui\n  a\n  \`\`\``],
    ['inside another block', fence(fence('a'), '````', 'text')],
    ['as code by its indent', '    ```worfy-ui\n    a\n    ```'],
    ['of another language', fence('a', '```', 'worfy-ui-old')],
    ['in a line of text', 'Write ```worfy-ui a``` so.'],
  ])('not one %s', (_name, text) => {
    expect(liveBlocksIn(text)).toEqual([])
  })
})
