import { describe, it, expect } from "vitest";
import {
  generateIdentity,
  deriveConversationKey,
  encryptText,
  decryptText,
  encryptBytes,
  decryptBytes,
  safetyNumber,
} from "../src/e2ee/primitives";

describe("E2EE — primitive", () => {
  it("la derivazione ECDH è simmetrica: entrambi i lati ottengono la stessa chiave", async () => {
    const alice = await generateIdentity();
    const bob = await generateIdentity();
    const kAlice = await deriveConversationKey(alice.privateJwk, bob.publicJwk);
    const kBob = await deriveConversationKey(bob.privateJwk, alice.publicJwk);

    const msg = "Ciao dallo spazio profondo 🪐";
    const ct = await encryptText(kAlice, msg);
    expect(await decryptText(kBob, ct)).toBe(msg);
  });

  it("cifra e decifra testo unicode ed emoji", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const k = await deriveConversationKey(a.privateJwk, b.publicJwk);
    const msg = "àèìòù — 日本語 — 🚀🖖 righe\nmultiple";
    expect(await decryptText(k, await encryptText(k, msg))).toBe(msg);
  });

  it("lo stesso messaggio produce ciphertext diversi (IV casuale)", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const k = await deriveConversationKey(a.privateJwk, b.publicJwk);
    expect(await encryptText(k, "x")).not.toBe(await encryptText(k, "x"));
  });

  it("una terza identità non può decifrare", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const eve = await generateIdentity();
    const kAB = await deriveConversationKey(a.privateJwk, b.publicJwk);
    const kEve = await deriveConversationKey(eve.privateJwk, a.publicJwk);
    const ct = await encryptText(kAB, "segreto orbitale");
    await expect(decryptText(kEve, ct)).rejects.toThrow();
  });

  it("rifiuta payload manomessi o troppo corti", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const k = await deriveConversationKey(a.privateJwk, b.publicJwk);
    const ct = await encryptText(k, "integrità");
    const tampered = ct.slice(0, -4) + "AAAA";
    await expect(decryptText(k, tampered)).rejects.toThrow();
    await expect(decryptText(k, "QUJD")).rejects.toThrow();
  });

  it("cifra e decifra byte binari (file) mantenendoli identici", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const kA = await deriveConversationKey(a.privateJwk, b.publicJwk);
    const kB = await deriveConversationKey(b.privateJwk, a.publicJwk);
    const original = crypto.getRandomValues(new Uint8Array(4096)); // "file" casuale
    const cipher = await encryptBytes(kA, original);
    expect(cipher.length).toBe(original.length + 12 + 16); // IV + tag GCM
    const plain = new Uint8Array(await decryptBytes(kB, cipher));
    expect(plain).toEqual(original);
  });

  it("il safety number è simmetrico e formattato in 12 gruppi da 5 cifre", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const n1 = await safetyNumber(a.publicJwk, b.publicJwk);
    const n2 = await safetyNumber(b.publicJwk, a.publicJwk);
    expect(n1).toBe(n2);
    expect(n1).toMatch(/^(\d{5} ){11}\d{5}$/);
  });

  it("coppie di chiavi diverse producono safety number diversi", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const c = await generateIdentity();
    expect(await safetyNumber(a.publicJwk, b.publicJwk)).not.toBe(
      await safetyNumber(a.publicJwk, c.publicJwk)
    );
  });

  it("la JWK pubblica non contiene la componente privata", async () => {
    const id = await generateIdentity();
    expect(id.publicJwk.kty).toBe("EC");
    expect("d" in id.publicJwk).toBe(false);
    expect(id.privateJwk.d).toBeTruthy();
  });
});
