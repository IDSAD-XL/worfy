// What a model on this computer gets to read of one error of worfy (worfy-insights ticket 06): the folder
// `insights/run/<id>/packet/`, which goes with the answer.
//
//   error.json        the error as it stood in the Report
//   log.txt           up to PACKET_LINES lines of worfy's log around the last case
//   main-thread.txt   which tasks blocked the main thread on that day, and for how long
//   versions.json     the build and the system
//
// The lines of the log do not come from app.log, which has names in it that worfy may know no more: a branch that was deleted
// since. They are kept as ../collect.ts cleans them, by the names of that moment, in `insights/lines.jsonl`; that is done only while
// the server asks this computer to look for causes (./schedule.ts). Before they go into the packet they are cleaned once more,
// as the texts of a Report are before it is sent.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { fingerprintSchema, type ErrorGroup, type OutboxReport } from '../../../shared/insights/schema'
import type { Block } from '../../perf/watchdog'
import { RotatingFile } from '../../storage/rotating-file'
import type { Cleaner } from '../clean'
import { linesAround, type KeptCase } from '../collect'
import { writePrivateText } from '../outbox'
import { groupCleanedAgain, lineCleanedAgain } from '../send'

/** The most lines of the log a model gets. */
export const PACKET_LINES = 200
const BLOCKS_MAX = 200

export const LINES_FILE = 'lines.jsonl'
/** It, the one before it and one a rotation left aside. */
export const KEPT_LINES = /^lines\.jsonl(?:\.1|\.next)?$/

const keptSchema = z.object({ at: z.number(), fingerprint: fingerprintSchema, lines: z.array(z.string()) })

/** The last errors of this worfy as they were cleaned, at most 2 MiB of them. */
export class KeptLines {
  private readonly file: RotatingFile

  constructor(private readonly folder: string) {
    this.file = new RotatingFile({ dir: folder, file: LINES_FILE, what: 'the cleaned log', files: 1 })
  }

  add(kept: KeptCase): void {
    this.file.append(`${JSON.stringify(kept)}\n`)
  }

  /** The lines around the last case of an error, and when that was; null when no case was kept. */
  around(fingerprint: string): { at: number; lines: string[] } | null {
    const kept = [`${LINES_FILE}.1`, LINES_FILE].flatMap((name) => this.read(name)).sort((a, b) => a.at - b.at)
    const place = kept.findLastIndex((each) => each.fingerprint === fingerprint)
    return place === -1 ? null : { at: kept[place]!.at, lines: linesAround(kept, place, PACKET_LINES) }
  }

  private read(name: string): KeptCase[] {
    let text: string
    try {
      text = readFileSync(join(this.folder, name), 'utf8')
    } catch {
      return []
    }
    return text.split('\n').flatMap((line) => {
      try {
        return [keptSchema.parse(JSON.parse(line))]
      } catch {
        // The end of the file, or a line the end of worfy cut.
        return []
      }
    })
  }
}

export interface Packet {
  group: ErrorGroup
  log: readonly string[]
  app: OutboxReport['app']
  /** The blocks of the main thread on the day of the last case. */
  blocks: readonly Block[]
}

/** `packet` with its texts cleaned by what `cleaner` knows now. */
export const packetCleanedAgain = (packet: Packet, cleaner: Cleaner): Packet => ({
  ...packet,
  group: groupCleanedAgain(packet.group, cleaner),
  log: packet.log.map((line) => lineCleanedAgain(line, cleaner)),
})

const spread = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

export function writePacket(folder: string, { group, log, app, blocks }: Packet): void {
  writePrivateText(folder, 'error.json', spread(group))
  writePrivateText(folder, 'log.txt', `${log.join('\n')}\n`)
  writePrivateText(folder, 'main-thread.txt', `${blocks.slice(-BLOCKS_MAX).map(({ at, ms, label }) => `${new Date(at).toISOString()} ${label} ${ms} ms`).join('\n')}\n`)
  writePrivateText(folder, 'versions.json', spread(app))
}
