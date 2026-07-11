import {
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
  FingerprintGenerator,
} from "@privacyresearch/libsignal-protocol-typescript";
import { api } from "../api";
import type { User } from "../types";
import { SignalStore, LocalStorageBackend, abToB64, b64ToAb } from "./signal-store";
import { historyGet, historyPut } from "./history-cache";

/**
 * Forward secrecy sulle DM con il protocollo Signal (X3DH + Double Ratchet).
 *
 * Semantica fedele a Signal:
 *  - il server distribuisce solo pre-key bundle pubblici e archivia ciphertext
 *    a ratchet, decifrabile UNA SOLA VOLTA dal destinatario;
 *  - la cronologia leggibile vive nella cache locale del dispositivo
 *    (chi invia salva il proprio testo, chi riceve lo salva dopo la decifratura);
 *  - su un dispositivo nuovo i vecchi messaggi FS non sono recuperabili — by design.
 *
 * Formato messaggio: "sig1:<tipo>:<base64>" dove tipo 3 = PreKeyWhisperMessage
 * (apre la sessione) e tipo 1 = WhisperMessage. Il plaintext è un envelope JSON
 * { t: testo, a?: [{ id, k }] } con la chiave AES casuale di ogni allegato.
 */

export const SIG_PREFIX = "sig1:";
const PREKEY_BATCH = 20;

let store: SignalStore | null = null;
let meId: string | null = null;
const inflight = new Map<string, Promise<string>>();
// Memo degli status remoti (evita richieste ripetute per gli stessi utenti)
const statusCache = new Map<string, Promise<{ available: boolean; identityKey: string | null }>>();

export function getSignalMeId(): string | null {
  return meId;
}

function addressOf(userId: string): SignalProtocolAddress {
  return new SignalProtocolAddress(userId, 1);
}

export function signalStatusOf(
  userId: string
): Promise<{ available: boolean; identityKey: string | null }> {
  let cached = statusCache.get(userId);
  if (!cached) {
    cached = api
      .get(`/signal/status/${userId}`)
      .then(({ data }) => ({
        available: Boolean(data.available),
        identityKey: (data.identityKey as string | null) ?? null,
      }))
      .catch(() => {
        statusCache.delete(userId);
        return { available: false, identityKey: null };
      });
    statusCache.set(userId, cached);
  }
  return cached;
}

/** Inizializza l'identità Signal del dispositivo e pubblica/ricarica le pre-key. */
export async function initSignal(userId: string): Promise<void> {
  meId = userId;
  store = new SignalStore(new LocalStorageBackend(`nebula:signal:${userId}:`));

  let identity = await store.getIdentityKeyPair();
  let registrationId = await store.getLocalRegistrationId();
  if (!identity || registrationId === undefined) {
    identity = await KeyHelper.generateIdentityKeyPair();
    registrationId = KeyHelper.generateRegistrationId();
    store.setIdentityKeyPair(identity);
    store.setLocalRegistrationId(registrationId);
  }

  // Pubblica il bundle se manca o se le pre-key monouso scarseggiano.
  const { data } = await api.get(`/signal/status/${userId}`);
  if (data.available && data.preKeysRemaining >= 5) return;

  const signedId = store.nextCounter("signedPreKey");
  const signed = await KeyHelper.generateSignedPreKey(identity, signedId);
  await store.storeSignedPreKey(signedId, signed.keyPair);

  const preKeys: { keyId: number; pubKey: string }[] = [];
  for (let i = 0; i < PREKEY_BATCH; i++) {
    const keyId = store.nextCounter("preKey");
    const pre = await KeyHelper.generatePreKey(keyId);
    await store.storePreKey(keyId, pre.keyPair);
    preKeys.push({ keyId, pubKey: abToB64(pre.keyPair.pubKey) });
  }

  await api.put("/signal/keys", {
    registrationId,
    identityKey: abToB64(identity.pubKey),
    signedPreKey: {
      keyId: signedId,
      pubKey: abToB64(signed.keyPair.pubKey),
      signature: abToB64(signed.signature),
    },
    preKeys,
  });
}

/** Cifra `plaintext` per `partnerId` sulla sessione pairwise ("sig1:<tipo>:<b64>"). */
export async function pairwiseEncrypt(partnerId: string, plaintext: string): Promise<string> {
  if (!store) throw new Error("Signal non inizializzato");
  await ensureSession(partnerId);
  const cipher = new SessionCipher(store, addressOf(partnerId));
  const msg = await cipher.encrypt(new TextEncoder().encode(plaintext).buffer as ArrayBuffer);
  return `${SIG_PREFIX}${msg.type}:${btoa(msg.body ?? "")}`;
}

