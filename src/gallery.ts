/** 本地相册：用 IndexedDB 持久化拍摄的照片与视频，支持查看、批量删除与下载 */

export interface MediaItem {
  id: number;
  kind: 'photo' | 'video';
  name: string;
  blob: Blob;
  thumb: string;
  createdAt: number;
}

const DB_NAME = 'palette-camera-gallery';
const DB_VERSION = 1;
const STORE = 'items';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = run(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

export async function saveMedia(
  item: Omit<MediaItem, 'id'>,
): Promise<MediaItem> {
  const id = await tx<IDBValidKey>('readwrite', (store) => store.add(item));
  return { ...item, id: Number(id) };
}

export async function listMedia(): Promise<MediaItem[]> {
  const items = await tx<MediaItem[]>('readonly', (store) => store.getAll());
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteMedia(ids: number[]): Promise<void> {
  await tx<number>('readwrite', (store) => {
    for (const id of ids) store.delete(id);
    return store.count();
  });
}

/** 覆盖更新已有条目的照片与缩略图（相册内调色后保存成片） */
export function updateMedia(
  id: number,
  patch: Partial<Omit<MediaItem, 'id'>>,
): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        const request = store.get(id);
        request.onsuccess = () => {
          const item = request.result as MediaItem | undefined;
          if (item) store.put({ ...item, ...patch, id });
        };
        transaction.oncomplete = () => {
          db.close();
          resolve();
        };
        transaction.onerror = () => {
          db.close();
          reject(transaction.error);
        };
      }),
  );
}

/** 生成缩略图 dataURL，避免相册网格反复解码原图 */
export function makeThumb(blob: Blob, kind: 'photo' | 'video'): Promise<string> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const done = (result: string): void => {
      URL.revokeObjectURL(url);
      resolve(result);
    };
    if (kind === 'photo') {
      const image = new Image();
      image.onload = () => {
        const max = 240;
        const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
        done(canvas.toDataURL('image/jpeg', 0.7));
      };
      image.onerror = () => done('');
      image.src = url;
    } else {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.onloadeddata = () => {
        video.currentTime = Math.min(0.1, (video.duration || 1) / 2);
      };
      video.onseeked = () => {
        const max = 240;
        const scale = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
        done(canvas.toDataURL('image/jpeg', 0.7));
      };
      video.onerror = () => done('');
      video.src = url;
    }
  });
}
