// The answers of the calls that may take longer than the link to a Linked machine waits (worfy-polish tickets 201 and
// 435). The window names such a call by an id of its own; when the link stops waiting (LINK_NO_ANSWER,
// src/shared/ipc/linked.ts) the call goes on here, and the window asks for its end with the same id and `follow`
// (`followed`, src/renderer/ipc.ts). Nothing starts a second time.

/** How many of the last calls to end their answers are kept for. */
export const ENDED_KEPT = 20

export class FollowedCalls<T> {
  /** The calls that run, and the last ENDED_KEPT that ended, by the window's id. */
  private readonly calls = new Map<string, Promise<T>>()
  /** The ids of those that ended, oldest first. */
  private readonly ended: string[] = []

  /** Runs `work` as the call `id`; a call already known under it gives its own answer. */
  run(id: string, work: () => Promise<T>): Promise<T> {
    const known = this.calls.get(id)
    if (known !== undefined) return known
    const call = work()
    this.calls.set(id, call)
    const end = (): void => {
      this.ended.push(id)
      if (this.ended.length > ENDED_KEPT) this.calls.delete(this.ended.shift()!)
    }
    void call.then(end, end)
    return call
  }

  /** The answer of the call `id`, when it ends or has ended; null when none is known: worfy was started anew since. */
  follow(id: string): Promise<T> | null {
    return this.calls.get(id) ?? null
  }
}
