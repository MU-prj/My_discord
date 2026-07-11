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
const keyCache = new Map<string, Promise<CryptoKey>>(); // userId → chiave conversazione

function storageKey(meId: string): string {
  return `nebula:e2ee:${meId}`;
}

export async function ensureIdentity(meId: string): Promise<void> {
  const stored = localStorage.getItem(storageKey(meId));
  if (stored) {
    identity = JSON.parse(stored) as IdentityKeys;
  } else {
    identity = await generateIdentity();
    localStorage.setItem(storageKey(meId), JSON.stringify(identity));
  }
  // Pubblica (idempotente) la chiave pubblica: il server la mostra ai partner di DM.
  await api.put("/users/me/keys", { publicKey: JSON.stringify(identity.publicJwk) });
  keyCache.clear();
}

export function hasIdentity(): boolean {
  return identity !== null;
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

export async function encryptFor(other: User, plaintext: string): Promise<string> {
  return encryptText(await conversationKey(other), plaintext);
}

export async function decryptFrom(other: User, payload: string): Promise<string> {
  return decryptText(await conversationKey(other), payload);
}

/** Cifra un file (byte grezzi) per la DM con `other`. */
export async function encryptFileFor(
  other: User,
  data: ArrayBuffer
): Promise<Uint8Array<ArrayBuffer>> {
  return encryptBytes(await conversationKey(other), data);
}

export async function decryptFileFrom(other: User, payload: ArrayBuffer): Promise<ArrayBuffer> {
  return decryptBytes(await conversationKey(other), new Uint8Array(payload));
}

/** Safety number della conversazione con `other` (uguale per entrambi). */
export async function safetyNumberWith(other: User): Promise<string> {
  if (!identity || !other.publicKey) throw new Error("Chiavi non disponibili");
  return safetyNumber(identity.publicJwk, JSON.parse(other.publicKey));
}
