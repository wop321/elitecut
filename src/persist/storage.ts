import type { OwnFont } from '../engine/fonts';
import { masks, packMask, unpackMask, type MaskTrack } from '../engine/masks';
import type { Project } from '../model/types';

const DB = 'elitecut';
const STORE = 'projects';
const KEY = 'current';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const saveProject = (p: Project) => run('readwrite', (s) => s.put(p, KEY));
export const loadProject = () => run<Project | undefined>('readonly', (s) => s.get(KEY));

// Fonts stand beside the project, and are kept when it is replaced.
const FONT = 'font:';
export const saveFont = (font: OwnFont) => run('readwrite', (s) => s.put(font, FONT + font.id));
export const deleteFont = (id: string) => run('readwrite', (s) => s.delete(FONT + id));
export const loadFonts = () =>
  run<OwnFont[]>('readonly', (s) => s.getAll(IDBKeyRange.bound(FONT, `${FONT}\uffff`)));

// Media is copied to the browser's private file system so projects survive a reload.
const folder = async (name: string) =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
const mediaDir = () => folder('media');

export async function saveMedia(assetId: string, file: File) {
  const handle = await (await mediaDir()).getFileHandle(assetId, { create: true });
  const writable = await handle.createWritable();
  try {
    await file.stream().pipeTo(writable);
  } catch (e) {
    await deleteMedia(assetId);
    throw e;
  }
}

/** `size` guards against a copy that was interrupted. */
export async function loadMedia(assetId: string, size: number): Promise<File | null> {
  try {
    const file = await (await (await mediaDir()).getFileHandle(assetId)).getFile();
    return file.size === size ? file : null;
  } catch {
    return null; // never copied, or removed
  }
}

export async function deleteMedia(assetId: string) {
  await (await mediaDir()).removeEntry(assetId).catch(() => {});
}

/** Removes media files that no asset refers to. */
export async function cleanMedia(keep: ReadonlySet<string>) {
  const dir = await mediaDir();
  for await (const name of dir.keys()) if (!keep.has(name)) await deleteMedia(name);
}

export async function saveMask(maskId: string, track: MaskTrack) {
  const data = await packMask(track);
  const writable = await (await (await folder('masks')).getFileHandle(maskId, { create: true })).createWritable();
  await writable.write(data);
  await writable.close();
}

/** Loads the masks a project uses, and removes the others. Returns how many are missing. */
export async function loadMasks(ids: ReadonlySet<string>): Promise<number> {
  const dir = await folder('masks');
  for await (const name of dir.keys()) if (!ids.has(name)) await dir.removeEntry(name).catch(() => {});
  let missing = 0;
  for (const id of ids) {
    try {
      masks.set(id, await unpackMask(await (await dir.getFileHandle(id)).getFile()));
    } catch {
      missing++;
    }
  }
  return missing;
}
