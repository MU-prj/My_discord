/**
 * Primitive delle sender key (forward secrecy nei gruppi, stile Signal).
 *
 * Ogni mittente ha, per gruppo, una catena hash:
 *   chiave messaggio  mk_i = HMAC-SHA256(ck_i, 0x01)
 *   catena successiva ck_{i+1} = HMAC-SHA256(ck_i, 0x02)
 * La catena avanza a ogni messaggio e non si può tornare indietro: chi
 * compromette lo stato attuale non legge i messaggi precedenti.
 */

import { encryptBytes, decryptBytes, importGroupKey, toBase64, fromBase64 } from "./primitives";

const MK_LABEL = new Uint8Array([0x01]);
const CK_LABEL = new Uint8Array([0x02]);

async function hmac(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data as BufferSource));
}

export function generateChainKey(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

/** Catena successiva: ck_{i+1} = HMAC(ck_i, 0x02). */
export async function advanceChain(chainKeyB64: string): Promise<string> {
  return toBase64(await hmac(fromBase64(chainKeyB64), CK_LABEL));
}

/** Chiave del messaggio corrente (byte grezzi): mk_i = HMAC(ck_i, 0x01). */
export async function messageKeyRaw(chainKeyB64: string): Promise<Uint8Array> {
  return hmac(fromBase64(chainKeyB64), MK_LABEL);
}

async function aesKeyFromRaw(raw: Uint8Array): Promise<CryptoKey> {
  const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
  return importGroupKey(buffer);
}

export const GSK_PREFIX = "gsk1:";

/** Cifra con la chiave corrente della catena: "gsk1:<keyId>:<counter>:<base64>". */
export async function sealSenderMessage(
  keyId: number,
  counter: number,
  chainKeyB64: string,
  plaintext: string
): Promise<string> {
  const mk = await aesKeyFromRaw(await messageKeyRaw(chainKeyB64));
  const sealed = await encryptBytes(mk, new TextEncoder().encode(plaintext));
  return `${GSK_PREFIX}${keyId}:${counter}:${toBase64(sealed)}`;
}

export interface ParsedSenderMessage {
  keyId: number;
  counter: number;
  body: Uint8Array;
}

export function parseSenderMessage(content: string): ParsedSenderMessage {
  const parts = content.slice(GSK_PREFIX.length).split(":");
  if (parts.length !== 3) throw new Error("Formato gsk1 non valido");
  return { keyId: Number(parts[0]), counter: Number(parts[1]), body: fromBase64(parts[2]) };
}

export async function openWithMessageKey(mkRaw: Uint8Array, body: Uint8Array): Promise<string> {
  const mk = await aesKeyFromRaw(mkRaw);
  return new TextDecoder().decode(await decryptBytes(mk, body));
}

/**
 * Avanza la catena da `fromCounter` fino a `toCounter` incluso, restituendo
 * le chiavi messaggio saltate (per i messaggi fuori ordine), la chiave del
 * messaggio richiesto e la catena aggiornata (posizionata su toCounter+1).
 */
export async function ratchetTo(
  chainKeyB64: string,
  fromCounter: number,
  toCounter: number,
  maxSkip = 200
): Promise<{ targetKey: Uint8Array; skipped: { counter: number; mkRaw: Uint8Array }[]; nextChain: string; nextCounter: number }> {
  if (toCounter < fromCounter) throw new Error("Contatore già superato");
  if (toCounter - fromCounter > maxSkip) throw new Error("Troppi messaggi saltati");
  let ck = chainKeyB64;
  const skipped: { counter: number; mkRaw: Uint8Array }[] = [];
  for (let c = fromCounter; c < toCounter; c++) {
    skipped.push({ counter: c, mkRaw: await messageKeyRaw(ck) });
    ck = await advanceChain(ck);
  }
  const targetKey = await messageKeyRaw(ck);
  const nextChain = await advanceChain(ck);
  return { targetKey, skipped, nextChain, nextCounter: toCounter + 1 };
}
