// The tab Context of the Project panel (worfy-project-panel ticket 06, spec «Context», stories 37 and 38): two blocks.
// Instructions — the files the agents of the Project read, which main lists (src/main/projects/instructions.ts): each
// with where it comes from, its size and Open, which asks main to open that file by its id. Claude memory — the
// component of Settings → Claude memory as it is (ClaudeMemoryPanel.tsx; the owner's decision Q10 of worfy-memory).
//
// Both are the files of the machine worfy runs on (the spec's rule on permissions): a window on a Project of a Linked machine asks
// main for neither and says why in each block. Another Project starts both blocks afresh (`key`): no row or problem of
// the Project before stays while the new list is read.
import { useEffect, useId, useState, type ReactElement, type ReactNode } from 'react'
import type { InstructionFileView } from '../../shared/ipc/project-instructions'
import { CLAUDE_MEMORY_ELSEWHERE, ClaudeMemoryPanel } from '../claude-memory/ClaudeMemoryPanel'
import { invoke, readableReason, windowMachine } from '../ipc'
import { formatSize } from '../session/attachment-format'
import { SpinnerWords } from '../theme/kit/Spinner'

/** What a window on a Project of a Linked machine shows in place of the Instructions. */
export const INSTRUCTIONS_ELSEWHERE = 'The Instructions are shown in worfy on the Machine of the Project: they are that machine’s files.'

type Load = { state: 'loading' } | { state: 'failed'; reason: string } | { state: 'read'; files: InstructionFileView[] }

function Block({ title, children }: { title: string; children: ReactNode }): ReactElement {
  const id = useId()
  return (
    <section className="w-project-panel__block" aria-labelledby={id}>
      <h2 id={id} className="w-project-panel__block-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

function Instructions({ projectId }: { projectId: string }): ReactElement {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    void invoke('projectInstructions.list', { projectId }).then((result) => {
      if (current) setLoad(result.ok ? { state: 'read', files: result.value.files } : { state: 'failed', reason: readableReason(result.error) })
    })
    return () => {
      current = false
    }
  }, [projectId])
  const open = (file: InstructionFileView): void => {
    setProblem(null)
    void invoke('projectInstructions.open', { projectId, id: file.id }).then((result) => (result.ok ? undefined : setProblem(readableReason(result.error))))
  }
  if (load.state === 'loading')
    return (
      <p className="w-project-panel__note">
        <SpinnerWords>Reading…</SpinnerWords>
      </p>
    )
  if (load.state === 'failed') {
    return (
      <p role="alert" className="w-project-panel__problem">
        Not read: {load.reason}
      </p>
    )
  }
  if (load.files.length === 0) return <p className="w-project-panel__note">None of these files is there: no CLAUDE.md, AGENTS.md, rules.md of the Profile or Harness rules.</p>
  return (
    <>
      <ul className="w-project-panel__files">
        {load.files.map((file) => (
          <li key={file.id} className="w-project-panel__file" data-testid="project-instruction" title={file.path}>
            <span className="w-project-panel__file-text">
              <span className="w-project-panel__file-name" data-testid="project-instruction-name">
                {file.name}
              </span>
              <span className="w-project-panel__file-from" data-testid="project-instruction-from">
                {file.from}
              </span>
            </span>
            <span className="w-project-panel__file-size" data-testid="project-instruction-size">
              {formatSize(file.size)}
            </span>
            <button type="button" className="w-action" aria-label={`Open ${file.name} from ${file.from}`} onClick={() => open(file)}>
              Open
            </button>
          </li>
        ))}
      </ul>
      {problem === null ? null : (
        <p role="alert" className="w-project-panel__problem">
          Not opened: {problem}
        </p>
      )}
    </>
  )
}

export function ContextTab({ projectId }: { projectId: string }): ReactElement {
  const elsewhere = windowMachine() !== null
  return (
    <div className="w-project-panel__context" data-testid="project-panel-context">
      <Block title="Instructions">{elsewhere ? <p className="w-project-panel__note">{INSTRUCTIONS_ELSEWHERE}</p> : <Instructions key={projectId} projectId={projectId} />}</Block>
      <Block title="Claude memory">{elsewhere ? <p className="w-project-panel__note">{CLAUDE_MEMORY_ELSEWHERE}</p> : <ClaudeMemoryPanel key={projectId} projectId={projectId} />}</Block>
    </div>
  )
}
