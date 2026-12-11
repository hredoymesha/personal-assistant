import { useState } from 'react';
import { View } from 'react-native';
import { USER_CURRENCIES } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { Button, Chips, Field } from './components';

// Lower-case so it can never equal a stored currency code.
const OTHER = 'other';

/** Built-in currencies, the user's own ones, and "Other" to type a new one. */
export function CurrencyPicker({ label, value, onChange }: { label: string; value: string; onChange: (currency: string) => void }) {
  const app = useApp();
  const custom = app.data.settings.customCurrencies ?? [];
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const known = [...USER_CURRENCIES, ...custom];
  const options = known.includes(value) || !value ? [...known, OTHER] : [...known, value, OTHER];

  async function use() {
    const result = await app.addCustomCurrency(text);
    if (!result.ok) return setError(result.error);
    onChange(result.code);
    setTyping(false);
    setText('');
    setError(null);
  }

  return (
    <View>
      <Chips
        label={label}
        options={options}
        labels={{ [OTHER]: 'Other…' }}
        value={typing ? OTHER : value}
        onChange={(next) => {
          if (next === OTHER) return setTyping(true);
          setTyping(false);
          setError(null);
          onChange(next);
        }}
      />
      {typing ? (
        <View>
          <Field
            label="Currency code or short label - 2 to 8 letters"
            value={text}
            onChangeText={(v) => { setText(v); setError(null); }}
            placeholder="e.g. KWD, NZD, BTC"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={8}
            error={error}
            onSubmitEditing={() => { void use(); }}
          />
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
            <Button label="Use this currency" style={{ flex: 1 }} onPress={() => { void use(); }} />
            <Button kind="secondary" label="Cancel" style={{ flex: 1 }} onPress={() => { setTyping(false); setText(''); setError(null); }} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
