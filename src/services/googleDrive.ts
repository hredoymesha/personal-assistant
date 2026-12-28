/**
 * Google Drive REST calls. Backups go into the "Personal Assistant Backups" folder.
 * Every function takes an optional fetch so tests run without a network.
 */

import { Platform } from 'react-native';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8Encode } from '../crypto/bytes';
import { FetchFunction } from './googleAuth';
import { sha256OnPhone } from './phoneCipher';
import {
  DEFAULT_DRIVE_FOLDER_NAME,
  DEFAULT_RETENTION_MAX_BACKUPS,
  DriveConfig,
  getDriveConfig,
} from './driveConfig';

export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4 MB

export interface DriveBackupFile {
  id: string;
  name: string;
  createdTime: string;
  sizeBytes?: number;
  mimeType: string;
  sha256?: string;
  owner?: string;
  /** Set on automatic backups only: which phone made it. */
  autoSource?: string;
}

export type DriveErrorKind =
  | 'auth_expired'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'forbidden'
  | 'not_found'
  | 'server_error'
  | 'corrupt_file'
  | 'network_error'
  | 'unknown';

export class DriveError extends Error {
  readonly kind: DriveErrorKind;
  readonly status?: number;

  constructor(message: string, kind: DriveErrorKind, status?: number) {
    super(message);
    this.name = 'DriveError';
    this.kind = kind;
    this.status = status;
  }
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

/** When Google asks for a longer pause, the app says so instead of waiting with a spinner. */
const LONGEST_PAUSE_MS = 30_000;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Computes hex-encoded SHA-256 string for the given text. */
export function computeSha256Hex(text: string): string {
  const hash = sha256(utf8Encode(text));
  let hex = '';
  for (let i = 0; i < hash.length; i++) {
    hex += hash[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/** On the phone its own SHA-256: the JavaScript one takes seconds for a backup with receipts. */
const backupSha256Hex = async (text: string) => (Platform.OS === 'web' ? computeSha256Hex(text) : sha256OnPhone(text));

function errorDetails(responseText: string): { reason?: string; message?: string } {
  try {
    const error = JSON.parse(responseText)?.error;
    return { reason: error?.errors?.[0]?.reason, message: error?.message };
  } catch {
    return {};
  }
}

const isBusyReason = (reason?: string) => reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded';

/** Google answers "too many requests" with 429 or with 403. */
async function isBusy(response: Response): Promise<boolean> {
  if (response.status !== 403) return response.status === 429;
  return isBusyReason(errorDetails(await response.clone().text().catch(() => '')).reason);
}

/**
 * Executes an HTTP fetch with retry handling for a busy Drive and 5xx errors.
 * Respects Retry-After header if present, and never retries 401 or any other 403.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit | undefined,
  fetchFn: FetchFunction = fetch,
  options: RetryOptions = {},
): Promise<Response> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const sleepFn = options.sleepFn ?? defaultSleep;

  let attempt = 0;
  while (attempt < maxAttempts) {
    attempt++;
    let response: Response;
    try {
      response = await fetchFn(url, init);
    } catch (err) {
      if (attempt >= maxAttempts) {
        throw new DriveError(
          err instanceof Error ? err.message : 'Network error connecting to Google Drive',
          'network_error',
        );
      }
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await sleepFn(delay);
      continue;
    }

    const isRetryable =
      (response.status >= 500 && response.status < 600) ||
      (await isBusy(response));

    if (isRetryable && attempt < maxAttempts) {
      let delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      const retryAfterHeader = response.headers?.get?.('Retry-After');
      if (retryAfterHeader) {
        const parsedSeconds = parseInt(retryAfterHeader, 10);
        if (!isNaN(parsedSeconds) && parsedSeconds > 0) {
          delayMs = parsedSeconds * 1000;
        }
      } else {
        // Slight jitter
        delayMs += Math.floor(Math.random() * 100);
      }
      if (delayMs > LONGEST_PAUSE_MS) return response;
      await sleepFn(delayMs);
      continue;
    }

    return response;
  }

  return await fetchFn(url, init);
}

function handleHttpError(status: number, responseText: string): never {
  const { reason, message } = errorDetails(responseText);

  if (status === 401) {
    throw new DriveError(
      'Google Drive sign-in expired. Connect it again.',
      'auth_expired',
      401,
    );
  }

  if (reason === 'storageQuotaExceeded') {
    throw new DriveError(
      'Your Google Drive is full. Free up space and try again.',
      'quota_exceeded',
      status,
    );
  }

  if (isBusyReason(reason) || status === 429) {
    throw new DriveError(
      'Google Drive is busy. Wait a moment and try again.',
      'rate_limited',
      status,
    );
  }

  if (reason === 'insufficientPermissions' || status === 403) {
    if (
      responseText.toLowerCase().includes('quota') ||
      responseText.toLowerCase().includes('storage')
    ) {
      throw new DriveError(
        message || 'Your Google Drive is full. Free up space and try again.',
        'quota_exceeded',
        status,
      );
    }
    throw new DriveError(
      message || 'Insufficient permissions to perform this operation on Google Drive.',
      'forbidden',
      status,
    );
  }

  if (status === 404) {
    throw new DriveError(
      message || 'Requested backup file was not found on Google Drive.',
      'not_found',
      404,
    );
  }

  if (status >= 500 && status < 600) {
    throw new DriveError(
      message || `Google Drive is not answering (${status}). Try again later.`,
      'server_error',
      status,
    );
  }

  throw new DriveError(
    message || `Google Drive request failed: HTTP ${status} ${responseText}`,
    'unknown',
    status,
  );
}

/** Quotes a value for a Drive search query; the backslash has to be escaped before the quote. */
export function driveQueryString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** Finds or creates the dedicated Personal Assistant backup folder on Google Drive. */
export async function findOrCreateBackupFolder(
  accessToken: string,
  folderName = DEFAULT_DRIVE_FOLDER_NAME,
  fetchFn: FetchFunction = fetch,
  retryOptions?: RetryOptions,
): Promise<string> {
  const query = `mimeType='application/vnd.google-apps.folder' and name=${driveQueryString(folderName)} and trashed=false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&orderBy=createdTime&fields=files(id,name)`;

  const response = await fetchWithRetry(
    url,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchFn,
    retryOptions,
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    handleHttpError(response.status, text);
  }

  const data = await response.json();
  if (Array.isArray(data.files) && data.files.length > 0) {
    return data.files[0].id;
  }

  // Create folder if it doesn't exist
  const createRes = await fetchWithRetry(
    'https://www.googleapis.com/drive/v3/files',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: {
          owner: 'aio',
        },
      }),
    },
    fetchFn,
    retryOptions,
  );

  if (!createRes.ok) {
    const text = await createRes.text().catch(() => '');
    handleHttpError(createRes.status, text);
  }

  const createdData = await createRes.json();
  return createdData.id;
}

/**
 * Asks Drive for the id of a file that is about to be uploaded, so sending it again after a lost
 * answer cannot store it twice. Undefined when Drive gives none: the backup can still be made.
 */
export async function reserveFileId(
  accessToken: string,
  fetchFn: FetchFunction = fetch,
  retryOptions?: RetryOptions,
): Promise<string | undefined> {
  const response = await fetchWithRetry(
    'https://www.googleapis.com/drive/v3/files/generateIds?count=1',
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchFn,
    retryOptions,
  );
  if (response.status === 401) handleHttpError(401, '');
  if (!response.ok) return undefined;
  const answer = await response.json().catch(() => null);
  const id: unknown = answer?.ids?.[0];
  return typeof id === 'string' && id ? id : undefined;
}

/**
 * Uploads an encrypted backup file to the specified Google Drive folder. autoSource marks an
 * automatic backup. fileId comes from reserveFileId.
 */
export async function uploadEncryptedBackupFile(
  accessToken: string,
  filename: string,
  encryptedText: string,
  folderId: string,
  fetchFn: FetchFunction = fetch,
  resumableThresholdBytes = RESUMABLE_UPLOAD_THRESHOLD_BYTES,
  retryOptions?: RetryOptions,
  autoSource?: string,
  checksum?: string,
  fileId?: string,
): Promise<DriveBackupFile> {
  checksum ??= await backupSha256Hex(encryptedText);
  const payloadSize = new TextEncoder().encode(encryptedText).length;

  const metadata = {
    name: filename,
    parents: [folderId],
    mimeType: 'application/json',
    appProperties: {
      sha256: checksum,
      owner: 'aio',
      ...(autoSource ? { autoSource } : {}),
    },
  };

  // If payload exceeds threshold, use Resumable Upload protocol
  if (payloadSize > resumableThresholdBytes) {
    const initRes = await fetchWithRetry(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'application/json',
          'X-Upload-Content-Length': String(payloadSize),
        },
        body: JSON.stringify(metadata),
      },
      fetchFn,
      retryOptions,
    );

