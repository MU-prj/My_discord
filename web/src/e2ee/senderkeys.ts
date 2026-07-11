import { api } from "../api";
import type { User } from "../types";
import {
  generateChainKey,
  advanceChain,
  sealSenderMessage,
  parseSenderMessage,
  openWithMessageKey,
  ratchetTo,
  GSK_PREFIX,
} from "./senderkey-crypto";
import {
  getSignalMeId,
  pairwiseEncrypt,
  pairwiseDecrypt,
  signalStatusOf,
  type SignalChannel,
} from "./signal";
import { historyGet, historyPut } from "./history-cache";
import { toBase64, fromBase64 } from "./primitives";

/**
 * Forward secrecy nei gruppi con sender keys (stile Signal).
 *
 * Ogni membro genera una catena hash per gruppo e la consegna agli altri
 * cifrata sulle sessioni Signal pairwise (mailbox one-shot sul server).
 * I messaggi avanzano la catena del mittente: compromettere lo stato attuale
 * non rivela i messaggi passati. Chi entra dopo riceve la catena dal punto
 * corrente: la cronologia precedente resta illeggibile — by design.
 */

interface OwnState {
  keyId: number;
  ck: string; // chain key base64
  counter: number;
}

interface RemoteState extends OwnState {}

const inflight = new Map<string, Promise<string>>();

function k(channelId: string, suffix: string): string {
  return `nebula:gsk:${getSignalMeId()}:${channelId}:${suffix}`;
}

function load<T>(key: string): T | null {
  const raw = localStorage.getItem(key);
  return raw ? (JSON.parse(raw) as T) : null;
}

function save(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

function ownState(channelId: string): OwnState {
  let own = load<OwnState>(k(channelId, "own"));
  if (!own) {
    own = { keyId: Math.floor(Math.random() * 0x7fffffff), ck: generateChainKey(), counter: 0 };
    save(k(channelId, "own"), own);
  }
  return own;
}

/** Ritira le sender key in attesa e aggiorna lo stato dei mittenti remoti. */
async function processInbox(channelId: string): Promise<void> {
  const { data } = await api.get(`/channels/${channelId}/senderkeys/inbox`);
  for (const delivery of data.deliveries as { fromId: string; payload: string }[]) {
    try {
      const incoming = JSON.parse(
        await pairwiseDecrypt(delivery.fromId, delivery.payload)
      ) as RemoteState;
      const existingKey = k(channelId, `from:${delivery.fromId}`);
      const existing = load<RemoteState>(existingKey);
      // Con la stessa keyId tieni lo stato più indietro (può avanzare da solo);
      // una keyId nuova sostituisce sempre.
      if (existing && existing.keyId === incoming.keyId && existing.counter <= incoming.counter) {
        continue;
      }
      save(existingKey, incoming);
    } catch {
      // sessione non allineata o payload corrotto: il mittente ridistribuirà
    }
  }
}

/** Consegna la mia sender key ai membri che non l'hanno ancora ricevuta. */
async function distributeOwnKey(channelId: string, others: User[]): Promise<void> {
  const own = ownState(channelId);
  const sentKey = k(channelId, "sent");
  let sent = load<{ keyId: number; to: string[] }>(sentKey);
  if (!sent || sent.keyId !== own.keyId) sent = { keyId: own.keyId, to: [] };
  const missing = others.filter((m) => !sent!.to.includes(m.id));
  if (missing.length === 0) return;
  const keys: { toId: string; payload: string }[] = [];
  for (const member of missing) {
    // Il nuovo membro riceve la catena dal punto corrente: niente cronologia.
    const payload = await pairwiseEncrypt(
      member.id,
      JSON.stringify({ keyId: own.keyId, ck: own.ck, counter: own.counter })
    );
    keys.push({ toId: member.id, payload });
  }
  await api.post(`/channels/${channelId}/senderkeys`, { keys });
  sent.to.push(...missing.map((m) => m.id));
  save(sentKey, sent);
}

/**
 * Canale a sender key per un gruppo: attivo solo se TUTTI i membri hanno
 * pubblicato un bundle Signal. Interfaccia identica al canale Signal delle DM.
 */
export async function senderKeyChannelFor(channel: {
  id: string;
  members?: User[];
}): Promise<SignalChannel | null> {
  const meId = getSignalMeId();
  if (!meId) return null;
  const others = (channel.members ?? []).filter((m) => m.id !== meId);
  if (others.length === 0) return null;
  const statuses = await Promise.all(others.map((m) => signalStatusOf(m.id)));
  if (statuses.some((s) => !s.available)) return null;

  await processInbox(channel.id);
  await distributeOwnKey(channel.id, others);
  const channelId = channel.id;

  return {
    partnerId: channelId,

    async encrypt(plaintext: string): Promise<string> {
      const own = ownState(channelId);
      const content = await sealSenderMessage(own.keyId, own.counter, own.ck, plaintext);
      // Avanza e persisti PRIMA di uscire: la chiave usata non è più derivabile.
      own.ck = await advanceChain(own.ck);
      own.counter += 1;
      save(k(channelId, "own"), own);
      return content;
    },

    async decrypt(msgId: string, authorId: string, content: string): Promise<string> {
      const cached = await historyGet(msgId);
      if (cached !== null) return cached;
      if (authorId === meId) throw new Error("history-unavailable");
      let pending = inflight.get(msgId);
      if (!pending) {
        pending = (async () => {
          const parsed = parseSenderMessage(content);
          const stateKey = k(channelId, `from:${authorId}`);
          let state = load<RemoteState>(stateKey);
          if (!state || state.keyId !== parsed.keyId) {
            await processInbox(channelId); // forse la consegna è in mailbox
            state = load<RemoteState>(stateKey);
          }
          if (!state || state.keyId !== parsed.keyId) throw new Error("sender-key-missing");

          let plaintext: string;
          if (parsed.counter < state.counter) {
            // Messaggio fuori ordine: usa la chiave saltata (one-shot)
            const skipKey = k(channelId, `skip:${authorId}:${parsed.keyId}:${parsed.counter}`);
            const mkB64 = localStorage.getItem(skipKey);
            if (!mkB64) throw new Error("message-key-consumed");
            plaintext = await openWithMessageKey(fromBase64(mkB64), parsed.body);
            localStorage.removeItem(skipKey);
          } else {
            const { targetKey, skipped, nextChain, nextCounter } = await ratchetTo(
              state.ck,
              state.counter,
              parsed.counter
            );
            for (const s of skipped) {
              localStorage.setItem(
                k(channelId, `skip:${authorId}:${parsed.keyId}:${s.counter}`),
                toBase64(s.mkRaw)
              );
            }
            plaintext = await openWithMessageKey(targetKey, parsed.body);
            save(stateKey, { keyId: parsed.keyId, ck: nextChain, counter: nextCounter });
          }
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

export { GSK_PREFIX };
