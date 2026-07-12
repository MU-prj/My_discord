import type { StorageType, KeyPairType, Direction } from "@privacyresearch/libsignal-protocol-typescript";

/**
 * Store persistente per libsignal (sessioni, identità, pre-key).
 * Il backend chiave/valore è astratto: localStorage nel browser,
 * una Map in memoria nei test.
 */

export interface KVBackend {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class LocalStorageBackend implements KVBackend {
  constructor(private prefix: string) {}
  get(key: string): string | null {
    return localStorage.getItem(this.prefix + key);
  }
  set(key: string, value: string): void {
    localStorage.setItem(this.prefix + key, value);
  }
  remove(key: string): void {
    localStorage.removeItem(this.prefix + key);
  }
}

export class MemoryBackend implements KVBackend {
  private map = new Map<string, string>();
  get(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.map.set(key, value);
  }
  remove(key: string): void {
    this.map.delete(key);
  }
}

// --- serializzazione ArrayBuffer ↔ base64 ---

export function abToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function b64ToAb(s: string): ArrayBuffer {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function serializeKeyPair(kp: KeyPairType): string {
  return JSON.stringify({ p: abToB64(kp.pubKey), s: abToB64(kp.privKey) });
}

function deserializeKeyPair(s: string | null): KeyPairType | undefined {
  if (!s) return undefined;
  const { p, s: priv } = JSON.parse(s) as { p: string; s: string };
  return { pubKey: b64ToAb(p), privKey: b64ToAb(priv) };
}

export class SignalStore implements StorageType {
  constructor(private kv: KVBackend) {}

  // --- identità locale ---

  setIdentityKeyPair(kp: KeyPairType): void {
    this.kv.set("identity", serializeKeyPair(kp));
  }
  async getIdentityKeyPair(): Promise<KeyPairType | undefined> {
    return deserializeKeyPair(this.kv.get("identity"));
  }
  setLocalRegistrationId(id: number): void {
    this.kv.set("registrationId", String(id));
  }
  async getLocalRegistrationId(): Promise<number | undefined> {
    const v = this.kv.get("registrationId");
    return v === null ? undefined : Number(v);
  }

  // --- identità remote (trust on first use) ---

  async isTrustedIdentity(
    identifier: string,
    identityKey: ArrayBuffer,
    _direction: Direction
  ): Promise<boolean> {
    const known = this.kv.get(`trust:${identifier}`);
    if (known === null) return true; // prima volta: fidati e memorizza al save
    return known === abToB64(identityKey);
  }

  async saveIdentity(encodedAddress: string, publicKey: ArrayBuffer): Promise<boolean> {
    const name = encodedAddress.split(".")[0];
    const old = this.kv.get(`trust:${name}`);
    const next = abToB64(publicKey);
    this.kv.set(`trust:${name}`, next);
    return old !== null && old !== next; // true = identità cambiata
  }

  // --- pre-key monouso ---

  async loadPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    return deserializeKeyPair(this.kv.get(`prekey:${keyId}`));
  }
  async storePreKey(keyId: string | number, keyPair: KeyPairType): Promise<void> {
    this.kv.set(`prekey:${keyId}`, serializeKeyPair(keyPair));
  }
  async removePreKey(keyId: string | number): Promise<void> {
    this.kv.remove(`prekey:${keyId}`);
  }

  // --- signed pre-key ---

  async loadSignedPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    return deserializeKeyPair(this.kv.get(`signedprekey:${keyId}`));
  }
  async storeSignedPreKey(keyId: string | number, keyPair: KeyPairType): Promise<void> {
    this.kv.set(`signedprekey:${keyId}`, serializeKeyPair(keyPair));
  }
  async removeSignedPreKey(keyId: string | number): Promise<void> {
    this.kv.remove(`signedprekey:${keyId}`);
  }

  // --- sessioni (il record è già una stringa serializzata) ---

  async storeSession(encodedAddress: string, record: string): Promise<void> {
    this.kv.set(`session:${encodedAddress}`, record);
  }
  async loadSession(encodedAddress: string): Promise<string | undefined> {
    return this.kv.get(`session:${encodedAddress}`) ?? undefined;
  }

  // --- contatori per gli id delle pre-key ---

  nextCounter(name: string): number {
    const v = Number(this.kv.get(`counter:${name}`) ?? "0") + 1;
    this.kv.set(`counter:${name}`, String(v));
    return v;
  }
}
