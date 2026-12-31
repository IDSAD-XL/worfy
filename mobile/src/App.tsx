import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useColorScheme } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { sheetOptions } from './kit/sheet'
import { useTheme } from './kit/theme'
import { computers, useLinkLife, useLinks } from './link/use-computers'
import { ComputerScreen, ForgetScreen } from './screens/computer'
import { HomeScreen, homeTitle } from './screens/home'
import { LinkScreen } from './screens/link'

/** The pages and what each is opened with. */
export type Pages = { Home: undefined; Link: undefined; Computer: { id: string }; Forget: { id: string; name: string } }
const Stack = createNativeStackNavigator<Pages>()

export function App() {
  useLinkLife()
  const links = useLinks()
  const theme = useTheme()
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme
  // Not known yet: the Keychain is read in a moment.
  if (!links.loaded) return null
  const colors = { ...base.colors, primary: theme.accent, background: theme.bg, card: theme.bg, text: theme.text, border: theme.hair }
  return (
    <SafeAreaProvider>
      <NavigationContainer theme={{ ...base, colors }}>
        <Stack.Navigator screenOptions={{ headerLargeTitleEnabled: true }}>
          <Stack.Screen name="Home" component={HomeScreen} options={{ title: homeTitle(links) }} />
          <Stack.Screen name="Link" component={LinkScreen} options={{ title: 'Link a computer' }} />
          <Stack.Screen name="Computer" component={ComputerScreen} options={({ route }) => ({ title: computers.get().computers.find(({ id }) => id === route.params.id)?.name ?? '' })} />
          <Stack.Screen name="Forget" component={ForgetScreen} options={sheetOptions(theme)} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  )
}
