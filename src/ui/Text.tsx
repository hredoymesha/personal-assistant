import type { ComponentProps } from 'react';
import { Text as NativeText, TextInput as NativeTextInput } from 'react-native';
import { fontFamily } from './font';

// React 19 ignores defaultProps on these components, so the app font has to be passed on every
// render. Import Text and TextInput from here, never from react-native.
export function Text({ style, ...props }: ComponentProps<typeof NativeText>) {
  return <NativeText {...props} style={[{ fontFamily }, style]} />;
}

export function TextInput({ style, ...props }: ComponentProps<typeof NativeTextInput>) {
  return <NativeTextInput {...props} style={[{ fontFamily }, style]} />;
}
