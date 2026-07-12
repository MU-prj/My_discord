import { describe, it, expect } from "vitest";
import crypto from "crypto";
import {
  canonicalize,
  signPayload,
  verifyPayload,
} from "../src/federation/identity";
import { parseFederatedAddress } from "../src/federation/address";

function newInstance() {
  const pair = crypto.generateKeyPairSync("ed25519");
  const privateJwk = pair.privateKey.export({ format: "jwk" }) as crypto.JsonWebKey;
  const publicJwk = { ...privateJwk };
  delete (publicJwk as Record<string, unknown>).d;
  return { privateKey: pair.privateKey, publicJwk };
}

describe("federazione — canonicalizzazione JSON", () => {
  it("ordina le chiavi ricorsivamente in modo deterministico", () => {
    const a = canonicalize({ b: 1, a: { d: 4, c: 3 } });
    const b = canonicalize({ a: { c: 3, d: 4 }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"c":3,"d":4},"b":1}');
  });

  it("gestisce array, null e stringhe con caratteri speciali", () => {
    expect(canonicalize({ x: [3, 1, 2], y: null, z: 'a"b' })).toBe('{"x":[3,1,2],"y":null,"z":"a\\"b"}');
  });

  it("ignora le proprietà undefined", () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe("federazione — firma Ed25519 delle attività", () => {
  const activity = {
    id: "act-1",
    type: "friend.request",
    from: "alice@nebula-a.example",
    to: "bob@nebula-b.example",
    createdAt: "2026-07-12T10:00:00.000Z",
    body: { e2eePublicKey: "pubkey-di-alice" },
  };

  it("firma e verifica un'attività valida", () => {
    const inst = newInstance();
    const sig = signPayload(activity, inst.privateKey);
    expect(verifyPayload(activity, sig, inst.publicJwk)).toBe(true);
  });

  it("rifiuta un'attività manomessa dopo la firma", () => {
    const inst = newInstance();
    const sig = signPayload(activity, inst.privateKey);
    const tampered = { ...activity, to: "eve@nebula-b.example" };
    expect(verifyPayload(tampered, sig, inst.publicJwk)).toBe(false);
  });

  it("rifiuta la firma di un'altra istanza", () => {
    const a = newInstance();
    const b = newInstance();
    const sig = signPayload(activity, a.privateKey);
    expect(verifyPayload(activity, sig, b.publicJwk)).toBe(false);
  });

  it("la firma è indipendente dall'ordine delle chiavi (canonica)", () => {
    const inst = newInstance();
    const sig = signPayload(activity, inst.privateKey);
    const reordered = {
      body: { e2eePublicKey: "pubkey-di-alice" },
      createdAt: "2026-07-12T10:00:00.000Z",
      to: "bob@nebula-b.example",
      from: "alice@nebula-a.example",
      type: "friend.request",
      id: "act-1",
    };
    expect(verifyPayload(reordered, sig, inst.publicJwk)).toBe(true);
  });
});

describe("federazione — parsing degli handle", () => {
  it("riconosce username@domain, con o senza @ iniziale", () => {
    expect(parseFederatedAddress("alice@nebula.example")?.handle).toBe("alice@nebula.example");
    expect(parseFederatedAddress("@bob@my.server.tld")?.username).toBe("bob");
    expect(parseFederatedAddress("  carla@x.co  ")?.domain).toBe("x.co");
  });

  it("normalizza il dominio in minuscolo ma preserva lo username", () => {
    const addr = parseFederatedAddress("Dave@Nebula.EXAMPLE");
    expect(addr?.domain).toBe("nebula.example");
    expect(addr?.username).toBe("Dave"); // gli username restano case-sensitive
    expect(addr?.handle).toBe("Dave@nebula.example");
  });

  it("rifiuta handle malformati", () => {
    for (const bad of ["", "nodomain", "a@b", "spazi @x.co", "user@nodot", "@@x.co"]) {
      expect(parseFederatedAddress(bad), bad).toBeNull();
    }
  });
});
