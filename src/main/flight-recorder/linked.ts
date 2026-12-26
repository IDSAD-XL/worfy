// A Run's timeline as a Linked machine gets it (worfy-polish ticket 290): why a span ended, its note, what a piece of
// work was called, the marks and the blocks, a judged command — words of the agent, a tool or a person — masked, as the
// live events of a Session are (src/main/agent/client-events.ts). A span of a Session is masked by that Session's table;
// what names none, by the table of each Session of the Run in turn. Ids, kinds, links and worfy's own names (a Run, a
// Wave, a Ticket, a Stage) stay: the other side finds spans by them.
//
// `runs.patched` says what changed by the places in the lists, and each item is masked alone, so a masked patch fits the
// masked view before it.
import type { ListPatch } from '../../shared/flight-recorder/patch'
import { WORK_KINDS, type BlockMark, type OrchestratorMark, type Span } from '../../shared/flight-recorder/spans'
import type { RunPatch, RunView } from '../../shared/ipc/runs'
import { linkedAnswer, maskedQuote, type LinkedText, type MaskedSessions, type TextOwner } from '../agent/client-events'

/** The kinds of span whose name is not worfy's own. */
const NAMED_BY_OTHERS: ReadonlySet<string> = new Set(WORK_KINDS)

type Changed = Partial<Pick<RunView, 'github' | 'profileReason' | 'error' | 'autoApproval' | 'guard'>>
type Masked = (text: string, session?: string) => string

const eachPut = <T>(patch: ListPatch<T>, change: (item: T) => T): ListPatch<T> => patch.map((piece) => ('put' in piece ? { put: piece.put.map(change) } : piece))

/** Masks the views and patches of one open Run for one Linked machine, in the order they go out. */
export class LinkedRun {
  /** The Sessions the Run named so far: a patch holds only the spans that changed. */
  private readonly sessionIds = new Set<string>()

  constructor(
    private readonly sessions: () => MaskedSessions,
    /** The folder of the Run's Project; null when it is gone, and then no text is shown. */
    private readonly cwd: () => string | null,
  ) {}

  view(view: RunView): RunView {
    return this.answer(view.timeline.spans, (masked) => ({
      ...view,
      ...this.changed(view, masked),
      timeline: {
        ...view.timeline,
        spans: view.timeline.spans.map((span) => this.span(span, masked)),
        blocks: view.timeline.blocks.map((block) => this.block(block, masked)),
        orchestratorMarks: view.timeline.orchestratorMarks.map((mark) => this.mark(mark, masked)),
      },
    }))
  }

  patch(patch: RunPatch): RunPatch {
    const { spans, blocks, orchestratorMarks } = patch.timeline
    return this.answer(spans?.flatMap((piece) => ('put' in piece ? piece.put : [])) ?? [], (masked) => ({
      ...patch,
      timeline: {
        ...patch.timeline,
        ...(spans === undefined ? {} : { spans: eachPut(spans, (span) => this.span(span, masked)) }),
        ...(blocks === undefined ? {} : { blocks: eachPut(blocks, (block) => this.block(block, masked)) }),
        ...(orchestratorMarks === undefined ? {} : { orchestratorMarks: eachPut(orchestratorMarks, (mark) => this.mark(mark, masked)) }),
      },
      set: { ...patch.set, ...this.changed(patch.set, masked) },
    }))
  }

  private answer<T>(spans: readonly Span[], make: (masked: Masked) => T): T {
    for (const { links } of spans) if (links.session !== undefined) this.sessionIds.add(links.session)
    const cwd = this.cwd()
    const ofRun: TextOwner[] = this.sessionIds.size === 0 ? [{ id: null, cwd }] : [...this.sessionIds].map((id) => ({ id, cwd }))
    return linkedAnswer(this.sessions(), (textsOf) => {
      // The same words stand on many spans of a long Run («no end in sources»): each is masked once.
      const known = new Map<string, string>()
      const by = (texts: readonly LinkedText[], text: string): string => texts.reduce((words, each) => each((mask) => maskedQuote(mask, words)), text)
      return make((text, session) => {
        const key = `${session ?? ''}\0${text}`
        let masked = known.get(key)
        if (masked === undefined) known.set(key, (masked = by((session === undefined ? ofRun : [{ id: session, cwd }]).map(textsOf), text)))
        return masked
      })
    })
  }

  private span(span: Span, masked: Masked): Span {
    const text = (words: string): string => masked(words, span.links.session)
    return {
      ...span,
      name: NAMED_BY_OTHERS.has(span.kind) ? text(span.name) : span.name,
      reason: span.reason === null ? null : text(span.reason),
      note: span.note === null ? null : text(span.note),
    }
  }

  private block(block: BlockMark, masked: Masked): BlockMark {
    return { ...block, reason: masked(block.reason) }
  }

  private mark(mark: OrchestratorMark, masked: Masked): OrchestratorMark {
    return { ...mark, text: masked(mark.text) }
  }

  /** The fields of `of`, a view or what a patch sets of one, that hold such words outside the timeline. */
  private changed(of: Changed, masked: Masked): Changed {
    const { github, profileReason, error, autoApproval, guard } = of
    const text = (words: string | null): string | null => (words === null ? null : masked(words))
    const decision = <D extends { tool: string; targets: readonly string[]; command?: string | undefined }>(each: D): D => ({
      ...each,
      tool: masked(each.tool),
      targets: each.targets.map((target) => masked(target)),
      ...(each.command === undefined ? {} : { command: masked(each.command) }),
    })
    return {
      ...(github === undefined ? {} : { github: github.state === 'answered' ? { ...github, accountReason: text(github.accountReason) } : { ...github, reason: masked(github.reason) } }),
      ...(profileReason === undefined ? {} : { profileReason: text(profileReason) }),
      ...(error === undefined ? {} : { error: text(error) }),
      ...(autoApproval === undefined
        ? {}
        : {
            autoApproval: {
              ...autoApproval,
              decisions: autoApproval.decisions.map(decision),
              ...(autoApproval.all === undefined ? {} : { all: autoApproval.all.map(decision) }),
            },
          }),
      ...(guard === undefined ? {} : { guard: guard.map((each) => ({ ...each, tool: masked(each.tool), command: masked(each.command) })) }),
    }
  }
}
