import { NavigationContainer, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import PhotoboothScreen from './src/screens/PhotoboothScreen';
import SettingsScreen from './src/screens/SettingsScreen';

export type RootStackParamList = {
  Photobooth: undefined;
  Settings: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: '#0a0a0a',
    card: '#0a0a0a',
  },
};

export default function App() {
  return (
    <NavigationContainer theme={theme}>
      <StatusBar style="light" />
      <Stack.Navigator>
        <Stack.Screen
          name="Photobooth"
          component={PhotoboothScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{
            title: 'Settings',
            headerStyle: { backgroundColor: '#0a0a0a' },
            headerTintColor: '#ffffff',
            headerTitleStyle: { color: '#ffffff' },
          }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
