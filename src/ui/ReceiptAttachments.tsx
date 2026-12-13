import { useState } from 'react';
import { View } from 'react-native';
import { Text } from './Text';
import { notify } from './notify';
import { base64Encode } from '../crypto/bytes';
import type { ReceiptAttachment, ReceiptRecordType } from '../domain/types';
import { pickReceiptFile } from '../services/files';
import { shrinkReceiptImage } from '../services/receiptImage';
import { useApp } from '../state/AppProvider';
import { Button, ConfirmButton } from './components';
import { isPhotoReceipt, ReceiptViewer, shareReceipt } from './ReceiptViewer';
import { type as typography, useTheme } from './theme';

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

export function ReceiptAttachments({ recordType, recordId }: { recordType: ReceiptRecordType; recordId: string }) {
  const { c } = useTheme();
  const { data, addReceipt, deleteReceipt } = useApp();
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState<ReceiptAttachment | null>(null);
  const receipts = data.receiptAttachments.filter((receipt) => receipt.recordType === recordType && receipt.recordId === recordId);

  async function attach() {
    if (busy) return;
    setBusy(true);
    try {
      const chosen = await pickReceiptFile();
      if (!chosen) return;
      const picked = await shrinkReceiptImage(chosen);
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

  function open(receipt: ReceiptAttachment) {
    if (isPhotoReceipt(receipt)) { setViewing(receipt); return; }
    shareReceipt(receipt).catch((error: unknown) => notify('Could not share the receipt', error instanceof Error ? error.message : 'Try again.'));
  }

  // Kept small: it sits under every expense, wallet and debt, so a full card made lists very long.
  return (
    <View style={{ marginTop: 10, gap: 6 }}>
      {receipts.map((receipt) => (
        <View key={receipt.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Text numberOfLines={1} style={[typography.secondary, { color: c.sub, flex: 1 }]}>Receipt: {receipt.fileName} - {Math.ceil(receipt.sizeBytes / 1024)} KB</Text>
          <Button kind="secondary" label={isPhotoReceipt(receipt) ? 'View' : 'Share'} accessibilityLabel={`${isPhotoReceipt(receipt) ? 'View' : 'Share'} receipt ${receipt.fileName}`} size="compact" onPress={() => open(receipt)} />
          <ConfirmButton label="Remove" accessibilityLabel={`Remove receipt ${receipt.fileName}`} confirmLabel="Tap again to remove" size="compact" onConfirm={() => void deleteReceipt(receipt.id)} />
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
        <Text style={[typography.caption, { color: c.sub, flexShrink: 1 }]}>Photo or PDF, kept on this device. Big photos are made smaller.</Text>
      </View>
      {viewing ? <ReceiptViewer receipt={viewing} onClose={() => setViewing(null)} /> : null}
    </View>
  );
}
