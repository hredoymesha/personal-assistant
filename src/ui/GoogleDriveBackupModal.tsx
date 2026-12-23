/**
 * Settings panel for Google Drive backup: connect, back up now, list backups, restore through
 * the usual preview-and-confirm flow, delete a cloud copy, and the automatic backup switch.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import * as AuthSession from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import type { AppData } from '../domain/types';
import { DEFAULT_KDF_TIMEOUT_MS, MIN_PASSPHRASE_CHARS, passphraseLength } from '../crypto/backup';
import { createEncryptedBackup } from '../storage/backup';
import { phoneOpen, phoneSeal } from '../services/phoneCipher';
import { systemRandom } from '../services/random';
import {
  isDriveConfigured,
  getDriveConfig,
  isDriveFeatureEnabled,
  getRetentionCopy,
  getEffectiveScopes,
} from '../services/driveConfig';
import {
  clearTokens,
  getStoredTokens,
  getValidAccessToken,
  exchangeCodeForTokens,
  signOutGoogle,
  saveTokens,
  parseAuthorizationParameters,
  redirectParams,
  requestGoogleIdentityToken,
} from '../services/googleAuth';
import {
  DriveBackupFile,
  findOrCreateBackupFolder,
  reserveFileId,
  uploadEncryptedBackupFile,
  listBackupFiles,
  downloadBackupFile,
  deleteCloudBackupFile,
  enforceRetentionPolicy,
  DriveError,
} from '../services/googleDrive';
import {
  backsUpByItself,
  backUpByTap,
  backUpIfDue,
  recordBackupStatus,
  setAutoBackupConfig,
  AUTO_BACKUP_DISCLOSURE_TEXT,
  DAILY_BACKUP_DISCLOSURE_TEXT,
} from '../services/autoBackup';
import { useBackupStatus, useNewestData } from './AutoBackup';
import { Banner, Button, Card, Field, Loading, ProgressBar } from './components';
import { space, type, useTheme } from './theme';

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_DISCOVERY: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
};

const AUTO_BACKUP_NAME = backsUpByItself ? 'Automatic backup' : 'Daily backup';
const UNREACHABLE_MESSAGE = 'Could not reach Google Drive. Check the internet and try again.';

/** A failed connection arrives with the phone's own technical text. */
function driveErrorText(err: unknown, fallback: string): string {
  if (err instanceof DriveError && err.kind === 'network_error') return UNREACHABLE_MESSAGE;
  return err instanceof Error ? err.message : fallback;
}

/** Offline keeps the sign-in; only a refused one is gone. */
async function driveToken(): Promise<string> {
  const token = await getValidAccessToken();
  if (token) return token;
  throw (await getStoredTokens())
    ? new DriveError(UNREACHABLE_MESSAGE, 'network_error')
    : new DriveError('Google Drive sign-in expired. Connect it again.', 'auth_expired');
}

function backupDate(file: DriveBackupFile): string {
  return file.createdTime ? new Date(file.createdTime).toLocaleString() : 'Unknown date';
}

export interface GoogleDriveBackupProps {
  data: AppData;
  today: string;
  /** Another backup was picked, so one that was waiting to be confirmed must go. */
  onRestoreStarted: () => void;
  onRestoreRequested: (backupData: AppData) => void;
}

