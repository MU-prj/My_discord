import { describe, it, expect } from "vitest";
import { initHistoryCache, historyGet, historyPut } from "../src/e2ee/history-cache";

describe("cache cronologia cifrata", () => {
  it("salva e rilegge plaintext cifrati con la chiave di dispositivo", async () => {
    await initHistoryCache("user-1", "segreto-di-dispositivo-abc");
    await historyPut("msg-1", "testo riservato 🛰️");
    expect(await historyGet("msg-1")).toBe("testo riservato 🛰️");
    expect(await historyGet("msg-inesistente")).toBeNull();
  });

  it("una chiave diversa non rilegge le voci precedenti", async () => {
    await initHistoryCache("user-1", "segreto-A");
    await historyPut("msg-2", "scritto con la chiave A");
    await initHistoryCache("user-1", "segreto-B");
    expect(await historyGet("msg-2")).toBeNull(); // GCM rifiuta, nessun plaintext
  });
});