    if (!initRes.ok) {
      const text = await initRes.text().catch(() => '');
      handleHttpError(initRes.status, text);
    }

    const sessionUri = initRes.headers.get('Location') || initRes.headers.get('location');
    if (!sessionUri) {
      throw new DriveError('Google Drive resumable upload session URI missing in response.', 'unknown');
    }

    const uploadRes = await fetchWithRetry(
      sessionUri,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(payloadSize),
        },
        body: encryptedText,
      },
      fetchFn,
      retryOptions,
    );

    if (!uploadRes.ok) {
      const text = await uploadRes.text().catch(() => '');
      handleHttpError(uploadRes.status, text);
    }

    const file = await uploadRes.json();
    return {
      id: file.id,
      name: file.name,
      createdTime: file.createdTime || new Date().toISOString(),
      sizeBytes: typeof file.size === 'string' ? parseInt(file.size, 10) : payloadSize,
      mimeType: file.mimeType || 'application/json',
      sha256: checksum,
    };
  }

  // Multipart upload for files under threshold
  const boundary = '-------aio_backup_boundary_' + Date.now();
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(fileId ? { id: fileId, ...metadata } : metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${encryptedText}\r\n` +
    `--${boundary}--`;

  const url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,size,mimeType,appProperties';

  const response = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
    fetchFn,
    // Without an id a second try could store the backup twice, and push an older one out
    fileId ? retryOptions : { ...retryOptions, maxAttempts: 1 },
  );

  // An earlier try got through and only its answer was lost
  if (fileId && response.status === 409) {
    return {
      id: fileId,
      name: filename,
      createdTime: new Date().toISOString(),
      sizeBytes: payloadSize,
      mimeType: 'application/json',
      sha256: checksum,
    };
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    handleHttpError(response.status, text);
  }

  const file = await response.json();
  return {
    id: file.id,
    name: file.name,
    createdTime: file.createdTime || new Date().toISOString(),
    sizeBytes: typeof file.size === 'string' ? parseInt(file.size, 10) : payloadSize,
    mimeType: file.mimeType || 'application/json',
    sha256: checksum,
  };
}

/** Lists all Personal Assistant backup files in the backup folder, ordered newest first. */
export async function listBackupFiles(
  accessToken: string,
  folderId: string,
  fetchFn: FetchFunction = fetch,
  retryOptions?: RetryOptions,
): Promise<DriveBackupFile[]> {
  const query = `${driveQueryString(folderId)} in parents and trashed=false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&orderBy=createdTime desc&fields=files(id,name,createdTime,size,mimeType,appProperties)`;

  const response = await fetchWithRetry(
    url,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchFn,
    retryOptions,
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    handleHttpError(response.status, text);
  }

  const data = await response.json();
  const rawFiles: unknown[] = Array.isArray(data.files) ? data.files : [];
  return rawFiles.map((f: any) => ({
    id: String(f.id),
    name: String(f.name),
    createdTime: String(f.createdTime || ''),
    sizeBytes: typeof f.size === 'string' ? parseInt(f.size, 10) : undefined,
    mimeType: String(f.mimeType || ''),
    sha256: f.appProperties?.sha256,
    owner: f.appProperties?.owner,
    autoSource: f.appProperties?.autoSource,
  }));
}

/** Downloads a backup's encrypted text and checks its SHA-256 when one is known. */
export async function downloadBackupFile(
  accessToken: string,
  fileId: string,
  fetchFn: FetchFunction = fetch,
  expectedSha256?: string,
  retryOptions?: RetryOptions,
): Promise<string> {
  let targetSha256 = expectedSha256;

  // Retrieve metadata for stored sha256 appProperties if not supplied directly
  if (!targetSha256) {
    try {
      const metaRes = await fetchWithRetry(
        `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,appProperties,sha256Checksum`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        fetchFn,
        retryOptions,
      );
      if (metaRes.ok) {
        const metaJson = await metaRes.json();
        targetSha256 = metaJson?.appProperties?.sha256 || metaJson?.sha256Checksum;
      }
    } catch {
      // Ignore metadata fetch error and proceed to download
    }
  }

  const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;

  const response = await fetchWithRetry(
    url,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchFn,
    retryOptions,
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    handleHttpError(response.status, text);
  }

  const content = await response.text();

  // Verify integrity
  if (targetSha256) {
    const computed = await backupSha256Hex(content);
    if (computed.toLowerCase() !== targetSha256.toLowerCase()) {
      throw new DriveError(
        'This backup file is damaged or was changed, so it was not restored.',
        'corrupt_file',
      );
    }
  }

  return content;
}

/** Deletes a specific cloud backup file from Google Drive. */
export async function deleteCloudBackupFile(
  accessToken: string,
  fileId: string,
  fetchFn: FetchFunction = fetch,
  retryOptions?: RetryOptions,
): Promise<void> {
  const url = `https://www.googleapis.com/drive/v3/files/${fileId}`;

  const response = await fetchWithRetry(
    url,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchFn,
    retryOptions,
  );

  if (!response.ok && response.status !== 404) {
    const text = await response.text().catch(() => '');
    handleHttpError(response.status, text);
  }
}

