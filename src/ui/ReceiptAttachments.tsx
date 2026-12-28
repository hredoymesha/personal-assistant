import { useState } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';
import { Text } from './Text';
import { notify } from './notify';
import { base64Encode } from '../crypto/bytes';
import type { ReceiptAttachment, ReceiptRecordType } from '../domain/types';
import { pickReceiptFile } from '../services/files';
import { takeReceiptPhoto } from '../services/receiptCamera';
import { isRealPhoto, shrinkReceiptImage } from '../services/receiptImage';
import { useApp } from '../state/AppProvider';
import { Button, ConfirmButton } from './components';
import { isPhotoReceipt, ReceiptViewer, shareReceipt } from './ReceiptViewer';
import { type as typography, useTheme } from './theme';

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

type ReceiptRecord = { recordType: ReceiptRecordType; recordId: string };

function useAttachReceipt({ recordType, recordId }: ReceiptRecord) {
  const { addReceipt } = useApp();
  const [busy, setBusy] = useState<'file' | 'camera' | null>(null);

  async function attach(from: 'file' | 'camera') {
    if (busy) return;
    setBusy(from);
    try {
      const chosen = from === 'camera' ? await takeReceiptPhoto() : await pickReceiptFile();
      if (!chosen) return;
      if (!await isRealPhoto(chosen)) throw new Error('This file is not a photo.');
      const picked = await shrinkReceiptImage(chosen);
      if (picked.bytes.byteLength > MAX_RECEIPT_BYTES) throw new Error('Receipt files must be 10 MB or smaller.');
      // Still HEIC here: this browser could not read it, or it would be a JPEG by now.
      const hidden = Platform.OS === 'web' && picked.mimeType.startsWith('image/hei');
      const error = await addReceipt({
        recordType,
        recordId,
        fileName: picked.name,
        mimeType: picked.mimeType,
        sizeBytes: picked.bytes.byteLength,
        dataBase64: base64Encode(picked.bytes),
      }, hidden ? "Receipt attached. This browser can't show HEIC photos. The phone app can." : undefined);
      if (error) notify('Receipt not attached', error);
    } catch (error) {
      notify('Receipt not attached', error instanceof Error ? error.message : 'Could not read the selected file.');
    } finally {
      setBusy(null);
    }
  }

  return { busy, attach };
}

/** One button for a row of actions: the camera on the phone, a file on the web. */
export function ReceiptButton({ recordType, recordId, name }: ReceiptRecord & { name: string }) {
  const { busy, attach } = useAttachReceipt({ recordType, recordId });
  return (
    <Button
      kind="secondary"
      label="Receipt"
      accessibilityLabel={Platform.OS === 'web' ? `Attach a receipt to ${name}` : `Take a receipt photo for ${name}`}
      size="compact"
      disabled={busy !== null}
      onPress={() => void attach(Platform.OS === 'web' ? 'file' : 'camera')}
    />
  );
}

/** The attach buttons alone, for a row that has other buttons too. */
export function AttachButtons({ recordType, recordId }: ReceiptRecord) {
  const { data } = useApp();
  const { busy, attach } = useAttachReceipt({ recordType, recordId });
  const attached = data.receiptAttachments.some((receipt) => receipt.recordType === recordType && receipt.recordId === recordId);
  return (
    <>
      {Platform.OS === 'web' ? null : (
        <Button
          kind="secondary"
          label={busy === 'camera' ? 'Taking photo…' : 'Take photo'}
          accessibilityLabel="Take a receipt photo with the camera"
          size="compact"
          disabled={busy !== null}
          onPress={() => void attach('camera')}
        />
      )}
      <Button
        kind="secondary"
        label={busy === 'file' ? 'Reading receipt…' : attached ? 'Attach another receipt' : 'Attach receipt'}
        size="compact"
        disabled={busy !== null}
        onPress={() => void attach('file')}
      />
    </>
  );
}

/** `part` shows only the saved files or only the attach buttons, for screens that keep them apart. */
export function ReceiptAttachments({ recordType, recordId, part }: ReceiptRecord & { part?: 'files' | 'attach' }) {
  const { c } = useTheme();
  const { data, deleteReceipt } = useApp();
  const [viewing, setViewing] = useState<ReceiptAttachment | null>(null);
  const { width, fontScale } = useWindowDimensions();
  // On small screens or with large text the file name was cut to a few letters, so it gets its own line.
  const stacked = width / fontScale < 480;
  const receipts = data.receiptAttachments.filter((receipt) => receipt.recordType === recordType && receipt.recordId === recordId);

  function open(receipt: ReceiptAttachment) {
    if (isPhotoReceipt(receipt)) { setViewing(receipt); return; }
    shareReceipt(receipt).catch((error: unknown) => notify('Could not share the receipt', error instanceof Error ? error.message : 'Try again.'));
  }

  if (part === 'files' && !receipts.length) return null;

  // Kept small: it sits under every expense, wallet and debt, so a full card made lists very long.
  return (
    <View style={{ marginTop: 10, gap: 6 }}>
      {part === 'attach' ? null : receipts.map((receipt) => (
        <View key={receipt.id} style={stacked ? { gap: 6 } : { flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={[typography.secondary, { color: c.sub }, !stacked && { flex: 1, minWidth: 0 }]}>Receipt: {receipt.fileName} - {Math.ceil(receipt.sizeBytes / 1024)}&nbsp;KB</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
            <Button kind="secondary" label={isPhotoReceipt(receipt) ? 'View' : 'Share'} accessibilityLabel={`${isPhotoReceipt(receipt) ? 'View' : 'Share'} receipt ${receipt.fileName}`} size="compact" onPress={() => open(receipt)} />
            <ConfirmButton label="Remove" accessibilityLabel={`Remove receipt ${receipt.fileName}`} confirmLabel="Tap again to remove" size="compact" onConfirm={() => void deleteReceipt(receipt.id)} />
          </View>
        </View>
      ))}
      {part === 'files' ? null : <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <AttachButtons recordType={recordType} recordId={recordId} />
      </View>}
      {viewing ? <ReceiptViewer receipt={viewing} onClose={() => setViewing(null)} /> : null}
    </View>
  );
}
