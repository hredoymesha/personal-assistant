import { useState } from 'react';
import * as Location from 'expo-location';
import * as Linking from 'expo-linking';
import { Alert, Platform, Share, View } from 'react-native';
import { Text } from './Text';
import { confirmAction, notify } from './notify';
import { Button, Card, Chips, ExpandableSection, Field } from './components';
import { type as typography, useTheme } from './theme';
import { EMERGENCY_PRESETS, emergencyNumber, isValidEmergencyNumber } from '../domain/emergency';
import { useApp } from '../state/AppProvider';

function showMessage(title: string, message: string): void {
  notify(title, message);
}

async function callEmergencyServices(number: string): Promise<void> {
  try {
    await Linking.openURL(`tel:${number}`);
  } catch {
    showMessage('Call unavailable', `This device could not open the phone app for ${number}.`);
  }
}

async function shareCurrentLocation(): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      showMessage('Location sharing', 'Location sharing is available in the phone app, not in the web preview.');
      return;
    }

    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== Location.PermissionStatus.GRANTED) {
      showMessage('Location permission needed', 'Personal Assistant cannot read or share your location without your permission.');
      return;
    }

    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const { latitude, longitude } = position.coords;
    const mapUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
    await Share.share({
      title: 'My current location',
      message: `My current location: ${mapUrl}`,
    });
  } catch {
    showMessage('Location unavailable', 'Personal Assistant could not read or share the current location. No location was saved.');
  }
}

export function EmergencySOSButton() {
  const number = emergencyNumber(useApp().data.settings);
  const { c } = useTheme();
  return (
    <Button
      kind="danger"
      size="compact"
      label={`Call ${number}`}
      accessibilityLabel={`Call ${number}`}
      onPress={() => Platform.OS === 'web'
        ? confirmAction('Emergency SOS', `Open your phone app to call ${number}?`, `Call ${number}`, () => { void callEmergencyServices(number); })
        : Alert.alert('Emergency SOS', `Call ${number}, or send your location to someone you choose. ${number} does not receive your location from this app.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: `Call ${number}`, onPress: () => { void callEmergencyServices(number); } },
          { text: 'Send my location to someone', onPress: () => { void shareCurrentLocation(); } },
        ])}
      style={{ borderColor: c.danger, minWidth: 88 }}
    />
  );
}

export function EmergencySOSPanel() {
  return (
    <ExpandableSection title="Emergency SOS">
      <EmergencySOSContent />
    </ExpandableSection>
  );
}

function EmergencySOSContent() {
  const number = emergencyNumber(useApp().data.settings);
  const { c } = useTheme();
  return (
    <Card style={{ borderColor: c.danger, gap: 12 }}>
      <Text style={[typography.secondary, { color: c.sub }]}>
        Call {number} to reach emergency services. &quot;Send my location to someone&quot; opens the share menu so you can send a map link to a person you choose, for example family. {number} does not receive it, and the app does not save it.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button kind="danger" label={`Call ${number}`} onPress={() => { void callEmergencyServices(number); }} />
        <Button kind="secondary" label="Send my location to someone" onPress={() => { void shareCurrentLocation(); }} />
      </View>
    </Card>
  );
}

export function EmergencyNumberSettings() {
  const app = useApp();
  const { c } = useTheme();
  const number = emergencyNumber(app.data.settings);
  const [custom, setCustom] = useState('');
  const presets = EMERGENCY_PRESETS.map((preset) => preset.number);
  const isPreset = (presets as readonly string[]).includes(number);
  const customError = custom === '' || isValidEmergencyNumber(custom) ? null : 'Use digits only, for example 999 or 112.';

  return (
    <Card>
      <Text style={[typography.body, { color: c.sub, marginBottom: 12 }]}>
        The SOS button calls this number. Pick the emergency number for the country you are in.
      </Text>
      <Chips
        label="Emergency number"
        options={presets}
        labels={Object.fromEntries(EMERGENCY_PRESETS.map((preset) => [preset.number, `${preset.number} - ${preset.places}`]))}
        value={isPreset ? number : ('' as (typeof presets)[number])}
        onChange={(next) => app.setSettings({ emergencyNumber: next })}
      />
      {!isPreset ? <Text style={[typography.secondary, { color: c.text, marginBottom: 12 }]}>Now calling {number}.</Text> : null}
      <Field label="Other number" value={custom} onChangeText={setCustom} error={customError} keyboardType="phone-pad" maxLength={16} placeholder="For example 100" />
      <Button
        kind="secondary"
        label="Use this number"
        disabled={!isValidEmergencyNumber(custom)}
        onPress={() => { app.setSettings({ emergencyNumber: custom }); setCustom(''); }}
      />
    </Card>
  );
}
