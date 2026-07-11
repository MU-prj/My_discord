/**
 * Primitive crittografiche E2EE di Nebula (solo Web Crypto API, zero dipendenze).
 *
 * Schema "v1" per le DM 1:1:
 *  - identità: coppia di chiavi ECDH P-256 generata nel browser;
 *    la privata NON lascia mai il dispositivo, la pubblica (JWK) va al server;
 *  - chiave di conversazione: ECDH(mia privata, sua pubblica)
 *    → HKDF-SHA256 (salt costante di dominio) → AES-256-GCM;
 *  - messaggio: base64(IV ‖ ciphertext), IV casuale da 12 byte.
 *
 * Limiti noti e documentati: niente forward secrecy (chiavi statiche, non è
 * il protocollo Signal) e la cronologia è leggibile solo dai dispositivi che
 * possiedono la chiave privata.
 */

const HKDF_SALT = new TextEncoder().encode("nebula-e2ee-v1");

export interface IdentityKeys {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
}

export async function generateIdentity(): Promise<IdentityKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  return {
    publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
    privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
}

/** Deriva la chiave AES-GCM condivisa della conversazione (simmetrica per i due lati). */
export async function deriveConversationKey(
  myPrivateJwk: JsonWebKey,
  theirPublicJwk: JsonWebKey
): Promise<CryptoKey> {
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    myPrivateJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"]
  );
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    theirPublicJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
  const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: new Uint8Array(0) },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptText(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), iv.length);
  return toBase64(out);
}

export async function decryptText(key: CryptoKey, payload: string): Promise<string> {
  const data = fromBase64(payload);
  if (data.length < 13) throw new Error("Payload troppo corto");
  const iv = data.slice(0, 12);
  const ct = data.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(pt);
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
