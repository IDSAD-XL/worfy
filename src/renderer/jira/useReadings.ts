// The reads of Jira epics that go on in main (worfy-jira ticket 03; src/main/jira/reading.ts), whichever window began them.
import { useEffect, useState } from 'react'
import type { JiraReading } from '../../shared/jira/context'
import { invoke, subscribe } from '../ipc'

/** The reads of the Project, kept up to date while the view is mounted, so they are there when it is shown again. */
export function useReadings(projectId: string): readonly JiraReading[] {
  const [readings, setReadings] = useState<readonly JiraReading[]>([])
  useEffect(() => {
    // A change is newer than the answer to a question asked before it.
    let told = false
    const stop = subscribe('jira.readingChanged', (change) => {
      if (change.projectId !== projectId) return
      told = true
      setReadings(change.readings)
    })
    void invoke('jira.readings', { projectId }).then((answer) => {
      if (answer.ok && !told) setReadings(answer.value)
    })
    return () => {
      told = true
      stop()
    }
  }, [projectId])
  return readings
}
