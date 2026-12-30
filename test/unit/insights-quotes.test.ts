import { describe, expect, it } from 'vitest'
import { quotesStand } from '../../src/shared/insights/quotes'

const FILE = 'src/main/autopilot/cycle.ts'
const SOURCE = ['export class Cycle {', '  stop(left: number): void {', '    this.timer = setTimeout(', '      () => this.end(),', '      left,', '    )', '', '    // seven', '    // eight', '  }', '}'].join('\n')
const LOG = ['[autopilot] stopped after 12 s', '[autopilot] the timer   was late']
const given = { files: new Map([[FILE, SOURCE]]), log: LOG }

const TIMER = { file: FILE, line: 3, quote: 'this.timer = setTimeout(' }
const stands = (source: Partial<typeof TIMER>, log: string[] = []): boolean => quotesStand({ source: [{ ...TIMER, ...source }], log }, given)

describe('the quotes of a cause', () => {
  it.each([
    ['the named line', {}],
    ['three lines above it', { line: 6 }],
    ['three lines below it', { line: 1, quote: '() => this.end()' }],
    ['other spaces', { quote: '  this.timer  =\tsetTimeout(  ' }],
    ['more lines than one, broken in another way', { quote: 'setTimeout( () => this.end(),\n\n left, )' }],
    ['the last line of the file', { line: 10, quote: '// eight\n}\n}' }],
  ])('stand at %s', (_, source) => {
    expect(stands(source)).toBe(true)
  })

  it.each([
    ['a file that was not sent', { file: 'src/main/autopilot/other.ts' }],
    ['four lines above the named one', { line: 7 }],
    ['four lines below it', { line: 1, quote: 'left,' }],
    ['a line that is not there', { quote: 'this.timer = setInterval(' }],
    ['a line far behind the file', { line: 4_000_000 }],
    ['nothing', { quote: ' ' }],
    ['a bracket, which stands everywhere', { line: 6, quote: ')' }],
  ])('do not stand at %s', (_, source) => {
    expect(stands(source)).toBe(false)
  })

  it('of the log are part of one line of it', () => {
    expect(stands({}, ['stopped after 12 s', 'the timer was  late'])).toBe(true)
    expect(stands({}, ['[autopilot] stopped after 13 s'])).toBe(false)
    expect(stands({}, ['stopped after 12 s [autopilot] the timer'])).toBe(false)
    expect(stands({}, [''])).toBe(false)
  })

  it('stand all or none does, and one of the source is needed', () => {
    expect(quotesStand({ source: [TIMER, { ...TIMER, quote: 'invented' }], log: [] }, given)).toBe(false)
    expect(quotesStand({ source: [TIMER], log: [LOG[0]!, 'invented'] }, given)).toBe(false)
    expect(quotesStand({ source: [], log: LOG }, given)).toBe(false)
  })
})
