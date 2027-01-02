import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef } from '@react-navigation/native'
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack'
import { type ComponentType, useState } from 'react'
import { useColorScheme } from 'react-native'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import type { Act } from './data/autopilot'
import type { ChatPlace } from './data/chats'
import { waitWords } from './data/projects'
import { useChatLife } from './data/use-chat'
import { type Place, useHomeLife } from './data/use-home'
import { useNeedsLife } from './data/use-needs'
import { useQueue } from './data/use-queue'
import { BarButton } from './kit/bar-button'
import { sheetOptions } from './kit/sheet'
import { OverviewSign, ProjectsSign } from './kit/tab-sign'
import { useTheme } from './kit/theme'
import { computers, useLinkLife, useLinks } from './link/use-computers'
import { usePresses } from './push/use-push'
import { AutopilotScreen } from './screens/autopilot'
import { ChatScreen } from './screens/chat'
import { ChatMenuScreen } from './screens/chat-menu'
import { ComputerScreen, ForgetScreen } from './screens/computer'
import { ComputersScreen } from './screens/computers'
import { HomeScreen, homeTitle } from './screens/home'
import { LinkScreen } from './screens/link'
import { NeedScreen } from './screens/need'
import { NewSessionScreen } from './screens/new-session'
import { OverviewScreen } from './screens/overview'
import { ProjectScreen } from './screens/project'
import { ProjectsScreen } from './screens/projects'

/** From a page over the tabs to that of a Project, with the list of them under it. */
interface ToProject {
  screen: 'Project'
  initial: false
  params: Place & { name: string }
}
/** The pages and what each is opened with. */
export type Pages = {
  /** The tabs, or the page of a phone without a computer. Every page but the first of a tab and that of a Project stands over them. */
  Home: { screen: 'ProjectsTab'; params: ToProject } | undefined
  Overview: undefined
  Projects: undefined
  Computers: undefined
  Link: undefined
  Computer: { id: string }
  Forget: { id: string; name: string }
  /** `name` and `title`: the title until the page has its own. */
  Project: Place & { name: string }
  Autopilot: Place & { act: Act }
  NewSession: Place
  ChatMenu: ChatPlace & { title: string }
  /**
   * `node`: of a chat worfy runs now. `session`: the id its history is read by. A chat has one of them at least, most often both.
   * `poll`: the page opens at the round of questions that waits in it.
   */
  Chat: Place & { node: string | null; session: string | null; title: string; poll?: boolean }
  /** `ask`: the id of one thing that waits. */
  Need: Place & { ask: string }
}
const Stack = createNativeStackNavigator<Pages>()
/** The way back is a sign without words: iOS 27 draws one with words a second time once the page is gone (uitests/Tests/BackTest.swift). */
const BARS = { headerLargeTitleEnabled: true, headerBackButtonDisplayMode: 'minimal' } as const
const Tab = createBottomTabNavigator<{ OverviewTab: undefined; ProjectsTab: ToProject | undefined }>()

/** The pages of a tab: its first one, and that of a Project, which keeps the tabs in sight. Both have the way to the computers. */
const tabOf = (name: 'Overview' | 'Projects', first: ComponentType<NativeStackScreenProps<Pages, 'Overview'>> | ComponentType<NativeStackScreenProps<Pages, 'Projects'>>) => () => (
  <Stack.Navigator screenOptions={BARS}>
    <Stack.Screen name={name} component={first as ComponentType} options={({ navigation }) => ({ headerRight: () => <BarButton title="Computers" onPress={() => navigation.navigate('Computers')} /> })} />
    <Stack.Screen name="Project" component={ProjectScreen} options={({ route }) => ({ title: route.params.name })} />
  </Stack.Navigator>
)
const OverviewTab = tabOf('Overview', OverviewScreen)
const ProjectsTab = tabOf('Projects', ProjectsScreen)

function TabsScreen() {
  const theme = useTheme()
  const { waits } = useQueue()
  return (
    // The bar has one height, as every bar of iOS, so its letters do not grow; VoiceOver reads what the number is of.
    <Tab.Navigator screenOptions={{ headerShown: false, tabBarAllowFontScaling: false, tabBarLabelStyle: { fontSize: 12 }, tabBarActiveTintColor: theme.accent, tabBarInactiveTintColor: theme.muted, tabBarBadgeStyle: { backgroundColor: theme.blockedText, color: theme.onBadge } }}>
      <Tab.Screen
        name="OverviewTab"
        component={OverviewTab}
        options={{ title: 'Overview', tabBarIcon: OverviewSign, tabBarBadge: waits === 0 ? undefined : waits, tabBarAccessibilityLabel: waits === 0 ? 'Overview' : `Overview, ${waitWords(waits)}`, tabBarButtonTestID: 'tab-overview' }}
      />
      <Tab.Screen name="ProjectsTab" component={ProjectsTab} options={{ title: 'Projects', tabBarIcon: ProjectsSign, tabBarAccessibilityLabel: 'Projects', tabBarButtonTestID: 'tab-projects' }} />
    </Tab.Navigator>
  )
}

export function App() {
  useLinkLife()
  useHomeLife()
  useChatLife()
  useNeedsLife()
  const pages = useNavigationContainerRef<Pages>()
  const [ready, setReady] = useState(false)
  usePresses(pages, ready)
  const links = useLinks()
  const theme = useTheme()
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme
  // Not known yet: the Keychain is read in a moment.
  if (!links.loaded) return null
  const title = homeTitle(links)
  const colors = { ...base.colors, primary: theme.accent, background: theme.bg, card: theme.bg, text: theme.text, border: theme.hair }
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <NavigationContainer ref={pages} onReady={() => setReady(true)} theme={{ ...base, colors }}>
          <Stack.Navigator screenOptions={BARS}>
            {title === '' ? <Stack.Screen name="Home" component={TabsScreen} options={{ headerShown: false, title: 'worfy' }} /> : <Stack.Screen name="Home" component={HomeScreen} options={{ title }} />}
            <Stack.Screen name="Chat" component={ChatScreen} options={({ route }) => ({ title: route.params.title, headerLargeTitleEnabled: false, headerShadowVisible: false })} />
            <Stack.Screen name="Need" component={NeedScreen} options={{ title: '', headerLargeTitleEnabled: false }} />
            <Stack.Screen name="Autopilot" component={AutopilotScreen} options={sheetOptions(theme)} />
            <Stack.Screen name="NewSession" component={NewSessionScreen} options={{ title: 'New Session', headerLargeTitleEnabled: false }} />
            <Stack.Screen name="ChatMenu" component={ChatMenuScreen} options={sheetOptions(theme)} />
            <Stack.Screen name="Computers" component={ComputersScreen} />
            <Stack.Screen name="Link" component={LinkScreen} options={{ title: 'Link a computer' }} />
            <Stack.Screen name="Computer" component={ComputerScreen} options={({ route }) => ({ title: computers.get().computers.find(({ id }) => id === route.params.id)?.name ?? '' })} />
            <Stack.Screen name="Forget" component={ForgetScreen} options={sheetOptions(theme)} />
          </Stack.Navigator>
        </NavigationContainer>
      </KeyboardProvider>
    </SafeAreaProvider>
  )
}
