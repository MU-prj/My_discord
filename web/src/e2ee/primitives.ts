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

/** Cifra byte arbitrari (file, testo codificato) → IV(12B) ‖ ciphertext. */
export async function encryptBytes(
  key: CryptoKey,
  data: ArrayBuffer | Uint8Array
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data as BufferSource);
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), iv.length);
  return out;
}

export async function decryptBytes(key: CryptoKey, payload: Uint8Array): Promise<ArrayBuffer> {
  if (payload.length < 13) throw new Error("Payload troppo corto");
  const iv = payload.slice(0, 12);
  const ct = payload.slice(12);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
}

export async function encryptText(key: CryptoKey, plaintext: string): Promise<string> {
  return toBase64(await encryptBytes(key, new TextEncoder().encode(plaintext)));
}

export async function decryptText(key: CryptoKey, payload: string): Promise<string> {
  return new TextDecoder().decode(await decryptBytes(key, fromBase64(payload)));
}

/**
 * Safety number (stile Signal): 60 cifre in 12 gruppi da 5, identiche per
 * entrambi i lati della conversazione. Confrontandole su un canale esterno
 * (di persona, telefono) si esclude un man-in-the-middle sulle chiavi.
 */
export async function safetyNumber(jwkA: JsonWebKey, jwkB: JsonWebKey): Promise<string> {
  const ser = (j: JsonWebKey) => `${j.crv}|${j.x}|${j.y}`;
  const [a, b] = [ser(jwkA), ser(jwkB)].sort();
  const data = new TextEncoder().encode(`nebula-safety-v1|${a}|${b}`);
  const d1 = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const round2 = new Uint8Array(d1.length + data.length);
  round2.set(d1);
  round2.set(data, d1.length);
  const d2 = new Uint8Array(await crypto.subtle.digest("SHA-256", round2));
  const bytes = new Uint8Array(64);
  bytes.set(d1);
  bytes.set(d2, 32);
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    let n = 0;
    for (const byte of bytes.slice(i * 5, i * 5 + 5)) n = n * 256 + byte;
    groups.push(String(n % 100000).padStart(5, "0"));
  }
  return groups.join(" ");
}

/**
 * Chiave di gruppo: AES-256-GCM generata dal creatore del gruppo, esportata
 * in raw per essere impacchettata (cifrata) verso ogni membro con la chiave
 * pairwise ECDH. I membri la importano non-estraibile.
 */
export async function generateGroupKey(): Promise<{ key: CryptoKey; raw: ArrayBuffer }> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  return { key, raw: await crypto.subtle.exportKey("raw", key) };
}

export function importGroupKey(raw: ArrayBuffer): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/**
 * Backup dell'identità per il sync multi-device: la coppia di chiavi viene
 * cifrata con una passphrase (PBKDF2-SHA256, 310k iterazioni → AES-256-GCM)
 * e serializzata in una stringa trasportabile. Formato:
 * "nebula-id-v1:" + base64(salt(16B) ‖ IV(12B) ‖ ciphertext).
 */
const BACKUP_PREFIX = "nebula-id-v1:";
const PBKDF2_ITERATIONS = 310_000;

async function passphraseKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function exportIdentityBackup(
  identity: IdentityKeys,
  passphrase: string
): Promise<string> {
  if (passphrase.length < 8) throw new Error("Passphrase troppo corta (minimo 8 caratteri)");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await passphraseKey(passphrase, salt);
  const sealed = await encryptBytes(key, new TextEncoder().encode(JSON.stringify(identity)));
  const out = new Uint8Array(salt.length + sealed.length);
  out.set(salt);
  out.set(sealed, salt.length);
  return BACKUP_PREFIX + toBase64(out);
}

export async function importIdentityBackup(
  payload: string,
  passphrase: string
): Promise<IdentityKeys> {
  if (!payload.startsWith(BACKUP_PREFIX)) throw new Error("Formato backup non riconosciuto");
  const data = fromBase64(payload.slice(BACKUP_PREFIX.length));
  if (data.length < 16 + 13) throw new Error("Backup troncato");
  const key = await passphraseKey(passphrase, data.slice(0, 16));
  const plain = await decryptBytes(key, data.slice(16));
  const identity = JSON.parse(new TextDecoder().decode(plain)) as IdentityKeys;
  if (!identity.privateJwk?.d || !identity.publicJwk?.x) {
    throw new Error("Backup non valido");
  }
  return identity;
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
