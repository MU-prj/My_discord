import { api } from "../api";
import type { User } from "../types";
import {
  generateIdentity,
  deriveConversationKey,
  encryptText,
  decryptText,
  encryptBytes,
  decryptBytes,
  safetyNumber,
  generateGroupKey,
  importGroupKey,
  toBase64,
  fromBase64,
  exportIdentityBackup,
  importIdentityBackup,
  type IdentityKeys,
} from "./primitives";

/**
 * Gestione dell'identità E2EE del dispositivo.
 *
 * La coppia di chiavi vive in localStorage, legata all'id utente: su un nuovo
 * dispositivo viene generata (e pubblicata) una nuova identità, quindi i
 * messaggi cifrati in precedenza non saranno leggibili lì — comportamento
 * mostrato in UI con un segnaposto, mai con un errore.
 */

let identity: IdentityKeys | null = null;
let meId: string | null = null;
const keyCache = new Map<string, Promise<CryptoKey>>(); // userId → chiave conversazione
const groupKeyCache = new Map<string, Promise<CryptoKey | null>>(); // channelId → chiave gruppo
// Byte grezzi della chiave di gruppo, tenuti in memoria per il re-wrap verso nuovi membri
const groupRawCache = new Map<string, ArrayBuffer>();

function storageKey(meId: string): string {
  return `nebula:e2ee:${meId}`;
}

export async function ensureIdentity(userId: string): Promise<void> {
  meId = userId;
  const stored = localStorage.getItem(storageKey(userId));
  if (stored) {
    identity = JSON.parse(stored) as IdentityKeys;
  } else {
    identity = await generateIdentity();
    localStorage.setItem(storageKey(userId), JSON.stringify(identity));
  }
  // Pubblica (idempotente) la chiave pubblica: il server la mostra ai partner di DM.
  await api.put("/users/me/keys", { publicKey: JSON.stringify(identity.publicJwk) });
  keyCache.clear();
  groupKeyCache.clear();
}

export function hasIdentity(): boolean {
  return identity !== null;
}

/** Segreto di dispositivo (mai inviato): alimenta la chiave della cache cronologia. */
export function getDeviceSecret(): string | null {
  return identity?.privateJwk.d ?? null;
}

/** True se con questo utente è possibile cifrare (entrambi hanno pubblicato una chiave). */
export function canEncryptWith(other: User | undefined): boolean {
  return Boolean(identity && other?.publicKey);
}

function conversationKey(other: User): Promise<CryptoKey> {
  if (!identity || !other.publicKey) return Promise.reject(new Error("Chiavi non disponibili"));
  let cached = keyCache.get(other.id);
  if (!cached) {
    cached = deriveConversationKey(identity.privateJwk, JSON.parse(other.publicKey));
    keyCache.set(other.id, cached);
  }
  return cached;
}

/** Safety number della conversazione con `other` (uguale per entrambi). */
export async function safetyNumberWith(other: User): Promise<string> {
  if (!identity || !other.publicKey) throw new Error("Chiavi non disponibili");
  return safetyNumber(identity.publicJwk, JSON.parse(other.publicKey));
}

// ---- Sync multi-device (backup dell'identità protetto da passphrase) ----

/** Esporta l'identità del dispositivo come stringa cifrata da conservare/incollare altrove. */
export function exportIdentity(passphrase: string): Promise<string> {
  if (!identity) return Promise.reject(new Error("Identità E2EE assente"));
  return exportIdentityBackup(identity, passphrase);
}

/**
 * Importa un backup su questo dispositivo: sostituisce l'identità locale,
 * ripubblica la chiave pubblica e svuota le cache. Dopo l'import i messaggi
 * cifrati con questa identità tornano leggibili qui.
 */
export async function importIdentity(payload: string, passphrase: string): Promise<void> {
  if (!meId) throw new Error("Sessione non inizializzata");
  const imported = await importIdentityBackup(payload.trim(), passphrase);
  identity = imported;
  localStorage.setItem(storageKey(meId), JSON.stringify(imported));
  await api.put("/users/me/keys", { publicKey: JSON.stringify(imported.publicJwk) });
  keyCache.clear();
  groupKeyCache.clear();
}

// ---- Allegati con chiave casuale (usati dal canale Signal) ----

/** Cifra un file con una chiave AES-GCM monouso; la chiave viaggia nell'envelope a ratchet. */
export async function encryptFileWithRandomKey(
  data: ArrayBuffer
): Promise<{ cipherBytes: Uint8Array<ArrayBuffer>; keyB64: string }> {
  const { key, raw } = await generateGroupKey();
  return { cipherBytes: await encryptBytes(key, data), keyB64: toBase64(new Uint8Array(raw)) };
}

