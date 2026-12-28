// The signals of Bindings (ticket 16) in a Session's transcript and in its Subagents' transcripts
// (`<sessionId>/subagents/agent-<agentId>.jsonl`), extracted by the pure
// src/shared/binding/signals.ts where the transcript index runs (src/main/usage/transcript-index/agents.ts,
// worfy-perf ticket 04): in its worker thread in the app, from the same reads of the files as the
// Subagent tree (subagents.ts). This side reads no file: it asks with the version of the answer it
// has, and an answer with nothing changed is the one it kept. Only `subagents/` itself is listed, as
// for the Subagent tree. Nothing here writes anywhere (ADR 0005). A Codex Session has no such
// transcript: its signals come from its thread (src/main/vendors/codex/binding.ts, ticket 41).
import type { AgentSignals } from '../../shared/binding/resolve'
import { KnownAnswers, localAgentIndex, type AgentIndexPort, type SessionSignals } from '../usage/transcript-index/agents'

export type { SessionSignals }

export interface BindingSignalReaderOptions {
  /** Where the files are read: the app's transcript index (appAgentIndex, subagents.ts), or this thread by default (localAgentIndex). */
  index?: AgentIndexPort
}

/** Asks the index for the Binding signals of transcripts. */
export class BindingSignalReader {
  private readonly index: AgentIndexPort
  private readonly sessions = new KnownAnswers<SessionSignals>()

  constructor(options: BindingSignalReaderOptions = {}) {
    this.index = options.index ?? localAgentIndex()
  }

  /** The signals of one transcript; the empty signals while it does not exist. */
  file(path: string, subagent: boolean): Promise<AgentSignals> {
    return this.index.bindingFile(path, subagent)
  }

  /** The signals of the Session whose transcript is at `path` and of each of its Subagents that has a transcript. */
  session(path: string): Promise<SessionSignals> {
    return this.sessions.get(path, (known) => this.index.bindingSignals(path, known))
  }

  /** Every git branch the Session whose transcript is at `path` was on; its Binding goes by the last one alone. */
  branches(path: string): Promise<readonly string[]> {
    return this.index.sessionBranches(path)
  }
}
