// The second question before Autopilot is told anything: a sheet over the page of the Project. What came of it, the page says.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import type { Pages } from '../App'
import { actsOf, askedOf } from '../data/autopilot'
import { isOld, oldWords } from '../data/projects'
import { autopilot, useProject } from '../data/use-home'
import { Button } from '../kit/button'
import { Sheet } from '../kit/sheet'
import { Words } from '../kit/words'

export function AutopilotScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Autopilot'>) {
  const { act, computer, project: id } = route.params
  const { view, home, project } = useProject(route.params)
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
  const { title, words, buttons, no } = askedOf(act, run, project.name, view.name)
  const on = view.state === 'on'
  const old = oldWords(view, home)
  return (
    <Sheet title={title}>
      <Words testID="autopilot-words">{!on ? `${words} ${view.name} is not connected now.` : old === '' ? words : `${words} Not now: ${old}.`}</Words>
      {buttons.map((button) => (
        <Button
          key={button.act}
          title={button.title}
          look={button.look}
          disabled={!on || isOld(view, home)}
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
