import { describe, it, expect } from "vitest";
import {
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from "@privacyresearch/libsignal-protocol-typescript";
import { SignalStore, MemoryBackend, abToB64, b64ToAb } from "../src/e2ee/signal-store";
import { parseEnvelope } from "../src/e2ee/signal";

const enc = new TextEncoder();
const dec = new TextDecoder();

async function makeUser(name: string) {
  const store = new SignalStore(new MemoryBackend());
  const identity = await KeyHelper.generateIdentityKeyPair();
  store.setIdentityKeyPair(identity);
  store.setLocalRegistrationId(KeyHelper.generateRegistrationId());
  return { name, store, identity, address: new SignalProtocolAddress(name, 1) };
}

/** Simula il server: costruisce il bundle pubblico di `user` (serializzato in base64). */
async function publishBundle(user: Awaited<ReturnType<typeof makeUser>>) {
  const signedId = user.store.nextCounter("signedPreKey");
  const signed = await KeyHelper.generateSignedPreKey(user.identity, signedId);
  await user.store.storeSignedPreKey(signedId, signed.keyPair);
  const preId = user.store.nextCounter("preKey");
  const pre = await KeyHelper.generatePreKey(preId);
  await user.store.storePreKey(preId, pre.keyPair);
  return {
    registrationId: (await user.store.getLocalRegistrationId())!,
    identityKey: abToB64(user.identity.pubKey),
    signedPreKey: {
      keyId: signedId,
      pubKey: abToB64(signed.keyPair.pubKey),
      signature: abToB64(signed.signature),
    },
    preKey: { keyId: preId, pubKey: abToB64(pre.keyPair.pubKey) },
  };
}

describe("protocollo Signal (X3DH + Double Ratchet) sul nostro store", () => {
  it("sessione completa: apertura, roundtrip e ratchet su più messaggi", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    const bundle = await publishBundle(bob);

    // Alice apre la sessione dal bundle (come dal nostro endpoint /signal/bundle)
    const builder = new SessionBuilder(alice.store, bob.address);
    await builder.processPreKey({
      registrationId: bundle.registrationId,
      identityKey: b64ToAb(bundle.identityKey),
      signedPreKey: {
        keyId: bundle.signedPreKey.keyId,
        publicKey: b64ToAb(bundle.signedPreKey.pubKey),
        signature: b64ToAb(bundle.signedPreKey.signature),
      },
      preKey: { keyId: bundle.preKey.keyId, publicKey: b64ToAb(bundle.preKey.pubKey) },
    });

    const aliceCipher = new SessionCipher(alice.store, bob.address);
    const bobCipher = new SessionCipher(bob.store, alice.address);

    // Primo messaggio: PreKeyWhisperMessage (tipo 3)
    const m1 = await aliceCipher.encrypt(enc.encode("primo contatto 🛰️").buffer as ArrayBuffer);
    expect(m1.type).toBe(3);
    expect(dec.decode(await bobCipher.decryptPreKeyWhisperMessage(m1.body!, "binary"))).toBe(
      "primo contatto 🛰️"
    );

    // Risposta e successivi: WhisperMessage (tipo 1), il ratchet avanza
    const m2 = await bobCipher.encrypt(enc.encode("ricevuto, passo").buffer as ArrayBuffer);
    expect(m2.type).toBe(1);
    expect(dec.decode(await aliceCipher.decryptWhisperMessage(m2.body!, "binary"))).toBe(
      "ricevuto, passo"
    );

    for (let i = 0; i < 3; i++) {
      const out = await aliceCipher.encrypt(enc.encode(`ping ${i}`).buffer as ArrayBuffer);
      const back =
        out.type === 3
          ? await bobCipher.decryptPreKeyWhisperMessage(out.body!, "binary")
          : await bobCipher.decryptWhisperMessage(out.body!, "binary");
      expect(dec.decode(back)).toBe(`ping ${i}`);
    }
  });

  it("le sessioni sopravvivono alla serializzazione dello store (persistenza)", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    const bundle = await publishBundle(bob);
    const builder = new SessionBuilder(alice.store, bob.address);
    await builder.processPreKey({
      registrationId: bundle.registrationId,
      identityKey: b64ToAb(bundle.identityKey),
      signedPreKey: {
        keyId: bundle.signedPreKey.keyId,
        publicKey: b64ToAb(bundle.signedPreKey.pubKey),
        signature: b64ToAb(bundle.signedPreKey.signature),
      },
      preKey: { keyId: bundle.preKey.keyId, publicKey: b64ToAb(bundle.preKey.pubKey) },
    });

    // Ogni scambio usa un SessionCipher NUOVO sullo stesso store: se la
    // serializzazione delle sessioni fosse rotta, questi passaggi fallirebbero.
    const m1 = await new SessionCipher(alice.store, bob.address).encrypt(
      enc.encode("a").buffer as ArrayBuffer
    );
    await new SessionCipher(bob.store, alice.address).decryptPreKeyWhisperMessage(m1.body!, "binary");
    // Bob risponde: da qui la sessione di Alice è confermata
    const reply = await new SessionCipher(bob.store, alice.address).encrypt(
      enc.encode("ok").buffer as ArrayBuffer
    );
    expect(
      dec.decode(
        await new SessionCipher(alice.store, bob.address).decryptWhisperMessage(reply.body!, "binary")
      )
    ).toBe("ok");
    const m2 = await new SessionCipher(alice.store, bob.address).encrypt(
      enc.encode("b").buffer as ArrayBuffer
    );
    expect(m2.type).toBe(1); // sessione confermata e ricaricata dallo store
    const pt = await new SessionCipher(bob.store, alice.address).decryptWhisperMessage(
      m2.body!,
      "binary"
    );
    expect(dec.decode(pt)).toBe("b");
  });

  it("un estraneo con un altro store non può decifrare", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    const eve = await makeUser("eve");
    const bundle = await publishBundle(bob);
    const builder = new SessionBuilder(alice.store, bob.address);
    await builder.processPreKey({
      registrationId: bundle.registrationId,
      identityKey: b64ToAb(bundle.identityKey),
      signedPreKey: {
        keyId: bundle.signedPreKey.keyId,
        publicKey: b64ToAb(bundle.signedPreKey.pubKey),
        signature: b64ToAb(bundle.signedPreKey.signature),
      },
      preKey: { keyId: bundle.preKey.keyId, publicKey: b64ToAb(bundle.preKey.pubKey) },
    });
    const m = await new SessionCipher(alice.store, bob.address).encrypt(
      enc.encode("segreto").buffer as ArrayBuffer
    );
    await expect(
      new SessionCipher(eve.store, alice.address).decryptPreKeyWhisperMessage(m.body!, "binary")
    ).rejects.toThrow();
  });

  it("trust on first use: il cambio di identità remota viene segnalato", async () => {
    const store = new SignalStore(new MemoryBackend());
    const id1 = await KeyHelper.generateIdentityKeyPair();
    const id2 = await KeyHelper.generateIdentityKeyPair();
    expect(await store.saveIdentity("mario.1", id1.pubKey)).toBe(false); // prima volta
    expect(await store.isTrustedIdentity("mario", id1.pubKey, 1 as never)).toBe(true);
    expect(await store.isTrustedIdentity("mario", id2.pubKey, 1 as never)).toBe(false);
    expect(await store.saveIdentity("mario.1", id2.pubKey)).toBe(true); // cambiata!
  });

  it("l'envelope trasporta testo e chiavi degli allegati", () => {
    const env = parseEnvelope(JSON.stringify({ t: "guarda!", a: [{ id: "att1", k: "a2V5" }] }));
    expect(env.t).toBe("guarda!");
    expect(env.a?.[0]).toEqual({ id: "att1", k: "a2V5" });
    // testo semplice non-JSON → envelope col solo testo
    expect(parseEnvelope("ciao").t).toBe("ciao");
  });
});