export async function decryptWithRawKey(keyB64: string, data: ArrayBuffer): Promise<ArrayBuffer> {
  const rawBytes = fromBase64(keyB64);
  const buffer = rawBytes.buffer.slice(
    rawBytes.byteOffset,
    rawBytes.byteOffset + rawBytes.byteLength
  ) as ArrayBuffer;
  const key = await importGroupKey(buffer);
  return decryptBytes(key, new Uint8Array(data));
}

// ---- Cifrario unificato per canale (DM pairwise o gruppo) ----

export interface ChatCipher {
  encryptText(plaintext: string): Promise<string>;
  decryptText(payload: string): Promise<string>;
  encryptFile(data: ArrayBuffer): Promise<Uint8Array<ArrayBuffer>>;
  decryptFile(data: ArrayBuffer): Promise<ArrayBuffer>;
}

function cipherFromKey(key: Promise<CryptoKey>): ChatCipher {
  return {
    encryptText: async (pt) => encryptText(await key, pt),
    decryptText: async (ct) => decryptText(await key, ct),
    encryptFile: async (data) => encryptBytes(await key, data),
    decryptFile: async (data) => decryptBytes(await key, new Uint8Array(data)),
  };
}

/** Cifrario della DM 1:1 con `other`. */
export function dmCipher(other: User): ChatCipher {
  return cipherFromKey(conversationKey(other));
}

/** Chiave pairwise verso un utente qualsiasi (me compreso: ECDH con se stessi è valido). */
function pairwiseKey(userId: string, publicKeyJson: string): Promise<CryptoKey> {
  if (!identity) return Promise.reject(new Error("Identità E2EE assente"));
  if (userId === meId) {
    return deriveConversationKey(identity.privateJwk, identity.publicJwk);
  }
  return conversationKey({ id: userId, publicKey: publicKeyJson } as User);
}

/**
 * Attiva l'E2EE su un gruppo appena creato: genera la chiave AES del canale
 * e la deposita impacchettata per ogni membro (creatore incluso).
 * Restituisce false (gruppo in chiaro) se qualche membro non ha una chiave pubblica.
 */
export async function setupGroupEncryption(channelId: string, members: User[]): Promise<boolean> {
  if (!identity || !meId) return false;
  const others = members.filter((m) => m.id !== meId);
  if (!others.every((m) => m.publicKey)) return false;
  const { raw } = await generateGroupKey();
  const wrapFor = async (userId: string, publicKeyJson: string) => ({
    userId,
    wrappedKey: toBase64(await encryptBytes(await pairwiseKey(userId, publicKeyJson), raw)),
  });
  const keys = await Promise.all([
    wrapFor(meId, JSON.stringify(identity.publicJwk)),
    ...others.map((m) => wrapFor(m.id, m.publicKey!)),
  ]);
  try {
    await api.post(`/channels/${channelId}/keys`, { keys });
    groupKeyCache.delete(channelId);
    groupRawCache.set(channelId, raw);
    return true;
  } catch {
    return false; // chiavi già depositate o errore: il gruppo resta in chiaro
  }
}

/**
 * Re-wrap della chiave di gruppo per un membro appena aggiunto: chi è già
 * dentro cifra la chiave di canale per il nuovo arrivato e la deposita.
 */
export async function rewrapGroupKeyFor(channelId: string, newMember: User): Promise<boolean> {
  if (!newMember.publicKey) return false;
  // Assicura che la chiave (e i suoi byte grezzi) siano in cache
  await groupCipherFor(channelId);
  const raw = groupRawCache.get(channelId);
  if (!raw) return false;
  try {
    const k = await pairwiseKey(newMember.id, newMember.publicKey);
    await api.post(`/channels/${channelId}/keys/append`, {
      userId: newMember.id,
      wrappedKey: toBase64(await encryptBytes(k, raw)),
    });
    return true;
  } catch {
    return false;
  }
}

/** Cifrario del gruppo, se il gruppo è cifrato e questa identità può aprirlo. */
export function groupCipherFor(channelId: string): Promise<ChatCipher | null> {
  let cached = groupKeyCache.get(channelId);
  if (!cached) {
    cached = (async () => {
      if (!identity) return null;
      const { data } = await api.get(`/channels/${channelId}/keys/me`);
      if (!data.key?.wrappedKey || !data.key.wrappedBy?.publicKey) return null;
      try {
        const k = await pairwiseKey(data.key.wrappedBy.id, data.key.wrappedBy.publicKey);
        const raw = await decryptBytes(k, fromBase64(data.key.wrappedKey));
        groupRawCache.set(channelId, raw); // per il re-wrap verso nuovi membri
        return importGroupKey(raw);
      } catch {
        return null; // identità diversa da quella con cui è stata impacchettata
      }
    })();
    groupKeyCache.set(channelId, cached);
  }
  return cached.then((key) => (key ? cipherFromKey(Promise.resolve(key)) : null));
}
