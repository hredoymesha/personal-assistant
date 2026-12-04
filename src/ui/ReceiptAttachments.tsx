import { useState } from 'react';
import { View } from 'react-native';
import { Text } from './Text';
import { notify } from './notify';
import { base64Encode } from '../crypto/bytes';
import type { ReceiptRecordType } from '../domain/types';
import { pickReceiptFile } from '../services/files';
import { useApp } from '../state/AppProvider';
import { Button, ConfirmButton } from './components';
import { type as typography, useTheme } from './theme';

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

export function ReceiptAttachments({ recordType, recordId }: { recordType: ReceiptRecordType; recordId: string }) {
  const { c } = useTheme();
  const { data, addReceipt, deleteReceipt } = useApp();
  const [busy, setBusy] = useState(false);
  const receipts = data.receiptAttachments.filter((receipt) => receipt.recordType === recordType && receipt.recordId === recordId);

  async function attach() {
    if (busy) return;
    setBusy(true);
    try {
      const picked = await pickReceiptFile();
      if (!picked) return;
      if (picked.bytes.byteLength > MAX_RECEIPT_BYTES) throw new Error('Receipt files must be 10 MB or smaller.');
      const error = await addReceipt({
        recordType,
        recordId,
        fileName: picked.name,
        mimeType: picked.mimeType,
        sizeBytes: picked.bytes.byteLength,
        dataBase64: base64Encode(picked.bytes),
      });
      if (error) notify('Receipt not attached', error);
    } catch (error) {
      notify('Receipt not attached', error instanceof Error ? error.message : 'Could not read the selected file.');
    } finally {
      setBusy(false);
    }
  }

  // Kept small: it sits under every expense, wallet and debt, so a full card made lists very long.
  return (
    <View style={{ marginTop: 10, gap: 6 }}>
      {receipts.map((receipt) => (
        <View key={receipt.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Text numberOfLines={1} style={[typography.secondary, { color: c.sub, flex: 1 }]}>Receipt: {receipt.fileName} - {Math.ceil(receipt.sizeBytes / 1024)} KB</Text>
          <ConfirmButton label="Remove" confirmLabel="Tap again to remove" size="compact" onConfirm={() => void deleteReceipt(receipt.id)} />
        </View>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <Button
          kind="secondary"
          label={busy ? 'Reading receipt…' : receipts.length ? 'Attach another receipt' : 'Attach receipt'}
          size="compact"
          disabled={busy}
          onPress={() => void attach()}
        />
        <Text style={[typography.caption, { color: c.sub, flexShrink: 1 }]}>Photo or PDF, up to 10 MB, kept on this device.</Text>
      </View>
    </View>
  );
}
