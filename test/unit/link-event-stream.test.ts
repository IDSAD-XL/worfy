// Which events a stream of a Linked machine still has after a drop (worfy-polish ticket 190, src/main/link/event-stream.ts).
import { describe, expect, it } from 'vitest'
import type { EventMark, LinkConnection } from '../../src/main/link/connection'
import { EventStream, KEPT_EVENTS_BYTES } from '../../src/main/link/event-stream'

/** A connection as far as a stream uses it: each event is as large as its payload says. */
function connection() {
  const sent: string[] = []
  const fake = {
    sent,
    event: (_channel: string, bytes: unknown, mark?: EventMark) => {
      mark?.keep(`${mark.s} ${mark.n}`, bytes as number)
    },
    sendText: (text: string) => void sent.push(text),
  }
  return fake as typeof fake & LinkConnection
}

function streamOf(...sizes: number[]): EventStream {
  const stream = new EventStream(connection())
  for (const bytes of sizes) stream.event('e', bytes)
  return stream
}

/** The numbers a stream sends on the next connection after `received`. */
function rest(stream: EventStream, received: number): number[] {
  const next = connection()
  stream.moveTo(next, received)
  return next.sent.map((text) => Number(text.split(' ')[1]))
}

const answers = (stream: EventStream, upTo: number): boolean[] => Array.from({ length: upTo + 1 }, (_, received) => stream.canContinue(received))

describe('EventStream', () => {
  it('with nothing sent goes on after nothing only', () => {
    expect(answers(streamOf(), 1)).toEqual([true, false])
  })

  it('goes on after any event while all are kept, and never after one it has not sent', () => {
    const stream = streamOf(10, 10, 10)
    expect(answers(stream, 4)).toEqual([true, true, true, true, false])
    expect(rest(stream, 1)).toEqual([2, 3])
  })

  it('one event evicted: not from the start any more, and from the first one on', () => {
    const stream = streamOf(KEPT_EVENTS_BYTES / 2, KEPT_EVENTS_BYTES / 2, 1)
    expect(answers(stream, 4)).toEqual([false, true, true, true, false])
    expect(rest(stream, 1)).toEqual([2, 3])
  })

  it('exactly the limit is kept', () => {
    expect(answers(streamOf(KEPT_EVENTS_BYTES - 1, 1), 2)).toEqual([true, true, true])
  })

  it('an event over the limit leaves nothing kept: only a side that has it goes on', () => {
    const stream = streamOf(1, KEPT_EVENTS_BYTES + 1)
    expect(answers(stream, 3)).toEqual([false, false, true, false])
    expect(rest(stream, 2)).toEqual([])
    stream.event('e', 1)
    expect(answers(stream, 4)).toEqual([false, false, true, true, false])
  })

  it('after a restart has another name and nothing kept, and the numbers go on', () => {
    const stream = streamOf(1, 1)
    const before = stream.id
    stream.restart()
    expect(stream.id).not.toBe(before)
    expect(answers(stream, 3)).toEqual([false, false, true, false])
    stream.event('e', 1)
    expect(rest(stream, 2)).toEqual([3])
  })
})
