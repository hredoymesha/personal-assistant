import { Platform } from 'react-native';

export const fontFamily = Platform.select({
  ios: 'Noto Serif Bengali',
  android: 'Noto Serif Bengali',
  web: '"Noto Serif Bengali", Georgia, serif',
  default: 'Noto Serif Bengali',
});
