import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useState } from 'react'
import { useColorScheme } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import type { Act } from './data/autopilot'
import { type Place, useHomeLife } from './data/use-home'
import { useNeedsLife } from './data/use-needs'
import { BarButton } from './kit/bar-button'
import { sheetOptions } from './kit/sheet'
import { useTheme } from './kit/theme'
import { computers, useLinkLife, useLinks } from './link/use-computers'
import { usePresses } from './push/use-push'
import { AutopilotScreen } from './screens/autopilot'
import { ChatScreen } from './screens/chat'
import { ComputerScreen, ForgetScreen } from './screens/computer'
import { ComputersScreen } from './screens/computers'
import { HomeScreen, homeTitle, PROJECTS } from './screens/home'
import { LinkScreen } from './screens/link'
import { NeedScreen } from './screens/need'
import { ProjectScreen } from './screens/project'

/** The pages and what each is opened with. */
export type Pages = {
  Home: undefined
  Computers: undefined
  Link: undefined
  Computer: { id: string }
  Forget: { id: string; name: string }
  /** `name` and `title`: the title until the page has its own. */
  Project: Place & { name: string }
  Autopilot: Place & { act: Act }
  /** `node`: of a chat worfy runs now. `session`: the id its history is read by. A chat has one of them at least, most often both. */
  Chat: Place & { node: string | null; session: string | null; title: string }
  /** `ask`: the id of one thing that waits. */
  Need: Place & { ask: string }
}
const Stack = createNativeStackNavigator<Pages>()

export function App() {
  useLinkLife()
  useHomeLife()
  useNeedsLife()
  const pages = useNavigationContainerRef<Pages>()
  const [ready, setReady] = useState(false)
  usePresses(pages, ready)
  const links = useLinks()
  const theme = useTheme()
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme
  // Not known yet: the Keychain is read in a moment.
  if (!links.loaded) return null
  const colors = { ...base.colors, primary: theme.accent, background: theme.bg, card: theme.bg, text: theme.text, border: theme.hair }
  return (
    <SafeAreaProvider>
      <NavigationContainer ref={pages} onReady={() => setReady(true)} theme={{ ...base, colors }}>
        {/* The way back is a sign without words: iOS 27 draws one with words a second time once the page is gone (uitests/Tests/BackTest.swift). */}
        <Stack.Navigator screenOptions={{ headerLargeTitleEnabled: true, headerBackButtonDisplayMode: 'minimal' }}>
          <Stack.Screen name="Home" component={HomeScreen} options={({ navigation }) => ({ title: homeTitle(links), headerRight: homeTitle(links) === PROJECTS ? () => <BarButton title="Computers" onPress={() => navigation.navigate('Computers')} /> : undefined })} />
          <Stack.Screen name="Project" component={ProjectScreen} options={({ route }) => ({ title: route.params.name })} />
          <Stack.Screen name="Chat" component={ChatScreen} options={({ route }) => ({ title: route.params.title })} />
          <Stack.Screen name="Need" component={NeedScreen} options={{ title: 'Waits for you' }} />
          <Stack.Screen name="Autopilot" component={AutopilotScreen} options={sheetOptions(theme)} />
          <Stack.Screen name="Computers" component={ComputersScreen} />
          <Stack.Screen name="Link" component={LinkScreen} options={{ title: 'Link a computer' }} />
          <Stack.Screen name="Computer" component={ComputerScreen} options={({ route }) => ({ title: computers.get().computers.find(({ id }) => id === route.params.id)?.name ?? '' })} />
          <Stack.Screen name="Forget" component={ForgetScreen} options={sheetOptions(theme)} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  )
}
