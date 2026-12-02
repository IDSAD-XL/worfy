// The timeline of a Run, made where its transcripts are read (worfy-perf ticket 10): in the app in the worker thread of the
// transcript index (src/main/usage/transcript-index/protocol.ts), in a test with no index in the thread that asks
// (localRunTimelines). The service (service.ts) asks with the facts of the other readers; the transcripts' stay here, and
// so do the span model and its summary, so the main process does neither for a step of a live Run.
//
// - A live Run's timeline is kept while a window holds the Run open: an answer to a question that names the version it
//   has carries only what changed since (patch.ts). Any other question — the first one, one after the worker started
//   again — is answered with the whole timeline.
// - `runGrew` is the step's question whether the transcripts of a live Run hold something new: their new lines are read
//   for it (run-reads.ts), and no timeline is made.
// - A Run that is over is read whole and kept nowhere, as one that no window holds is.
// Nothing here writes anywhere (ADR 0005).
import { diffTimeline, type TimelinePatch } from '../../shared/flight-recorder/patch'
import { buildTimeline, type RunFacts, type Timeline } from '../../shared/flight-recorder/spans'
import { summarize, type Summary } from '../../shared/flight-recorder/summary'
import { RunReads, type RunReadsOptions } from '../usage/run-reads'
import type { RunTranscripts, TranscriptRun } from './transcripts'

/** A Run whose transcripts the question is about. Plain data. */
export interface TimelineRun {
  /** The Journal's file: what is kept of the Run is kept by it. */
  file: string
  run: TranscriptRun
}

export interface TimelineQuestion {
  /** The Journal's file. */
  file: string
  /** Where the transcripts are read from; null — `facts` hold them already (a Run of another Vendor). */
  run: TranscriptRun | null
  /** The facts of the other readers. */
  facts: RunFacts
  /** The version of the timeline the asker has. */
  known: string | null
  /** A window holds the Run open: while it is live its tail is kept, and its timeline for the next answer's patch. */
  keep: boolean
}

export interface TimelineAnswer {
  version: string
  /** Which facts of the transcripts it was made of (LiveFacts): `runGrew` answers another one once they changed; null — none is kept. */
  gen: string | null
  /** The timeline; what changed of it since the version the question named, when this is the thread that made that one. */
  timeline: { whole: Timeline } | { patch: TimelinePatch }
  summary: Summary
}

/** The questions, as the transcript index's port has them. */
export interface RunTimelinesPort {
  runGrew(run: TimelineRun, platform: NodeJS.Platform): Promise<string>
  runTimeline(question: TimelineQuestion, platform: NodeJS.Platform): Promise<TimelineAnswer>
  runClose(file: string): Promise<void>
}

export class RunTimelines implements RunTimelinesPort {
  /** The last timeline of each live Run a window holds open, by Journal file. */
  private readonly kept = new Map<string, { version: string; timeline: Timeline }>()
  private readonly thread = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  private versions = 0

  constructor(private readonly reads: RunReads) {}

  /** Which facts the transcripts of a live Run give now (`gen` of the answer made of them). */
  async runGrew({ file, run }: TimelineRun, platform: NodeJS.Platform): Promise<string> {
    return (await this.reads.facts(file, run, platform)).gen
  }

  async runTimeline(question: TimelineQuestion, platform: NodeJS.Platform): Promise<TimelineAnswer> {
    const { file, run, known } = question
    const keep = question.keep && question.facts.run.live
    const live = keep && run !== null ? await this.reads.facts(file, run, platform) : null
    const read: Omit<RunTranscripts, 'usage'> | null = live?.transcripts ?? (run === null ? null : await this.reads.whole(run, platform))
    const { facts } = question
    const timeline = buildTimeline(read === null ? facts : { ...facts, work: [...read.work, ...facts.work], turns: [...read.turns, ...facts.turns], lost: [...read.lost, ...facts.lost] })
    const before = this.kept.get(file)
    const version = `${this.thread}:${++this.versions}`
    if (keep) this.kept.set(file, { version, timeline })
    else if (question.keep) await this.runClose(file)
    return {
      version,
      gen: live?.gen ?? null,
      timeline: before !== undefined && before.version === known ? { patch: diffTimeline(before.timeline, timeline) } : { whole: timeline },
      summary: summarize(timeline),
    }
  }

  /** No window holds the Run open any more, or it is over: what was kept of it goes. */
  async runClose(file: string): Promise<void> {
    this.kept.delete(file)
    this.reads.letGo(file)
  }
}

/** The questions answered in this thread: a test's, with no transcript index. */
export const localRunTimelines = (options: RunReadsOptions): RunTimelinesPort => new RunTimelines(new RunReads(options))
