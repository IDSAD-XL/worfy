// The side question typed in a chat (worfy-polish ticket 181): which text is one.
import { describe, expect, it } from 'vitest'
import { sideQuestionIn } from '../../src/shared/agent/side-question'

describe('sideQuestionIn', () => {
  it.each([
    ['/btw what is left?', 'what is left?'],
    ['  /btw   what is left?  ', 'what is left?'],
    ['/btw\nfirst line\nsecond line', 'first line\nsecond line'],
    ['/btw', ''],
    ['/btw   ', ''],
  ])('%j is the side question %j', (text, question) => {
    expect(sideQuestionIn(text)).toBe(question)
  })

  it.each(['', 'btw what', '/btwhat', '/btw-notes x', 'see /btw', '/BTW x', '/worfy:epic-wave demo', '//btw x'])('%j is a message', (text) => {
    expect(sideQuestionIn(text)).toBeNull()
  })
})