/** Decifra un payload pairwise proveniente da `fromId` (consuma il ratchet: one-shot). */
export async function pairwiseDecrypt(fromId: string, content: string): Promise<string> {
  if (!store) throw new Error("Signal non inizializzato");
  const sep = content.indexOf(":", SIG_PREFIX.length);
  const type = Number(content.slice(SIG_PREFIX.length, sep));
  const body = atob(content.slice(sep + 1));
  const cipher = new SessionCipher(store, addressOf(fromId));
  const buf =
    type === 3
      ? await cipher.decryptPreKeyWhisperMessage(body, "binary")
      : await cipher.decryptWhisperMessage(body, "binary");
  return new TextDecoder().decode(buf);
}

async function ensureSession(partnerId: string): Promise<void> {
  if (!store) throw new Error("Signal non inizializzato");
  const addr = addressOf(partnerId);
  if (await store.loadSession(addr.toString())) return;
  const { data } = await api.get(`/signal/bundle/${partnerId}`);
  const builder = new SessionBuilder(store, addr);
  await builder.processPreKey({
    registrationId: data.registrationId,
    identityKey: b64ToAb(data.identityKey),
    signedPreKey: {
      keyId: data.signedPreKey.keyId,
      publicKey: b64ToAb(data.signedPreKey.pubKey),
      signature: b64ToAb(data.signedPreKey.signature),
    },
    ...(data.preKey
      ? { preKey: { keyId: data.preKey.keyId, publicKey: b64ToAb(data.preKey.pubKey) } }
      : {}),
  });
}

export interface SignalChannel {
  partnerId: string;
  encrypt(plaintext: string): Promise<string>;
  /** Decifra (una sola volta, poi cache locale) il messaggio `msgId`. */
  decrypt(msgId: string, authorId: string, content: string): Promise<string>;
  /** Salva in cache il testo di un messaggio appena inviato da questo dispositivo. */
  cacheSent(msgId: string, plaintext: string): void;
}

/** Canale Signal verso `partner`, se ha pubblicato un bundle (altrimenti null). */
export async function signalChannelFor(partner: User): Promise<SignalChannel | null> {
  if (!store || !meId || partner.id === meId) return null;
  if (!(await signalStatusOf(partner.id)).available) return null;
  const partnerId = partner.id;

  return {
    partnerId,

    encrypt(plaintext: string): Promise<string> {
      return pairwiseEncrypt(partnerId, plaintext);
    },

    async decrypt(msgId: string, authorId: string, content: string): Promise<string> {
      const cached = await historyGet(msgId);
      if (cached !== null) return cached;
      if (authorId === meId) {
        // Inviato da un altro mio dispositivo: il ratchet è indirizzato al partner.
        throw new Error("history-unavailable");
      }
      let pending = inflight.get(msgId);
      if (!pending) {
        pending = (async () => {
          const plaintext = await pairwiseDecrypt(authorId, content);
          await historyPut(msgId, plaintext);
          return plaintext;
        })();
        inflight.set(msgId, pending);
        pending.finally(() => inflight.delete(msgId));
      }
      return pending;
    },

    cacheSent(msgId: string, plaintext: string): void {
      void historyPut(msgId, plaintext);
    },
  };
}

/**
 * Safety number ufficiale del protocollo (FingerprintGenerator di libsignal,
 * 5200 iterazioni come Signal): identico per i due lati, verifica l'identità
 * a ratchet e non quella statica v1.
 */
export async function signalFingerprintWith(partner: User): Promise<string | null> {
  if (!store || !meId) return null;
  const identity = await store.getIdentityKeyPair();
  if (!identity) return null;
  const status = await signalStatusOf(partner.id);
  if (!status.identityKey) return null;
  const generator = new FingerprintGenerator(5200);
  const digits = await generator.createFor(
    meId,
    identity.pubKey,
    partner.id,
    b64ToAb(status.identityKey)
  );
  return digits.replace(/(\d{5})(?=\d)/g, "$1 ").trim();
}

/** Envelope trasportato dentro il ratchet: testo + chiavi casuali degli allegati. */
export interface SignalEnvelope {
  t: string;
  a?: { id: string; k: string }[];
}

export function parseEnvelope(plaintext: string): SignalEnvelope {
  try {
    const parsed = JSON.parse(plaintext) as SignalEnvelope;
    if (typeof parsed.t === "string") return parsed;
  } catch {
    /* testo semplice */
  }
  return { t: plaintext };
}
