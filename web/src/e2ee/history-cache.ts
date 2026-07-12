/**
 * Cache locale della cronologia forward-secret, cifrata a riposo.
 *
 * I plaintext dei messaggi a ratchet (decifrabili una sola volta) vengono
 * conservati in IndexedDB cifrati con una chiave derivata dal segreto di
 * dispositivo (HKDF → AES-256-GCM): chi legge il disco senza il segreto
 * vede solo ciphertext. In ambienti senza IndexedDB (test) si usa una
 * mappa in memoria.
 */

import { encryptBytes, decryptBytes, toBase64, fromBase64 } from "./primitives";

const DB_STORE = "messages";

let dbPromise: Promise<IDBDatabase> | null = null;
let cacheKey: CryptoKey | null = null;
const memoryFallback = new Map<string, string>();

function hasIdb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(userId: string): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(`nebula-history-${userId}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** Deriva la chiave della cache dal segreto di dispositivo (HKDF-SHA256). */
export async function initHistoryCache(userId: string, deviceSecret: string): Promise<void> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(deviceSecret),
    "HKDF",
    false,
    ["deriveKey"]
  );
  cacheKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("nebula-history-cache-v1"),
      info: new TextEncoder().encode(userId),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  if (hasIdb()) await openDb(userId);
}

function idbGet(db: IDBDatabase, key: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(key);
    req.onsuccess = () => resolve(req.result as string | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db: IDBDatabase, key: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function historyGet(msgId: string): Promise<string | null> {
  if (!cacheKey) return null;
  let sealed: string | undefined;
  if (hasIdb() && dbPromise) {
    sealed = await idbGet(await dbPromise, msgId).catch(() => undefined);
  } else {
    sealed = memoryFallback.get(msgId);
  }
  if (!sealed) return null;
  try {
    return new TextDecoder().decode(await decryptBytes(cacheKey, fromBase64(sealed)));
  } catch {
    return null;
  }
}

export async function historyPut(msgId: string, plaintext: string): Promise<void> {
  if (!cacheKey) return;
  const sealed = toBase64(await encryptBytes(cacheKey, new TextEncoder().encode(plaintext)));
  if (hasIdb() && dbPromise) {
    await idbPut(await dbPromise, msgId, sealed).catch(() => {});
  } else {
    memoryFallback.set(msgId, sealed);
  }
}
