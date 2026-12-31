import { useEffect } from 'react'
import { AssistantPanel } from '../../assistant/AssistantPanel'
import { showsAssistant, worksOn } from '../../assistant/home'
import { Spark } from '../../assistant/icons'
import { followAssistant, readAssistantAgain, useAssistant } from '../../assistant/useAssistant'
import { LoadFailed, SkeletonMessages } from '../../theme/kit/Skeleton'
import { SidebarSection } from '../SidebarSection'
import '../../assistant/assistant.css'

/**
 * The Assistant's section (worfy-assistant ticket 14; spec, UI, variant A; owner's decision 17): first on the rail, above
 * the sections of the work, after the prototype Card the owner accepted. What waits over every Project of this Machine,
 * with the reason, the source and the duty of each item; the proposals with Dismiss, Snooze, Open and Prepare; like and
 * dislike; the journal; the summary; the conversation; the line of usage. Its badge and its speech card are drawn by
 * AssistantSpeech (assistant/AssistantSpeech.tsx), which the shell keeps mounted while the sidebar is hidden too. Two
 * machines that share one Assistant show it both (worfy-assistant-home ticket 03), also in a window of each other's Projects.
 */
export const order = 1
export const railTitle = 'Assistant'
/** A window that never chose a section starts on the Projects, not here: the Assistant is off until the user turns it on. */
export const railDefault = false

export function RailIcon() {
  return <Spark size={18} />
}

export default function AssistantSection() {
  const view = useAssistant((state) => state.view)
  const failed = useAssistant((state) => state.failed)
  useEffect(() => { return followAssistant() }, [])
  const there = worksOn(view?.home)
  const scope = view === null ? null : view.home?.trouble !== undefined ? `On ${there ?? 'another machine'}` : view.on ? (there === null ? 'This machine' : `On ${there}`) : `Off on ${there ?? 'this machine'}`
  return (
    <SidebarSection id="AssistantSection" title="Assistant" meta={scope} testId="assistant-section">
      {!showsAssistant(view) ? (
        <p className="w-sidebar-section__empty">Assistant works with the Projects of its own machine. Open it there.</p>
      ) : view === null ? (
        <div className="w-asst-reading">
          {failed === null ? (
            // Main of this Machine keeps the Assistant's screen, whatever Machine the window shows.
            <SkeletonMessages what="Assistant" here testId="chat-loading" />
          ) : (
            <LoadFailed text="Assistant was not read" reason={failed} onRetry={readAssistantAgain} />
          )}
        </div>
      ) : (
        <AssistantPanel view={view} />
      )}
    </SidebarSection>
  )
}
