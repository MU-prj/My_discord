import { describe, it, expect } from "vitest";
import {
  generateChainKey,
  advanceChain,
  messageKeyRaw,
  sealSenderMessage,
  parseSenderMessage,
  openWithMessageKey,
  ratchetTo,
  GSK_PREFIX,
} from "../src/e2ee/senderkey-crypto";

describe("sender keys — forward secrecy nei gruppi", () => {
  it("sigilla e apre un messaggio con la catena", async () => {
    const ck = generateChainKey();
    const content = await sealSenderMessage(42, 0, ck, "riunione alle 21 🛰️");
    expect(content.startsWith(GSK_PREFIX)).toBe(true);
    const parsed = parseSenderMessage(content);
    expect(parsed.keyId).toBe(42);
    expect(parsed.counter).toBe(0);
    const mk = await messageKeyRaw(ck);
    expect(await openWithMessageKey(mk, parsed.body)).toBe("riunione alle 21 🛰️");
  });

  it("la catena è deterministica e avanza in avanti", async () => {
    const ck0 = generateChainKey();
    const a = await advanceChain(ck0);
    const b = await advanceChain(ck0);
    expect(a).toBe(b); // stessa derivazione
    expect(a).not.toBe(ck0);
    // chiavi messaggio diverse a ogni passo
    const mk0 = await messageKeyRaw(ck0);
    const mk1 = await messageKeyRaw(a);
    expect(Buffer.from(mk0).toString("hex")).not.toBe(Buffer.from(mk1).toString("hex"));
  });

  it("il ricevente ratchetta in avanti e legge una sequenza di messaggi", async () => {
    // Mittente
    let senderCk = generateChainKey();
    const initialCk = senderCk;
    const sent: string[] = [];
    for (let i = 0; i < 5; i++) {
      sent.push(await sealSenderMessage(7, i, senderCk, `msg ${i}`));
      senderCk = await advanceChain(senderCk);
    }
    // Ricevente: parte dallo stato iniziale {ck: initialCk, counter: 0}
    let ck = initialCk;
    let counter = 0;
    for (let i = 0; i < 5; i++) {
      const parsed = parseSenderMessage(sent[i]);
      const { targetKey, nextChain, nextCounter } = await ratchetTo(ck, counter, parsed.counter);
      expect(await openWithMessageKey(targetKey, parsed.body)).toBe(`msg ${i}`);
      ck = nextChain;
      counter = nextCounter;
    }
  });

  it("messaggi fuori ordine: le chiavi saltate aprono i messaggi arretrati", async () => {
    let senderCk = generateChainKey();
    const initialCk = senderCk;
    const sent: string[] = [];
    for (let i = 0; i < 4; i++) {
      sent.push(await sealSenderMessage(7, i, senderCk, `msg ${i}`));
      senderCk = await advanceChain(senderCk);
    }
    // Arriva prima il messaggio 3: si saltano 0,1,2
    const p3 = parseSenderMessage(sent[3]);
    const { targetKey, skipped } = await ratchetTo(initialCk, 0, p3.counter);
    expect(await openWithMessageKey(targetKey, p3.body)).toBe("msg 3");
    expect(skipped.map((s) => s.counter)).toEqual([0, 1, 2]);
    // Le chiavi saltate aprono i messaggi arrivati in ritardo
    const p1 = parseSenderMessage(sent[1]);
    expect(await openWithMessageKey(skipped[1].mkRaw, p1.body)).toBe("msg 1");
  });

  it("forward secrecy: lo stato attuale non apre i messaggi passati", async () => {
    const ck0 = generateChainKey();
    const m0 = await sealSenderMessage(7, 0, ck0, "passato");
    const ck1 = await advanceChain(ck0); // lo stato compromesso è ck1
    const parsed = parseSenderMessage(m0);
    const mkFromCompromised = await messageKeyRaw(ck1);
    await expect(openWithMessageKey(mkFromCompromised, parsed.body)).rejects.toThrow();
  });

  it("rifiuta salti eccessivi e contatori regrediti", async () => {
    const ck = generateChainKey();
    await expect(ratchetTo(ck, 0, 500)).rejects.toThrow();
    await expect(ratchetTo(ck, 10, 5)).rejects.toThrow();
  });
});
