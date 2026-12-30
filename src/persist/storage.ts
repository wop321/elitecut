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

// Media is copied to the browser's private file system so projects survive a reload.
const mediaDir = async () =>
  (await navigator.storage.getDirectory()).getDirectoryHandle('media', { create: true });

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
