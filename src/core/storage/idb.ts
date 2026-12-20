/** Minimal promise wrapper over IndexedDB. No dependency, no fallback to localStorage for secrets. */
export interface KeyValueStore {
  get<T>(store: string, key: string): Promise<T | undefined>;
  put<T>(store: string, key: string, value: T): Promise<void>;
  del(store: string, key: string): Promise<void>;
  clear(store: string): Promise<void>;
  keys(store: string): Promise<string[]>;
}

const DB_NAME = 'walletlab';
const DB_VERSION = 1;
export const STORES = ['vault', 'settings', 'journal', 'rpclog'] as const;
export type StoreName = (typeof STORES)[number];

export class IdbStore implements KeyValueStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = DB_NAME) {}

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(this.name, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of STORES) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
    });
    return this.dbPromise;
  }

  private async tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error(`indexedDB ${mode} failed`));
    });
  }

  async get<T>(store: string, key: string): Promise<T | undefined> {
    return (await this.tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>)) ?? undefined;
  }
  async put<T>(store: string, key: string, value: T): Promise<void> {
    await this.tx(store, 'readwrite', (s) => s.put(value as unknown as object, key));
  }
  async del(store: string, key: string): Promise<void> {
    await this.tx(store, 'readwrite', (s) => s.delete(key));
  }
  async clear(store: string): Promise<void> {
    await this.tx(store, 'readwrite', (s) => s.clear());
  }
  async keys(store: string): Promise<string[]> {
    const keys = await this.tx<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys());
    return keys.map(String);
  }
}

/** In-memory store, used by tests and by the "wipe" path. */
export class MemoryStore implements KeyValueStore {
  private data = new Map<string, Map<string, unknown>>();
  private bucket(store: string): Map<string, unknown> {
    let b = this.data.get(store);
    if (!b) this.data.set(store, (b = new Map()));
    return b;
  }
  async get<T>(store: string, key: string): Promise<T | undefined> {
    return this.bucket(store).get(key) as T | undefined;
  }
  async put<T>(store: string, key: string, value: T): Promise<void> {
    this.bucket(store).set(key, structuredClone(value));
  }
  async del(store: string, key: string): Promise<void> {
    this.bucket(store).delete(key);
  }
  async clear(store: string): Promise<void> {
    this.bucket(store).clear();
  }
  async keys(store: string): Promise<string[]> {
    return [...this.bucket(store).keys()];
  }
}
