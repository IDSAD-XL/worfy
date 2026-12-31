// The second question before Autopilot is told anything: a sheet over the page of the Project. What came of it, the page says.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import type { Pages } from '../App'
import { type Act, actsOf } from '../data/autopilot'
import { autopilot, useProject } from '../data/use-home'
import { Button, type ButtonLook } from '../kit/button'
import { Sheet } from '../kit/sheet'
import { Words } from '../kit/words'

interface Asked {
  title: string
  /** What happens, and what does not. */
  words: string
  /** What can be told, and how the sheet is closed without. */
  buttons: { act: Act; title: string; look: ButtonLook }[]
  no: string
}

function askedOf(act: Act, epic: string | null, project: string): Asked {
  const over = epic === null ? 'the Epic' : `\u201c${epic}\u201d`
  const again = 'What is ready stays, and the next start takes up what was in work.'
  switch (act) {
    case 'stop':
      return {
        title: 'Stop Autopilot?',
        words: `It runs ${over} in ${project}. ${again}`,
        buttons: [
          { act: 'stop', title: 'When the Tickets in work are ready', look: 'plain' },
          { act: 'stopNow', title: 'Stop now', look: 'critical' },
        ],
        no: 'Keep it running',
      }
    case 'stopNow':
      return { title: 'Stop Autopilot now?', words: `It stops by itself once the Tickets in work are ready. Stopped now, it breaks them off. ${again}`, buttons: [{ act, title: 'Stop now', look: 'critical' }], no: 'Let them end' }
    case 'start':
      return { title: 'Start Autopilot again?', words: `It goes on with ${over} in ${project}, and with this Epic only.`, buttons: [{ act, title: 'Start again', look: 'fill' }], no: 'Cancel' }
    case 'resume':
      return { title: 'Resume this run?', words: `A restart of worfy cut it off. It goes on with ${over} where it was.`, buttons: [{ act, title: 'Resume', look: 'fill' }], no: 'Cancel' }
    case 'discard':
      return { title: 'Discard this run?', words: `The run of ${over} in ${project} ends here. ${again}`, buttons: [{ act, title: 'Discard', look: 'critical' }], no: 'Cancel' }
  }
}

export function AutopilotScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Autopilot'>) {
  const { act, computer, project: id } = route.params
  const { view, project } = useProject(route.params)
  const run = project?.run ?? null
  // The person at the computer may have been quicker, or the run may have ended by itself.
  const fits = view?.access === 'all' && run !== null && actsOf(run).includes(act)
  if (view === undefined || project === undefined || !fits) {
    return (
      <Sheet title="Autopilot">
        <Words testID="changed">{view !== undefined && view.access !== 'all' ? 'This phone may only read now.' : 'The run is another one by now. Look at the page again.'}</Words>
        <Button title="Close" look="plain" onPress={() => navigation.goBack()} />
      </Sheet>
    )
  }
  const { title, words, buttons, no } = askedOf(act, run.epic, project.name)
  const on = view.state === 'on'
  return (
    <Sheet title={title}>
      <Words testID="autopilot-words">{on ? words : `${words} ${view.name} is not connected now.`}</Words>
      {buttons.map((button) => (
        <Button
          key={button.act}
          title={button.title}
          look={button.look}
          disabled={!on}
          onPress={() => {
            void autopilot.press(computer, view.name, id, button.act)
            navigation.goBack()
          }}
        />
      ))}
      <Button title={no} look="plain" onPress={() => navigation.goBack()} />
    </Sheet>
  )
}