export function GoogleDriveBackupSection({
  data,
  today: _today,
  onRestoreStarted,
  onRestoreRequested,
}: GoogleDriveBackupProps) {
  const { c } = useTheme();


  const [message, setMessage] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  // Auth & Connection state
  const [isConnected, setIsConnected] = useState(false);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [signingIn, setSigningIn] = useState(false);

  // Cloud files & listing; null until Google has answered
  const [cloudFiles, setCloudFiles] = useState<DriveBackupFile[] | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);

  // "Back up now" modal state
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [uploadPassphrase, setUploadPassphrase] = useState('');
  const [uploadPassphraseConfirm, setUploadPassphraseConfirm] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Auto-backup configuration
  const backupStatus = useBackupStatus();
  const [showAutoBackupPassForm, setShowAutoBackupPassForm] = useState(false);
  const [autoBackupPassInput, setAutoBackupPassInput] = useState('');
  const [autoBackupPassConfirm, setAutoBackupPassConfirm] = useState('');
  const [autoBackupError, setAutoBackupError] = useState<string | null>(null);
  const [autoBackupSaving, setAutoBackupSaving] = useState(false);
  const newestData = useNewestData();

  // Delete cloud file confirmation
  const [fileToDelete, setFileToDelete] = useState<DriveBackupFile | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  // Restore action
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [fileToRestoreText, setFileToRestoreText] = useState<string | null>(null);
  const [fileToRestoreDate, setFileToRestoreDate] = useState('');
  // Counts taps on Restore: only the last one may open
  const restoreTurn = useRef(0);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreUnlocking, setRestoreUnlocking] = useState(false);

  const enabled = isDriveFeatureEnabled();
  const configured = isDriveConfigured();
  const driveConfig = getDriveConfig();
  const redirectUri = AuthSession.makeRedirectUri({ native: driveConfig.redirectUri });
  const [request, , promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: driveConfig.clientId || 'unconfigured',
      redirectUri,
      responseType: AuthSession.ResponseType.Code,
      scopes: [getDriveConfig().enableFullDriveScope
        ? 'https://www.googleapis.com/auth/drive'
        : 'https://www.googleapis.com/auth/drive.file'],
      usePKCE: true,
    },
    GOOGLE_DISCOVERY,
  );

  /** A sign-in Google refuses is dropped, so Connect comes back. True if that was the problem. */
  const dropRefusedSignIn = useCallback(async (err: unknown): Promise<boolean> => {
    if (!(err instanceof DriveError) || err.kind !== 'auth_expired') return false;
    await clearTokens();
    setIsConnected(false);
    setCloudFiles(null);
    setFileToDelete(null);
    setMessage({ tone: 'danger', text: err.message });
    return true;
  }, []);

  // Load auth and backup status (skipped if feature flag disabled)
  useEffect(() => {
    let alive = true;
    async function loadInitial() {
      if (!enabled) {
        if (alive) {
          setLoadingAuth(false);
        }
        return;
      }
      try {
        const tokens = await getStoredTokens();
        if (!alive) return;
        setIsConnected(tokens !== null);

        if (tokens !== null && configured) {
          const token = await driveToken();
          if (alive) {
            const config = getDriveConfig();
            const folderId = await findOrCreateBackupFolder(token, config.folderName);
            const files = await listBackupFiles(token, folderId);
            if (alive) setCloudFiles(files);
          }
        }
      } catch (err) {
        if (alive) await dropRefusedSignIn(err);
      } finally {
        if (alive) {
          setLoadingAuth(false);
        }
      }
    }
    void loadInitial();
    return () => { alive = false; };
  }, [configured, enabled, dropRefusedSignIn]);

  // Fetch file list when connected
  const refreshCloudFiles = async () => {
    setLoadingFiles(true);
    setMessage((m) => (m?.tone === 'danger' ? null : m));
    try {
      const token = await driveToken();
      const config = getDriveConfig();
      const folderId = await findOrCreateBackupFolder(token, config.folderName);
      const files = await listBackupFiles(token, folderId);
      setCloudFiles(files);
    } catch (err) {
      if (await dropRefusedSignIn(err)) return;
      setMessage({
        tone: 'danger',
        text: driveErrorText(err, 'Could not list Google Drive backups'),
      });
    } finally {
      setLoadingFiles(false);
    }
  };

  const handleSignIn = async () => {
    if (!configured) {
      setMessage({ tone: 'danger', text: 'Google Drive is not configured yet. Add the OAuth client ID first.' });
      return;
    }

    setSigningIn(true);
    setMessage(null);
    try {
      if (Platform.OS === 'web') {
        const scope = getEffectiveScopes(driveConfig).join(' ');
        const tokens = await requestGoogleIdentityToken(driveConfig.clientId, scope);
        await saveTokens(tokens);
        setIsConnected(true);
        setMessage({ tone: 'info', text: 'Connected to Google Drive.' });
        await refreshCloudFiles();
        return;
      }
      if (!request?.codeVerifier) {
        throw new Error('Google sign-in is not ready yet. Please try again.');
      }
      // On some Android phones the browser closes before it reports the redirect, but the
      // link still reaches the app. Keep it so the sign-in can finish either way.
      let returnedUrl: string | null = null;
      const subscription = Linking.addEventListener('url', ({ url }) => {
        if (url.includes('oauthredirect')) returnedUrl = url;
      });
      let params: Record<string, string> | null = null;
      try {
        const result = await promptAsync();
        if (result.type === 'success') params = result.params;
        else if (returnedUrl) params = redirectParams(returnedUrl);
      } finally {
        subscription.remove();
      }
      if (!params) {
        throw new Error('Google sign-in was cancelled before authorization completed.');
      }

      const { code } = parseAuthorizationParameters(params, request.state);
      const config = { ...driveConfig, redirectUri: request.redirectUri };
      const tokens = await exchangeCodeForTokens(code, request.codeVerifier, config);
      await saveTokens(tokens);
      setIsConnected(true);
      setMessage({ tone: 'info', text: 'Connected to Google Drive.' });
      // Before the backup, so the two never create the folder at the same time
      await refreshCloudFiles();
      if (backupStatus.enabled) {
        await recordBackupStatus({ retryAfter: null });
        void startAutoBackup();
      }
    } catch (err) {
      setMessage({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Could not connect to Google Drive.',
      });
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    const autoWasOn = backupStatus.enabled;
    if (autoWasOn) await setAutoBackupConfig(false);
    await signOutGoogle();
    setIsConnected(false);
    setCloudFiles(null);
    setMessage({ tone: 'info', text: `Disconnected from Google Drive.${autoWasOn ? ` ${AUTO_BACKUP_NAME} is off.` : ''}` });
  };

  const startAutoBackup = async () => {
    const run = backsUpByItself ? backUpIfDue(data) : backUpByTap(newestData);
    const result = await run.catch(() => null);
    if (result?.status === 'success') void refreshCloudFiles();
  };

  // Perform "Back up to Drive now"
  const handleBackUpNow = async () => {
    if (uploadPassphrase.length < MIN_PASSPHRASE_CHARS) {
      return setUploadError(`Passphrase must be at least ${MIN_PASSPHRASE_CHARS} characters.`);
    }
    if (uploadPassphrase !== uploadPassphraseConfirm) {
      return setUploadError('Passphrases do not match.');
    }

    setUploadBusy(true);
    setUploadError(null);
    setUploadProgress(0);

    try {
      // Asked first, so being offline is noticed before the slow encryption
      await driveToken();

      // Local encryption
      const encryptedText = await createEncryptedBackup(data, uploadPassphrase, {
        ...phoneSeal,
        random: systemRandom,
        onProgress: setUploadProgress,
      });

      // Upload to Drive; the sign-in may have run out meanwhile
      const token = await driveToken();
      const config = getDriveConfig();
      const folderId = await findOrCreateBackupFolder(token, config.folderName);
      const nowIso = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `personal-assistant-backup-${nowIso}.json`;

      const fileId = await reserveFileId(token);
      await uploadEncryptedBackupFile(
        token, filename, encryptedText, folderId, undefined, undefined, undefined, undefined, undefined, fileId,
      );
      try {
        await enforceRetentionPolicy(token, folderId, 5, undefined, undefined, undefined, null);
      } catch {
        // Retention enforcement failure does not invalidate the successful upload
      }

      setShowUploadForm(false);
      setUploadPassphrase('');
      setUploadPassphraseConfirm('');
      setMessage({ tone: 'info', text: 'Encrypted backup uploaded to Google Drive successfully.' });
      void refreshCloudFiles();
    } catch (err) {
      if (await dropRefusedSignIn(err)) return;
      setUploadError(driveErrorText(err, 'Could not upload backup to Google Drive.'));
    } finally {
      setUploadBusy(false);
    }
  };

  const closeAutoBackupForm = () => {
    setShowAutoBackupPassForm(false);
    setAutoBackupPassInput('');
    setAutoBackupPassConfirm('');
    setAutoBackupError(null);
  };

  // Toggle automated backup
  const handleToggleAutoBackup = async () => {
    if (backupStatus.enabled) {
      await setAutoBackupConfig(false);
      setMessage({ tone: 'info', text: backsUpByItself ? 'Automatic backup is off. The passphrase was removed from this phone.' : 'Daily backup is off.' });
    } else {
      // Need passphrase to turn ON
      setShowAutoBackupPassForm(true);
    }
  };

  const handleConfirmAutoBackupEnable = async () => {
    if (passphraseLength(autoBackupPassInput) < MIN_PASSPHRASE_CHARS) {
      return setAutoBackupError(`Passphrase must be at least ${MIN_PASSPHRASE_CHARS} characters.`);
    }
    if (autoBackupPassInput !== autoBackupPassConfirm) {
      return setAutoBackupError('Passphrases do not match.');
    }
    setAutoBackupSaving(true);
    try {
      await setAutoBackupConfig(true, autoBackupPassInput);
      closeAutoBackupForm();
      setMessage({
        tone: 'info',
        text: backsUpByItself
          ? 'Automatic backup is on. It runs at most once a day, when you open the app.'
          : 'Daily backup is on.',
      });
      // In a browser an expired sign-in waits for the tap on Home
      if (backsUpByItself || (await getValidAccessToken())) void startAutoBackup();
    } catch (err) {
      setAutoBackupError(err instanceof Error ? err.message : `Could not turn on ${AUTO_BACKUP_NAME.toLowerCase()}.`);
    } finally {
      setAutoBackupSaving(false);
    }
  };

  // Download & start restore
  const handleStartRestore = async (file: DriveBackupFile) => {
    const turn = ++restoreTurn.current;
    onRestoreStarted();
    setDownloadingFileId(file.id);
    setFileToRestoreText(null);
    setRestorePassphrase('');
    setRestoreError(null);
    try {
      const content = await downloadBackupFile(await driveToken(), file.id);
      if (turn !== restoreTurn.current) return;
      setFileToRestoreText(content);
      setFileToRestoreDate(backupDate(file));
    } catch (err) {
      if (await dropRefusedSignIn(err) || turn !== restoreTurn.current) return;
      setMessage({
        tone: 'danger',
        text: driveErrorText(err, 'Could not download backup from Drive.'),
      });
    } finally {
      if (turn === restoreTurn.current) setDownloadingFileId(null);
    }
  };

  // Unlock downloaded file using unlockEncryptedBackup
  const handleUnlockAndPreview = async () => {
    if (!fileToRestoreText) return;
    const turn = restoreTurn.current;
    setRestoreUnlocking(true);
    setRestoreError(null);
    try {
      const { unlockEncryptedBackup } = await import('../storage/backup');
      const res = await unlockEncryptedBackup(fileToRestoreText, restorePassphrase, phoneOpen);
      if (turn !== restoreTurn.current) return;
      if (!res.ok) {
        setRestoreError(res.message);
        return;
      }
      // Pass unlocked AppData to the caller's preview engine
      setFileToRestoreText(null);
      setRestorePassphrase('');
      onRestoreRequested(res.data);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Failed to decrypt backup.');
    } finally {
      setRestoreUnlocking(false);
    }
  };

  // Confirm cloud backup delete
  const handleConfirmDeleteCloudFile = async () => {
    if (!fileToDelete) return;
    setDeletingFile(true);
    try {
      await deleteCloudBackupFile(await driveToken(), fileToDelete.id);
      setMessage({ tone: 'info', text: `Deleted "${fileToDelete.name}" from Google Drive.` });
      setFileToDelete(null);
      void refreshCloudFiles();
    } catch (err) {
      if (await dropRefusedSignIn(err)) return;
      setMessage({
        tone: 'danger',
        text: driveErrorText(err, 'Could not delete backup from Google Drive.'),
      });
    } finally {
      setDeletingFile(false);
    }
  };

  if (!enabled) {
    return null;
  }

  if (loadingAuth) {
    return <Card><Loading /></Card>;
  }

  const autoBackupCard = (
    <>
      <View style={[st.subCard, { borderColor: c.border, marginTop: 12 }]}>
        <View style={st.rowBetween}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={[type.cardTitle, { color: c.text }]}>{backsUpByItself ? 'Automated' : 'Daily'} Cloud Backup</Text>
            <Text style={[type.caption, { color: c.sub, marginTop: 2 }]}>
              {backupStatus.enabled ? 'On' : 'Off'}
            </Text>
          </View>
          <Button
            kind={backupStatus.enabled ? 'danger' : 'secondary'}
            label={backupStatus.enabled ? 'Turn OFF' : 'Turn ON'}
            onPress={handleToggleAutoBackup}
          />
        </View>

        {showAutoBackupPassForm ? (
          <View style={{ marginTop: 8 }}>
            <Banner
              tone="warn"
              text={backsUpByItself
                ? 'The passphrase is kept safely on this phone so backups run by themselves. Write it down too: without it nobody can open them.'
                : 'Write the passphrase down. It is not kept here, and without it nobody can open the backups.'}
            />
            <Field
              label={`Backup passphrase - minimum ${MIN_PASSPHRASE_CHARS} chars`}
              value={autoBackupPassInput}
              onChangeText={setAutoBackupPassInput}
              secureTextEntry
            />
            <Field
              label="Confirm passphrase"
              value={autoBackupPassConfirm}
              onChangeText={setAutoBackupPassConfirm}
              secureTextEntry
            />
            {autoBackupError ? <Text style={[type.secondary, { color: c.danger, marginBottom: 8 }]}>{autoBackupError}</Text> : null}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <Button label={autoBackupSaving ? 'Saving…' : 'Save & Enable'} disabled={autoBackupSaving} onPress={handleConfirmAutoBackupEnable} style={{ flex: 1 }} />
              <Button kind="secondary" label="Cancel" disabled={autoBackupSaving} onPress={closeAutoBackupForm} style={{ flex: 1 }} />
            </View>
          </View>
        ) : null}

        <Text style={[type.caption, { color: c.sub, marginTop: 8 }]}>
          • {backsUpByItself ? AUTO_BACKUP_DISCLOSURE_TEXT : DAILY_BACKUP_DISCLOSURE_TEXT}
        </Text>
      </View>

      <View style={{ marginTop: 8, paddingHorizontal: 4 }}>
        <Text style={[type.caption, { color: c.sub }]}>
          Last attempt: {backupStatus.lastAttempt ? new Date(backupStatus.lastAttempt).toLocaleString() : 'Never'}
          {backupStatus.lastSuccess ? ` · Last success: ${new Date(backupStatus.lastSuccess).toLocaleString()}` : ''}
        </Text>
        {backupStatus.lastError ? (
          <Text style={[type.caption, { color: c.danger, marginTop: 2 }]}>
            Error: {backupStatus.lastError}
          </Text>
        ) : null}
      </View>
    </>
  );

  return (
    <>
      <Card>
        <Text style={[type.secondary, { color: c.sub, marginBottom: 8 }]}>
          Backups go only to your own Google Drive account. Personal Assistant has no server and never receives them.
        </Text>

        {!configured ? (
          <View style={{ marginTop: 8 }}>
            <Banner
              tone="warn"
              text={Platform.OS === 'web'
                ? "Google Drive backup isn't set up in this build. Encrypted backup files still work without it."
                : 'Drive sign-in is not ready on the phone yet. Use Create encrypted backup and pick Drive in the share menu.'}
            />
          </View>
        ) : (
          <View style={{ marginTop: 8 }}>
            {message ? <Banner tone={message.tone} text={message.text} /> : null}
            <View style={[st.rowBetween, { marginVertical: 6, flexWrap: 'wrap', gap: 10 }]}>
              <Text style={[type.secondary, { color: c.text, flexShrink: 1, minWidth: 140 }]}>
                Status: {isConnected ? '✓ Connected to Google Drive' : 'Disconnected'}
              </Text>
              {isConnected ? (
                <Button kind="secondary" label="Disconnect" onPress={handleSignOut} />
              ) : (
                <Button
                  label={signingIn ? 'Connecting…' : 'Connect Google Drive'}
                  onPress={handleSignIn}
                  disabled={signingIn}
                />
              )}
            </View>

            {isConnected ? (
              <>
                {!showUploadForm ? (
                  <Button
                    label="Back up to Drive now"
                    onPress={() => { setShowUploadForm(true); setUploadError(null); }}
                    style={{ marginTop: 8 }}
                  />
                ) : (
                  <View style={[st.subCard, { borderColor: c.border }]}>
                    <Text style={[type.cardTitle, { color: c.text, marginBottom: 4 }]}>
                      Create encrypted Drive backup
                    </Text>
                    <Field
                      label={`Backup passphrase - minimum ${MIN_PASSPHRASE_CHARS} chars`}
                      value={uploadPassphrase}
                      onChangeText={setUploadPassphrase}
                      secureTextEntry
                    />
                    <Field
                      label="Confirm passphrase"
                      value={uploadPassphraseConfirm}
                      onChangeText={setUploadPassphraseConfirm}
                      secureTextEntry
                    />
                    {uploadError ? <Text style={[type.secondary, { color: c.danger, marginBottom: 8 }]}>{uploadError}</Text> : null}
                    {uploadBusy ? (
                      <View style={{ marginVertical: 8 }}>
                        <Text style={[type.caption, { color: c.sub, marginBottom: 4 }]}>
                          Deriving key and uploading to Google Drive… stops after {Math.round(DEFAULT_KDF_TIMEOUT_MS / 1000)}s.
                        </Text>
                        <ProgressBar pct={Math.round(uploadProgress * 100)} label="Derivation progress" />
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                      <Button
                        label={uploadBusy ? 'Uploading…' : 'Upload to Drive'}
                        disabled={uploadBusy}
                        onPress={handleBackUpNow}
                        style={{ flex: 1 }}
                      />
                      <Button
                        kind="secondary"
                        label="Cancel"
                        disabled={uploadBusy}
                        onPress={() => setShowUploadForm(false)}
                        style={{ flex: 1 }}
                      />
                    </View>
                  </View>
                )}

                {autoBackupCard}

                <View style={{ marginTop: 12 }}>
                  <View style={st.rowBetween}>
                    <Text style={[type.secondary, { color: c.text, fontWeight: '700', flex: 1, paddingRight: 8 }]}>
                      Backups on Google Drive{cloudFiles ? ` (${cloudFiles.length})` : ''}
                    </Text>
                    <Button kind="secondary" label="Refresh" onPress={refreshCloudFiles} disabled={loadingFiles} />
                  </View>
                  <Text style={[type.caption, { color: c.sub, marginTop: 4, marginBottom: 4 }]}>
                    • {getRetentionCopy()}
                    {backupStatus.enabled ? ` ${backsUpByItself ? 'Automatic' : 'Daily'} ones and the ones you make are counted separately.` : ''}
                    {'\n'}• Items in Trash are not backed up.
                  </Text>

                  {loadingFiles ? (
                    <Loading />
                  ) : !cloudFiles ? (
                    <Text style={[type.secondary, { color: c.sub, marginVertical: 8 }]}>
                      The list could not be read. Check the internet, then tap Refresh.
                    </Text>
                  ) : cloudFiles.length === 0 ? (
                    <Text style={[type.secondary, { color: c.sub, marginVertical: 8 }]}>
                      No backups found in &quot;Personal Assistant Backups/&quot; on Google Drive.
                    </Text>
                  ) : (
                    cloudFiles.map((file) => (
                      <View key={file.id} style={[st.fileRow, { borderBottomColor: c.border }]}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={[type.caption, { color: c.text, fontWeight: '600' }]} numberOfLines={1}>
                            {file.name}
                          </Text>
                          <Text style={[type.caption, { color: c.sub }]}>
                            {backupDate(file)}
                            {file.sizeBytes !== undefined ? ` · ${(file.sizeBytes / 1024).toFixed(1)} KB` : ''}
                            {file.autoSource ? ' · automatic' : ''}
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <Button
                            kind="secondary"
                            label={downloadingFileId === file.id ? 'Fetching…' : 'Restore'}
                            disabled={downloadingFileId === file.id}
                            onPress={() => handleStartRestore(file)}
                          />
                          <Button
                            kind="danger"
                            label="Delete"
                            onPress={() => setFileToDelete(file)}
                          />
                        </View>
                      </View>
                    ))
                  )}
                </View>
              </>
            ) : backupStatus.enabled ? autoBackupCard : null}
          </View>
        )}
      </Card>

      {fileToRestoreText ? (
        <Card>
          <Text style={[type.cardTitle, { color: c.text, marginBottom: 4 }]}>
            Restore from Google Drive
          </Text>
          <Text style={[type.secondary, { color: c.sub, marginBottom: 8 }]}>
            Enter the passphrase of the backup from {fileToRestoreDate}. It is checked before anything on this device changes.
          </Text>
          <Field
            label="Backup passphrase"
            value={restorePassphrase}
            onChangeText={setRestorePassphrase}
            secureTextEntry
          />
          {restoreError ? (
            <Text style={[type.secondary, { color: c.danger, marginVertical: 6 }]}>{restoreError}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button
              label={restoreUnlocking ? 'Decrypting…' : 'Review Decrypted Data'}
              disabled={restoreUnlocking || !restorePassphrase}
              onPress={handleUnlockAndPreview}
              style={{ flex: 1 }}
            />
            <Button
              kind="secondary"
              label="Cancel"
              disabled={restoreUnlocking}
              onPress={() => { setFileToRestoreText(null); setRestorePassphrase(''); }}
              style={{ flex: 1 }}
            />
          </View>
        </Card>
      ) : null}

      {fileToDelete ? (
        <Card>
          <Text style={[type.cardTitle, { color: c.danger, fontWeight: '800', marginBottom: 6 }]}>
            Delete Cloud Backup?
          </Text>
          <Text style={[type.secondary, { color: c.text, marginBottom: 4 }]}>
            {`Are you sure you want to permanently delete "${fileToDelete.name}" from your Google Drive?`}
          </Text>
          <Text style={[type.caption, { color: c.sub, marginBottom: 12 }]}>
            • This only deletes the copy in Google Drive. Nothing on this device changes.
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              kind="danger"
              label={deletingFile ? 'Deleting…' : 'Yes, Delete from Drive'}
              disabled={deletingFile}
              onPress={handleConfirmDeleteCloudFile}
              style={{ flex: 1 }}
            />
            <Button
              kind="secondary"
              label="Cancel"
              disabled={deletingFile}
              onPress={() => setFileToDelete(null)}
              style={{ flex: 1 }}
            />
          </View>
        </Card>
      ) : null}
    </>
  );
}

const st = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardHeading: {
    fontWeight: '800',
    fontSize: 16,
  },
  subCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: space.md,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
