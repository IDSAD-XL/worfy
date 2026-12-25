// The answers kept for a window whose link stopped waiting for a call (worfy-polish tickets 201 and 435,
// src/main/followed-calls.ts): the same answer for the same id, a failure too, and none for an id main does not know.
import { describe, expect, it, vi } from 'vitest'
import { ENDED_KEPT, FollowedCalls } from '../../src/main/followed-calls'

describe('FollowedCalls', () => {
  it('gives the call that runs, and its answer once it ended', async () => {
    const calls = new FollowedCalls<string>()
    let end: (value: string) => void = () => undefined
    const asked = calls.run('a', () => new Promise((resolve) => (end = resolve)))
    const early = calls.follow('a')
    end('done')
    expect(await Promise.all([asked, early, calls.follow('a')])).toEqual(['done', 'done', 'done'])
  })

  it('keeps why a call failed', async () => {
    const calls = new FollowedCalls<string>()
    await expect(calls.run('a', () => Promise.reject(new Error('no room')))).rejects.toThrow('no room')
    await expect(calls.follow('a')).rejects.toThrow('no room')
  })

  it('does the work of one id once, and knows no other id', async () => {
    const calls = new FollowedCalls<string>()
    const work = vi.fn(() => Promise.resolve('done'))
    await calls.run('a', work)
    expect(await calls.run('a', work)).toBe('done')
    expect(work).toHaveBeenCalledTimes(1)
    expect(calls.follow('b')).toBeNull()
  })

  it('forgets the oldest ended call past ENDED_KEPT, never one that runs', async () => {
    const calls = new FollowedCalls<string>()
    void calls.run('runs', () => new Promise(() => undefined))
    for (let index = 0; index <= ENDED_KEPT; index++) await calls.run(String(index), () => Promise.resolve('done'))
    await Promise.resolve()
    expect(calls.follow('0')).toBeNull()
    expect(calls.follow('1')).not.toBeNull()
    expect(calls.follow('runs')).not.toBeNull()
  })
})
