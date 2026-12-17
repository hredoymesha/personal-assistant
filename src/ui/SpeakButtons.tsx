import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Linking, Platform, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { ExpoSpeechRecognitionModule as Speech, useSpeechRecognitionEvent, type AndroidIntentOptions, type ExpoSpeechRecognitionErrorCode } from 'expo-speech-recognition';
import { Text } from './Text';
import { Banner, Button } from './components';
import { useTheme } from './theme';

const LANGUAGES = [{ code: 'en-IN', label: 'English' }, { code: 'bn-BD', label: 'বাংলা' }];
type Language = (typeof LANGUAGES)[number];

const isWeb = Platform.OS === 'web';
const where = isWeb ? 'browser' : 'phone';
const NOTHING_HEARD = 'Nothing was heard. Tap and speak again.';
const FAILED = 'Could not listen. Try again, or type instead.';
const BLOCKED = `The microphone is off for this app. Allow it in your ${where}'s settings.`;
const MESSAGES: Partial<Record<ExpoSpeechRecognitionErrorCode, string>> = {
  'not-allowed': BLOCKED,
  'no-speech': NOTHING_HEARD,
  'speech-timeout': NOTHING_HEARD,
  network: 'Speaking needs internet. Check the connection, or type instead.',
  'language-not-supported': `Your ${where} could not listen in this language. Check the internet connection, or type instead.`,
  'service-not-allowed': `Your ${where} has no speech service switched on. You can type instead.`,
};
const PAUSE_MS = 2500;
const LAST_WORD_MS = 800; // the service drops a word that is still on its way when it is told to stop
const STOP_WAIT_MS = 5000;

/** A speech service ends at the first pause in a sentence. Newer Android can send the words in parts instead; elsewhere it is started again. */
const KEEP_LISTENING: Partial<AndroidIntentOptions> | undefined = Platform.OS === 'android' && Platform.Version >= 33 ? {
  EXTRA_SEGMENTED_SESSION: 'android.speech.extras.SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS',
  EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 5000,
  EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 5000,
} : undefined;

/** Some phones use their own speech service by default, and it may not know Bangla. */
function googleService(): string | undefined {
  if (isWeb || Speech.getDefaultRecognitionService().packageName.startsWith('com.google.')) return undefined;
  const all = Speech.getSpeechRecognitionServices();
  return ['com.google.android.tts', 'com.google.android.googlequicksearchbox'].find((x) => all.includes(x));
}

/** The permission question pauses the app, so it is asked only when needed. */
async function canUseMicrophone(): Promise<boolean> {
  return isWeb || (await Speech.getMicrophonePermissionsAsync()).granted || (await Speech.requestMicrophonePermissionsAsync()).granted;
}

export const canSpeak = () => Speech.isRecognitionAvailable();

export function SpeakButtons({ onHeard }: { onHeard: (parts: string[][]) => void }) {
  const { c } = useTheme();
  const [language, setLanguage] = useState<Language | null>(null);
  const [stopping, setStopping] = useState(false);
  const [partial, setPartial] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false); // from the tap to the end, the permission question included
  const listening = useRef(false);
  const closing = useRef(false);
  const parts = useRef<string[][]>([]);
  const session = useRef(0); // how many parts were there when the service last started
  const error = useRef<ExpoSpeechRecognitionErrorCode | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useSpeechRecognitionEvent('result', (e) => {
    if (!listening.current) return;
    const heard = e.results.map((x) => x.transcript);
    if (!heard[0]?.trim()) return;
    setPartial([...parts.current, heard].map(([best]) => best.trim()).join(' '));
    if (e.isFinal) parts.current.push(heard);
    if (closing.current) return;
    clearTimeout(timer.current);
    if (e.isFinal) timer.current = setTimeout(close, PAUSE_MS);
  });
  useSpeechRecognitionEvent('error', (e) => { if (listening.current) error.current = e.error; });
  useSpeechRecognitionEvent('end', () => {
    if (!listening.current) return;
    if (language && !KEEP_LISTENING && !closing.current && !error.current && parts.current.length > session.current && listen(language)) return;
    finish();
    if (parts.current.length) onHeard(parts.current);
    else if (error.current !== 'aborted') setProblem(error.current ? MESSAGES[error.current] ?? FAILED : NOTHING_HEARD);
  });

  function listen({ code }: Language): boolean {
    session.current = parts.current.length;
    try {
      Speech.start({
        lang: code, interimResults: true, maxAlternatives: 5,
        androidRecognitionServicePackage: googleService(), androidIntentOptions: KEEP_LISTENING,
      });
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    closing.current = true;
    Speech.abort();
  }

  function finish() {
    busy.current = false;
    listening.current = false;
    clearTimeout(timer.current);
    setLanguage(null);
    setStopping(false);
  }

  const cancel = useCallback(() => {
    if (!listening.current) return;
    parts.current = [];
    closing.current = true;
    Speech.abort();
  }, []);
  useFocusEffect(useCallback(() => cancel, [cancel]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'background') cancel(); });
    return () => subscription.remove();
  }, [cancel]);

  async function start(next: Language) {
    if (busy.current) return;
    busy.current = true;
    parts.current = [];
    error.current = null;
    closing.current = false;
    setProblem(null);
    setPartial('');
    setLanguage(next);
    Keyboard.dismiss();
    try {
      if (!(await canUseMicrophone())) { finish(); setProblem(BLOCKED); return; }
      listening.current = true;
      if (listen(next)) return;
    } catch {
      // the same message as below
    }
    finish();
    setProblem(FAILED);
  }

  function stop() {
    setStopping(true);
    closing.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      Speech.stop();
      timer.current = setTimeout(() => Speech.abort(), STOP_WAIT_MS);
    }, LAST_WORD_MS);
  }

  return (
    <View style={{ marginTop: 8 }}>
      {language ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text accessibilityLiveRegion="polite" style={{ color: c.primary, fontSize: 15, fontWeight: '700' }}>
              {stopping ? 'Reading…' : `Listening in ${language.label}…`}
            </Text>
            {partial ? <Text style={{ color: c.text, fontSize: 15 }}>{partial}</Text> : null}
          </View>
          <Button kind="secondary" label="Stop" accessibilityLabel="Stop listening" disabled={stopping} onPress={stop} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {LANGUAGES.map((x) => <Button key={x.code} kind="secondary" label={`Speak ${x.label}`} onPress={() => start(x)} style={{ flex: 1 }} />)}
        </View>
      )}
      {problem ? (
        <View style={{ marginTop: 8, gap: 8 }}>
          <Banner tone="warn" text={problem} />
          {problem === BLOCKED && !isWeb ? <Button kind="secondary" label="Open settings" onPress={() => Linking.openSettings().catch(() => {})} /> : null}
        </View>
      ) : null}
    </View>
  );
}
