import { describe, it, expect } from "vitest";
import { canUpload, remainingBytes } from "../src/lib/quota";
import { PLANS } from "../src/config";

const GB = 1024n * 1024n * 1024n;

describe("quota cloud", () => {
  it("consente upload entro la quota FREE (1 GB)", () => {
    expect(canUpload("FREE", 0n, 500n * 1024n * 1024n)).toBe(true);
  });

  it("blocca upload oltre la quota FREE", () => {
    expect(canUpload("FREE", GB - 10n, 100n)).toBe(false);
  });

  it("accetta upload che riempie esattamente la quota", () => {
    expect(canUpload("FREE", 0n, PLANS.FREE.quotaBytes)).toBe(true);
  });

  it("rifiuta file di dimensione zero o negativa", () => {
    expect(canUpload("PRO", 0n, 0n)).toBe(false);
    expect(canUpload("PRO", 0n, -5n)).toBe(false);
  });

  it("PLUS ha 50 GB e PRO 250 GB", () => {
    expect(PLANS.PLUS.quotaBytes).toBe(50n * GB);
    expect(PLANS.PRO.quotaBytes).toBe(250n * GB);
  });

  it("remainingBytes non scende mai sotto zero", () => {
    expect(remainingBytes("FREE", 2n * GB)).toBe(0n);
    expect(remainingBytes("PLUS", 10n * GB)).toBe(40n * GB);
  });
});
