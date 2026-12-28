import { useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Image, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { base64Decode } from '../crypto/bytes';
import type { ReceiptAttachment } from '../domain/types';
import { exportBinaryFile } from '../services/files';
import { notify } from './notify';
import { Text } from './Text';
import { type as typography } from './theme';

interface Size { width: number; height: number }

/** The place a picture takes when all of it has to fit. */
export function fitInside(picture: Size, area: Size): Size {
  return {
    width: Math.floor(Math.min(area.width, (area.height * picture.width) / picture.height)),
    height: Math.floor(Math.min(area.height, (area.width * picture.height) / picture.width)),
  };
}

export function isPhotoReceipt(receipt: Pick<ReceiptAttachment, 'mimeType'>): boolean {
  return receipt.mimeType.startsWith('image/');
}

/** Hands the file to the phone, so a PDF opens in a PDF app and a photo can be saved or sent. */
export async function shareReceipt(receipt: ReceiptAttachment): Promise<void> {
  const bytes = base64Decode(receipt.dataBase64);
  if (!bytes || bytes.byteLength === 0) throw new Error('This receipt file is missing or damaged and cannot be opened.');
  await exportBinaryFile(receipt.fileName, bytes, receipt.mimeType);
}

export function ReceiptViewer({ receipt, onClose }: { receipt: ReceiptAttachment; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [broken, setBroken] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [area, setArea] = useState<Size | null>(null);
  const [picture, setPicture] = useState<Size | null>(null);
  // A PNG, GIF or WebP can be black writing on nothing, which this dark screen would swallow.
  const mayBeClear = receipt.mimeType !== 'image/jpeg';
  const uri = `data:${receipt.mimeType};base64,${receipt.dataBase64}`;

  async function share() {
    setSharing(true);
    try {
      await shareReceipt(receipt);
    } catch (error) {
      notify('Could not share the receipt', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setSharing(false);
    }
  }

  // Always dark behind the photo, in light and dark mode, so the receipt itself stands out.
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.screen, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <StatusBar style="light" />
        <View style={styles.header}>
          <Text numberOfLines={1} style={[typography.body, styles.title]}>{receipt.fileName}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close receipt" onPress={onClose} hitSlop={12} style={styles.close}>
            <Text style={styles.closeText}>✕</Text>
          </Pressable>
        </View>
        <View style={styles.photoArea} onLayout={(e) => setArea(e.nativeEvent.layout)}>
          {area && picture ? <View style={[styles.paper, fitInside(picture, area)]} /> : null}
          {broken ? (
            <Text style={[typography.body, styles.message]}>This photo could not be shown. Use Save or share to open it in another app.</Text>
          ) : (
            <Image
              accessibilityLabel={`Receipt photo ${receipt.fileName}`}
              source={{ uri }}
              resizeMode="contain"
              style={styles.photo}
              onLoad={mayBeClear ? () => Image.getSize(uri, (width, height) => setPicture({ width, height }), () => {}) : undefined}
              onError={() => setBroken(true)}
            />
          )}
        </View>
        <View style={styles.footer}>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: sharing }} disabled={sharing} onPress={() => void share()} style={[styles.action, styles.outline, sharing && { opacity: 0.6 }]}>
            <Text style={[typography.body, styles.outlineText]}>{sharing ? 'Opening…' : 'Save or share'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onClose} style={[styles.action, styles.solid]}>
            <Text style={[typography.body, styles.solidText]}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0B0F19', paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  title: { color: '#F8FAFC', flex: 1, fontWeight: '700' },
  close: { padding: 6 },
  closeText: { color: '#F8FAFC', fontSize: 20, fontWeight: '700' },
  photoArea: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  paper: { position: 'absolute', backgroundColor: '#FFFFFF' },
  photo: { width: '100%', height: '100%' },
  message: { color: '#E2E8F0', textAlign: 'center', paddingHorizontal: 24 },
  footer: { flexDirection: 'row', gap: 12, marginTop: 12 },
  // Own colours: the theme's buttons are made for light cards and were hard to read on this dark screen.
  action: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  outline: { borderWidth: 1.5, borderColor: '#CBD5E1' },
  outlineText: { color: '#F8FAFC', fontWeight: '700' },
  solid: { backgroundColor: '#F8FAFC' },
  solidText: { color: '#0B0F19', fontWeight: '700' },
});
