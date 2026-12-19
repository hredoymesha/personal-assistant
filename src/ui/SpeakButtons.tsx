import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Linking, Platform, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { ExpoSpeechRecognitionModule as Speech, useSpeechRecognitionEvent, type AndroidIntentOptions, type ExpoSpeechRecognitionErrorCode } from 'expo-speech-recognition';
import { Text } from './Text';
import { Banner, Button } from './components';
import { useTheme } from './theme';

/** Words the speech service should expect. Only Android 13 and later use them; browsers ignore them. */
const LANGUAGES = [
  { code: 'en-IN', label: 'English', hints: ['taka', 'task', 'add task', 'add a task', 'to do', 'remind me', 'spent', 'rickshaw', 'CNG'] },
  { code: 'bn-BD', label: 'বাংলা', hints: ['টাকা', 'টাস্ক', 'টাস্ক যোগ করো', 'খরচ', 'মনে করিয়ে দিও', 'রিকশা'] },
];
type Language = (typeof LANGUAGES)[number];

const isWeb = Platform.OS === 'web';
const where = isWeb ? 'browser' : 'phone';
const NOTHING_HEARD = 'Nothing was heard. Tap and speak again.';
const NO_SOUND = 'No sound reached the microphone. Check that nothing covers it, then speak again.';
const NO_WORDS = 'Sound reached the microphone, but no words came back. Speak again, a little closer and slower.';
const NO_ANSWER = `The ${where}'s speech service stopped answering. Tap Speak to try again.`;
const FAILED = 'Could not listen. Try again, or type instead.';
const BLOCKED = `The microphone is off for this app. Allow it in your ${where}'s settings.`;
const MESSAGES: Partial<Record<ExpoSpeechRecognitionErrorCode, string>> = {
  'not-allowed': BLOCKED,
  network: 'Could not reach the speech service. Check the internet connection and try again, or type instead.', // also when the service itself stops
  'language-not-supported': `Your ${where} could not listen in this language. Check the internet connection, or type instead.`,
  'service-not-allowed': `Your ${where} has no speech service switched on. You can type instead.`,
};
const PAUSE_MS = 2500;
const LAST_WORD_MS = 800; // the service drops a word that is still on its way when it is told to stop
const STOP_WAIT_MS = 5000;
const END_WAIT_MS = 2000; // after abort, some services never send "end"
const SILENT_SERVICE_MS = 12000; // no event at all from the service for this long means it is stuck
const MAX_LISTEN_MS = 60000;
const NO_WORDS_MS = 8000; // the Bangla service can keep listening to silence without ever ending
const QUIET_DB = 5; // Android sends -2 to 10; a quiet room stays under about 2, a voice reaches 10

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
  const [ready, setReady] = useState(false);
  const [partial, setPartial] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false); // from the tap to the end, the permission question included
  const listening = useRef(false);
  const closing = useRef(false);
  const parts = useRef<string[][]>([]);
  const session = useRef(0); // how many parts were there when the service last started
  const error = useRef<ExpoSpeechRecognitionErrorCode | 'stuck' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const watchdog = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const loudest = useRef<number | null>(null); // null where the service sends no volume, such as a browser
  const latest = useRef<string[] | null>(null); // words shown so far that the service has not settled yet
  const lastWords = useRef(0);

  /** Every event from the service shows it is still alive. Once it is told to end, its own timers take over. */
  function alive() {
    if (closing.current) return;
    clearTimeout(watchdog.current);
    if (listening.current) watchdog.current = setTimeout(giveUp, SILENT_SERVICE_MS);
  }

  function giveUp() {
    if (!listening.current) return;
    closing.current = true;
    if (error.current !== 'aborted') error.current = 'stuck';
    try {
      Speech.abort();
    } catch {
      // a service that has gone away can refuse this too
    }
    clearTimeout(watchdog.current);
    watchdog.current = setTimeout(() => { if (listening.current) ended(); }, END_WAIT_MS);
  }

  useSpeechRecognitionEvent('start', () => {
    if (!listening.current) return;
    alive();
    setReady(true);
  });
  useSpeechRecognitionEvent('volumechange', (e) => {
    if (!listening.current) return;
    alive();
    loudest.current = Math.max(loudest.current ?? e.value, e.value);
    if (!closing.current && Date.now() - lastWords.current > NO_WORDS_MS) stop();
  });
  useSpeechRecognitionEvent('result', (e) => {
    if (!listening.current) return;
    alive();
    const heard = e.results.map((x) => x.transcript);
    if (!heard[0]?.trim()) return;
    lastWords.current = Date.now();
    setPartial([...parts.current, heard].map(([best]) => best.trim()).join(' '));
    latest.current = e.isFinal ? null : heard;
    if (e.isFinal) parts.current.push(heard);
    if (closing.current) return;
    clearTimeout(timer.current);
    if (e.isFinal) timer.current = setTimeout(close, PAUSE_MS);
  });
  useSpeechRecognitionEvent('error', (e) => { if (listening.current && error.current !== 'stuck' && error.current !== 'aborted') error.current = e.error; });
  useSpeechRecognitionEvent('end', () => {
    if (!listening.current) return;
    if (language && !KEEP_LISTENING && !closing.current && !error.current && parts.current.length > session.current && listen(language)) return;
    ended();
  });

  function ended() {
    // Words already on screen are kept when the service ends before it settles them
    if (latest.current) parts.current.push(latest.current);
    finish();
    const code = error.current;
    if (parts.current.length) onHeard(parts.current);
    else if (code === 'stuck') setProblem(NO_ANSWER);
    else if (code !== 'aborted') setProblem(!code || code === 'no-speech' || code === 'speech-timeout' ? nothingHeard() : MESSAGES[code] ?? FAILED);
  }

  function nothingHeard(): string {
    if (loudest.current === null) return NOTHING_HEARD;
    return loudest.current < QUIET_DB ? NO_SOUND : NO_WORDS;
  }

  function listen({ code, hints }: Language): boolean {
    session.current = parts.current.length;
    latest.current = null;
    lastWords.current = Date.now();
    try {
      Speech.start({
        lang: code, interimResults: true, maxAlternatives: 5, contextualStrings: hints,
        androidRecognitionServicePackage: googleService(), androidIntentOptions: KEEP_LISTENING,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 300 },
      });
      alive();
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    closing.current = true;
    Speech.abort();
    clearTimeout(watchdog.current);
    watchdog.current = setTimeout(() => { if (listening.current) ended(); }, END_WAIT_MS);
  }

  function finish() {
    busy.current = false;
    listening.current = false;
    clearTimeout(timer.current);
    clearTimeout(watchdog.current);
    clearTimeout(limit.current);
    setLanguage(null);
    setStopping(false);
    setReady(false);
  }

  const cancel = useCallback(() => {
    if (!listening.current) return;
    parts.current = [];
    latest.current = null;
    closing.current = true;
    error.current = 'aborted';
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
    latest.current = null;
    loudest.current = null;
    error.current = null;
    closing.current = false;
    setProblem(null);
    setPartial('');
    setLanguage(next);
    Keyboard.dismiss();
    try {
      if (!(await canUseMicrophone())) { finish(); setProblem(BLOCKED); return; }
      listening.current = true;
      if (listen(next)) {
        limit.current = setTimeout(() => { if (listening.current && !closing.current) stop(); }, MAX_LISTEN_MS);
        return;
      }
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
      timer.current = setTimeout(() => {
        Speech.abort();
        timer.current = setTimeout(() => { if (listening.current) ended(); }, END_WAIT_MS);
      }, STOP_WAIT_MS);
    }, LAST_WORD_MS);
  }

  return (
    <View style={{ marginTop: 8 }}>
      {language ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text accessibilityLiveRegion="polite" style={{ color: c.primary, fontSize: 15, fontWeight: '700' }}>
              {stopping ? 'Reading…' : ready ? `Speak now - listening in ${language.label}` : 'Getting ready…'}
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
