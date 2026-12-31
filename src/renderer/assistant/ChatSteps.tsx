// What the Assistant did for an answer in its chat, above the answer: the strip of icons of a Session (worfy-polish ticket
// 558; ../work-strip/WorkStrip.tsx), made by the Session's own rules (work-rows.ts and agent-status.ts in
// src/shared/chat/), with the Session's own rows for the steps opened under it. The chat has one strip for each answer, so a
// call that started a Subagent is an icon too.
//
// The strip comes with the short fields of each step (src/main/assistant/window/steps.ts). A step opened is asked for whole;
// until it is here, or when it cannot be read, its row says what the strip knows. On the Machine of a pair where the
// Assistant does not work the steps come without their texts (ChatStrip.bare), and a step opened says where they are.
import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type { ChatQuestion, ChatStrip } from '../../shared/assistant/window'
import { agentStatusLines, EMPTY_AGENT_STATUS, nextAgentStatus } from '../../shared/chat/agent-status'
import { foldTranscript, rowOrder } from '../../shared/chat/fold'
import { toolKind } from '../../shared/chat/steps'
import { allParts, partRuns, workStepOf, type WorkPart } from '../../shared/chat/work-rows'
import { SubagentStatusLine } from '../session/SubagentStatusLine'
import { PartRow } from '../session/Transcript'
import { WorkStrip, type OpenSteps } from '../work-strip/WorkStrip'
import { wholeStep } from './useChatStrips'

/** What a call says that was still running when its answer ended: on Stop, on the limit of silence, with worfy itself. */
const CUT_OFF = 'It was cut off: the answer ended first.'

/** What a step opens to where its texts are not (ADR-0129, point 8). */
function shownThere({ call, item }: WorkPart): string {
  const what = call === undefined ? (item.kind === 'hook' ? 'Its output is' : 'Its text is') : `The ${toolKind(call.name) === 'terminal' ? 'command' : 'call'} and its output are`
  return `${what} shown on the Machine the Assistant runs on.`
}

/** The steps of a strip. Once the answer ended (`live` is false) its Claude Code is gone: what still ran was cut off. */
function partsOf({ events, first }: Pick<ChatStrip, 'events' | 'first'>, live: boolean): WorkPart[] {
  const parts = allParts(foldTranscript(events, undefined, first))
  if (live) return parts
  for (const { call } of parts) {
    if (call === undefined) continue
    call.result ??= { content: CUT_OFF, isError: true }
    if (call.subagent !== null) call.subagent.status ??= 'stopped'
  }
  return parts
}

/** A step under the strip. `alone`: it shows its content at once; else its row opens on a click, and is asked for then. */
function Step({ messageId, part, live, alone, bare }: { messageId: string; part: WorkPart; live: boolean; alone: boolean; bare: boolean }): ReactElement {
  const [wanted, setWanted] = useState(alone)
  const [whole, setWhole] = useState<{ part: WorkPart; of: string } | null>(null)
  const index = rowOrder(part.key)
  /** What it was read as: again once a step that ran when it was opened has its result, or was cut off. */
  const now = `${live} ${part.end}`
  useEffect(() => {
    if (!wanted || bare) return
    let gone = false
    void wholeStep(messageId, index).then((step) => {
      const [read] = step === null ? [] : partsOf(step, live)
      if (!gone && read !== undefined) setWhole({ part: read, of: now })
    })
    return () => {
      gone = true
    }
  }, [wanted, bare, messageId, index, live, now])
  return (
    <div className="w-asst-steps__row" onClickCapture={() => setWanted(true)}>
      <PartRow part={whole?.of === now ? whole.part : part} row={part.key} reveal={null} alone={alone} instead={bare ? shownThere(part) : null} />
    </div>
  )
}

/** The strip above an answer. `live`: the answer is under way; `questions`: what Claude Code asks before it goes on. */
export function ChatSteps({ strip, live, questions }: { strip: ChatStrip; live: boolean; questions: readonly ChatQuestion[] }): ReactElement | null {
  const [open, setOpen] = useState<OpenSteps>(null)
  const { messageId, events, first, bare = false } = strip
  const parts = useMemo(() => partsOf({ events, first }, live), [events, first, live])
  const line = useMemo(() => {
    if (!live) return null
    const status = [...events, ...questions].reduce((now, event, at) => nextAgentStatus(now, event, first + at), EMPTY_AGENT_STATUS)
    return agentStatusLines(status).main
  }, [live, questions, events, first])
  const thinks = line?.key.startsWith('thinking') === true
  const byId = new Map(parts.map((part) => [part.key, part]))
  const steps = parts.map((part) => workStepOf(part, live && partRuns(part, true)))
  const starts = parts.flatMap(({ start }) => (start === null ? [] : [start]))
  const ends = parts.flatMap(({ end, call }) => call?.subagent?.endedAt ?? end ?? [])
  // An answer kept from before ticket 579 may have only thinking without its text.
  if (parts.length === 0 && !live) return null
  return (
    // Not read out: the chat around it is a log, and each step would be told over the person's own reading.
    <div className="w-asst-steps" aria-live="off" data-testid="assistant-steps">
      <WorkStrip
        steps={steps}
        draw={({ id }, alone) => <Step key={`${id}:${alone}`} messageId={messageId} part={byId.get(id)!} live={live} alone={alone} bare={bare} />}
        ms={starts.length === 0 || ends.length === 0 ? null : Math.max(...ends) - Math.min(...starts)}
        open={open}
        onOpen={setOpen}
        {...(line === null ? {} : { now: <SubagentStatusLine line={line} testId="assistant-now" />, coming: thinks && parts.at(-1)?.item?.kind !== 'thinking' ? 'thinking' : undefined })}
      />
    </div>
  )
}
