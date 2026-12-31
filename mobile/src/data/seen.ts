// What the phone remembers beside its links: when each computer was last there, what the person has not read yet, and when the phone
// was last put away. A file of the app, so it is gone with the app, while the links are in the Keychain, which iOS keeps: links
// without this file mean that the app was deleted and is back (computers.ts, `found`).
import { z } from 'zod'
import type { Wire } from '../link/wire'

const FILE = 'seen.json'
/** `there`: the computer was not told, so this phone is still in its list. `here`: the phone could not delete its key. */
const forgotten = z.object({ id: z.string(), name: z.string(), left: z.enum(['there', 'here']) })
export type Forgotten = z.output<typeof forgotten>
const schema = z.object({
  /** By the id of the computer, in ms, by the clock of the phone. */
  lastSeen: z.record(z.string(), z.number()).catch({}),
  /** Computers that removed this phone, until the person has read it. */
  removed: z.array(z.object({ id: z.string(), name: z.string() })).catch([]),
  /** Computers the person forgot, where something is left, until the person has read it. */
  forgotten: z.array(forgotten).catch([]),
  /** When the app last left the front, in ms; null: never. */
  leftAt: z.number().nullable().catch(null),
})
export type Seen = z.output<typeof schema>
const NOTHING: Seen = { lastSeen: {}, removed: [], forgotten: [], leftAt: null }

export function createSeen(wire: Pick<Wire, 'read' | 'write'>) {
  let seen = NOTHING
  /** One write after another: the last one stays. */
  let writing = Promise.resolve()
  return {
    get: (): Seen => seen,
    /** Reads the file; false when there is none. A file that cannot be read is there. */
    async load(): Promise<boolean> {
      let text: string | null = ''
      try {
        text = await wire.read(FILE)
        seen = schema.parse(JSON.parse(text ?? '{}'))
      } catch {
        seen = NOTHING
      }
      return text !== null
    },
    /** Resolves once it is in the file. A file that cannot be written costs a time or a notice, and never a link. */
    change(next: Partial<Seen>): Promise<void> {
      seen = { ...seen, ...next }
      const text = JSON.stringify(seen)
      return (writing = writing.then(() => wire.write(FILE, text)).catch(() => undefined))
    },
  }
}
export type SeenStore = ReturnType<typeof createSeen>
