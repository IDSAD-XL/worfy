import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useColorScheme } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { sheetOptions } from './kit/sheet'
import { useTheme } from './kit/theme'
import { useComputer, useConnection } from './link/use-computer'
import { AboutScreen, ComputerScreen } from './screens/computer'
import { LinkScreen } from './screens/link'

/** The pages and what each is opened with. */
export type Pages = { Link: undefined; Computer: undefined; About: undefined }
const Stack = createNativeStackNavigator<Pages>()

export function App() {
  useConnection()
  const { paired } = useComputer()
  const theme = useTheme()
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme
  // Not known yet: the Keychain is read in a moment.
  if (paired === undefined) return null
  const colors = { ...base.colors, primary: theme.accent, background: theme.bg, card: theme.bg, text: theme.text, border: theme.hair }
  return (
    <SafeAreaProvider>
      <NavigationContainer theme={{ ...base, colors }}>
        <Stack.Navigator screenOptions={{ headerLargeTitleEnabled: true }}>
          {paired === null ? (
            <Stack.Screen name="Link" component={LinkScreen} options={{ title: 'Link your computer' }} />
          ) : (
            <>
              <Stack.Screen name="Computer" component={ComputerScreen} options={{ title: 'worfy' }} />
              <Stack.Screen name="About" component={AboutScreen} options={sheetOptions(theme)} />
            </>
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  )
}