/**
 * Keeps the newest N backups and deletes the rest. Does nothing when retention is off, only
 * touches files this app created (appProperties.owner === 'aio'), and always keeps the latest
 * successful backup. With autoSource it counts only that phone's automatic backups, with null
 * only the ones made by hand, so neither kind pushes the other out.
 */
export async function enforceRetentionPolicy(
  accessToken: string,
  folderId: string,
  maxBackups?: number,
  fetchFn: FetchFunction = fetch,
  retryOptions?: RetryOptions,
  config: DriveConfig = getDriveConfig(),
  autoSource?: string | null,
): Promise<{ kept: number; deleted: number }> {
  const retentionConfig = config.retention ?? { enabled: true, maxBackups: DEFAULT_RETENTION_MAX_BACKUPS };
  if (!retentionConfig.enabled) {
    // Retention is disabled via switch: never delete any backups
    return { kept: -1, deleted: 0 };
  }

  const effectiveMax = Math.max(1, maxBackups ?? retentionConfig.maxBackups ?? DEFAULT_RETENTION_MAX_BACKUPS);
  const all = await listBackupFiles(accessToken, folderId, fetchFn, retryOptions);
  const files = autoSource === undefined ? all : all.filter((f) => (f.autoSource ?? null) === autoSource);

  if (files.length <= effectiveMax) {
    return { kept: files.length, deleted: 0 };
  }

  // Keep the newest backup (index 0) and only touch files this app created (owner === 'aio')
  const candidates = files.slice(effectiveMax);
  const toDelete = candidates.filter((f) => f.owner === 'aio');

  let deletedCount = 0;
  for (const file of toDelete) {
    try {
      await deleteCloudBackupFile(accessToken, file.id, fetchFn, retryOptions);
      deletedCount++;
    } catch {
      // Continue deleting remaining candidates even if one fails
    }
  }

  return { kept: files.length - deletedCount, deleted: deletedCount };
}
