/**
 * Save/share files in both runtimes:
 *  - Android APK (Capacitor WebView): blob downloads are not supported, so the
 *    file is written to the app cache and handed to the Android share sheet
 *    (Save to Files / Drive / email…).
 *  - Browser/PWA: Web Share with files where available, else a normal download.
 */
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { downloadBlob } from './backup';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export const isNative = () => Capacitor.isNativePlatform();

/**
 * Bytes per bridge call when writing a file natively: a multiple of 3, so each chunk is complete
 * base64 on its own. A full backup with scan images can be hundreds of MB; sent as one base64
 * string it crashed the WebView (out of memory), so it goes across in pieces.
 */
export const WRITE_CHUNK_BYTES = 3 * 1024 * 1024;

/** Write a Blob to the app cache a chunk at a time; returns the file's URI. A write that fails leaves no part of the file behind. */
export async function writeCacheFile(blob: Blob, filename: string): Promise<string> {
  let uri = '';
  try {
    for (let at = 0; at === 0 || at < blob.size; at += WRITE_CHUNK_BYTES) {
      const data = await blobToBase64(blob.slice(at, at + WRITE_CHUNK_BYTES));
      if (at === 0) uri = (await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache, recursive: true })).uri;
      else await Filesystem.appendFile({ path: filename, data, directory: Directory.Cache });
    }
  } catch (e) {
    await removeCacheFile(filename);
    throw e;
  }
  return uri;
}

export async function removeCacheFile(filename: string): Promise<void> {
  if (isNative()) await Filesystem.deleteFile({ path: filename, directory: Directory.Cache }).catch(() => undefined);
}

/** Remove the cache files whose names `match` accepts, whichever run of the app wrote them. */
export async function removeCacheFiles(match: (name: string) => boolean): Promise<void> {
  if (!isNative()) return;
  const { files } = await Filesystem.readdir({ path: '', directory: Directory.Cache }).catch(() => ({ files: [] }));
  await Promise.all(files.filter((f) => match(f.name)).map((f) => removeCacheFile(f.name)));
}

/** `wanted`: asked again once the file is written; when it says no, the file is removed and not shared. */
export async function saveFile(blob: Blob, filename: string, title = 'Save file', wanted: () => boolean = () => true): Promise<'shared' | 'downloaded' | 'stopped'> {
  if (!wanted()) return 'stopped';
  if (isNative()) {
    const uri = await writeCacheFile(blob, filename);
    if (!wanted()) { await removeCacheFile(filename); return 'stopped'; }
    await Share.share({ title, files: [uri], dialogTitle: title });
    return 'shared';
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

export async function shareFile(blob: Blob, filename: string, title: string): Promise<'shared' | 'downloaded' | 'stopped'> {
  if (isNative()) return saveFile(blob, filename, title);
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'shared';
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
