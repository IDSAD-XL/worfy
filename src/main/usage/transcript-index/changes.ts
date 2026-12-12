// What the transcript index tells the main process of the changes in `<Claude home>/projects/` (worfy-perf ticket 05):
// the Sessions whose files changed, their Subagents' files too, as its recursive watch hears of them (watch.ts). The
// index's thread collects them (SessionChanges) and posts them as notes beside its answers (worker.ts), and app-index.ts
// passes them to whoever listens (onTranscriptChange). It loads neither Electron nor the worker: a test that loads a
// listener starts no thread.
import { join, relative } from 'node:path'
import type { Watch } from './watch'

/** The Sessions whose files changed, by id; null — any may have: no event said which, or nothing tells any more. */
export interface TranscriptChange {
  sessions: string[] | null
  /** When the first of them was heard of, by Date.now(). */
  at: number
}

/** How long the changed Sessions are collected before they are told. */
export const NOTE_BATCH_MS = 50

/** The name of a Session's transcript or of its folder, in a Project's folder. */
const SESSION_NAME = /^([A-Za-z0-9][A-Za-z0-9-]*)(?:\.jsonl)?$/

/**
 * The Session a path under `projects` is of: `<folder>/<id>.jsonl`, or anything in `<folder>/<id>/`. Null for a
 * Project's folder itself and for a file of none.
 */
export function sessionOfPath(projects: string, path: string): string | null {
  const name = relative(projects, path).split(/[\\/]/)[1]
  return name === undefined ? null : (SESSION_NAME.exec(name)?.[1] ?? null)
}

/** Collects the changed Sessions, and tells them NOTE_BATCH_MS after the first. */
export class SessionChanges {
  /** The `projects/` folder of each Claude Code folder watched. */
  private readonly projects: readonly string[]
  private readonly sessions = new Set<string>()
  private any = false
  private at = 0
  private timer: NodeJS.Timeout | null = null

  /** `homes`: the Claude Code folder, or the folders of the Machine (src/main/storage/vendor-homes.ts), whose changes are told. */
  constructor(
    homes: string | readonly string[],
    private readonly tell: (change: TranscriptChange) => void,
  ) {
    this.projects = (typeof homes === 'string' ? [homes] : homes).map((home) => join(home, 'projects'))
  }

  /** `watch`, with what it tells of collected here; a watch that failed tells of any Session: nothing tells after it. */
  over(watch: Watch): Watch {
    return (root, changed, failed) =>
      watch(
        root,
        (path) => {
          changed(path)
          this.changed(path)
        },
        (error) => {
          failed(error)
          this.changed(null)
        },
      )
  }

  private changed(path: string | null): void {
    if (path === null) this.any = true
    else {
      const projects = this.projects.length === 1 ? this.projects[0] : this.projects.find((folder) => !relative(folder, path).startsWith('..'))
      const session = projects === undefined ? null : sessionOfPath(projects, path)
      if (session === null) return
      this.sessions.add(session)
    }
    if (this.timer !== null) return
    this.at = Date.now()
    this.timer = setTimeout(() => {
      this.timer = null
      const change: TranscriptChange = { sessions: this.any ? null : [...this.sessions], at: this.at }
      this.any = false
      this.sessions.clear()
      this.tell(change)
    }, NOTE_BATCH_MS)
    this.timer.unref()
  }
}

/** A note of the index's thread (worker.ts); it has no `id`, as its answers do (protocol.ts). */
export interface ChangeNote {
  changed: TranscriptChange
}

const listeners = new Set<(change: TranscriptChange) => void>()

/** Calls `listener` at every change the app's index tells of; returns the unsubscribe. */
export function onTranscriptChange(listener: (change: TranscriptChange) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function tellTranscriptChange(change: TranscriptChange): void {
  for (const listener of listeners) listener(change)
}

let forget: (transcript: string) => void = () => undefined

/** How the app's index forgets what it keeps of a Session's files on the word of events (app-index.ts). */
export function onRefreshTranscript(refresh: (transcript: string) => void): void {
  forget = refresh
}

/**
 * Has the app's index list and state the files of the Session whose transcript is at `transcript` anew at its next
 * question, whatever its events said: a lost event would otherwise hide a change until the index's sweep (SWEEP_MS). What
 * the safety tick of a push asks (src/main/push/scheduler.ts). With no index every question lists and states anew.
 */
export function refreshTranscript(transcript: string): void {
  forget(transcript)
}
