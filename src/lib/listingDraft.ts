// Keeps an unfinished listing in this browser (IndexedDB, so photos fit too), so closing
// the tab or a failed upload doesn't lose the seller's work. Nothing leaves the device.
// Drafts are per user, and cleared once the listing is published.

export type ListingDraft = {
  title: string;
  category: string;
  customCategory: string;
  askingPrice: string;
  productAge: string;
  customProductAge: string;
  condition: string;
  description: string;
  meetupSpot: string;
  meetupTime: string;
  photos: File[];
  savedAt: number;
};

const DB_NAME = 'goodsmandi';
const STORE = 'listing-drafts';
// Drafts older than this are dropped rather than offered back
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      // Private windows and some browsers refuse storage: drafts just don't work there
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

// Photos are kept apart from the text, so typing doesn't write megabytes of photos again
const photosKey = (userId: string) => `${userId}:photos`;
let storedPhotos: { userId: string; photos: File[] } | null = null;
const samePhotos = (a: File[], b: File[]) => a.length === b.length && a.every((file, i) => file === b[i]);

export async function loadDraft(userId: string): Promise<ListingDraft | null> {
  const fields = await run<Omit<ListingDraft, 'photos'> | undefined>('readonly', (store) => store.get(userId));
  if (!fields) return null;
  if (Date.now() - fields.savedAt > MAX_AGE_MS) {
    await clearDraft(userId);
    return null;
  }
  const photos = (await run<File[] | undefined>('readonly', (store) => store.get(photosKey(userId)))) ?? [];
  storedPhotos = { userId, photos };
  return { ...fields, photos };
}

export async function saveDraft(userId: string, draft: Omit<ListingDraft, 'savedAt'>): Promise<boolean> {
  const { photos, ...fields } = draft;
  if (storedPhotos?.userId !== userId || !samePhotos(storedPhotos.photos, photos)) {
    if ((await run('readwrite', (store) => store.put(photos, photosKey(userId)))) === null) return false;
    storedPhotos = { userId, photos };
  }
  return (await run('readwrite', (store) => store.put({ ...fields, savedAt: Date.now() }, userId))) !== null;
}

export async function clearDraft(userId: string): Promise<void> {
  storedPhotos = null;
  await run('readwrite', (store) => store.delete(userId));
  await run('readwrite', (store) => store.delete(photosKey(userId)));
}

/** On logout, so the next person on this device doesn't find them */
export async function clearListingDrafts(): Promise<void> {
  storedPhotos = null;
  await run('readwrite', (store) => store.clear());
}

export function draftHasContent(draft: Omit<ListingDraft, 'savedAt'>, prefilledDescription = ''): boolean {
  return (
    draft.photos.length > 0 ||
    !!draft.title.trim() ||
    !!draft.category ||
    !!draft.askingPrice ||
    !!draft.productAge ||
    !!draft.condition ||
    !!draft.meetupSpot.trim() ||
    !!draft.meetupTime.trim() ||
    (!!draft.description.trim() && draft.description.trim() !== prefilledDescription.trim())
  );
}
