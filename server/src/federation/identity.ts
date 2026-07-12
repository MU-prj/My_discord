import crypto from "crypto";
import fs from "fs";
import path from "path";
import { config } from "../config";

/**
 * Identità crittografica dell'istanza per la federazione.
 *
 * Ogni istanza Nebula ha una coppia di chiavi Ed25519. Le attività
 * server-to-server sono firmate con la privata e verificate dai partner con
 * la pubblica pubblicata su /.well-known/nebula. La chiave privata non lascia
 * mai il server; qui viene caricata da INSTANCE_SIGNING_KEY (JWK privata in
 * base64url) oppure generata e persistita su disco al primo avvio.
 */

export interface InstanceKeys {
  publicJwk: crypto.JsonWebKey;
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
}

let keys: InstanceKeys | null = null;

function keyFilePath(): string {
  return process.env.INSTANCE_KEY_FILE ?? path.join(process.cwd(), ".nebula-instance-key.json");
}

function fromPrivateJwk(jwk: crypto.JsonWebKey): InstanceKeys {
  const privateKey = crypto.createPrivateKey({ key: jwk, format: "jwk" });
  const publicJwk = { ...jwk };
  delete (publicJwk as Record<string, unknown>).d; // rimuovi la componente privata
  const publicKey = crypto.createPublicKey({ key: publicJwk, format: "jwk" });
  return { publicJwk, privateKey, publicKey };
}

export function loadInstanceKeys(): InstanceKeys {
  if (keys) return keys;

  const fromEnv = process.env.INSTANCE_SIGNING_KEY;
  if (fromEnv) {
    const jwk = JSON.parse(Buffer.from(fromEnv, "base64url").toString()) as crypto.JsonWebKey;
    keys = fromPrivateJwk(jwk);
    return keys;
  }

  const file = keyFilePath();
  if (fs.existsSync(file)) {
    const jwk = JSON.parse(fs.readFileSync(file, "utf8")) as crypto.JsonWebKey;
    keys = fromPrivateJwk(jwk);
    return keys;
  }

  // Prima esecuzione: genera e persisti (chmod 600).
  const pair = crypto.generateKeyPairSync("ed25519");
  const jwk = pair.privateKey.export({ format: "jwk" }) as crypto.JsonWebKey;
  try {
    fs.writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  } catch (e) {
    console.warn("⚠️  Impossibile persistere la chiave d'istanza:", (e as Error).message);
  }
  console.log("🔑 Generata nuova identità di federazione per", config.federation.domain);
  keys = fromPrivateJwk(jwk);
  return keys;
}

/**
 * Serializzazione JSON canonica e deterministica: chiavi ordinate
 * ricorsivamente, nessuno spazio. Garantisce che firmatario e verificatore
 * lavorino sugli stessi byte.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keysSorted = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keysSorted.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export function signPayload(payload: unknown, privateKey: crypto.KeyObject): string {
  const data = Buffer.from(canonicalize(payload));
  return crypto.sign(null, data, privateKey).toString("base64url");
}

export function verifyPayload(
  payload: unknown,
  signatureB64: string,
  publicJwk: crypto.JsonWebKey
): boolean {
  try {
    const publicKey = crypto.createPublicKey({ key: publicJwk, format: "jwk" });
    const data = Buffer.from(canonicalize(payload));
    return crypto.verify(null, data, publicKey, Buffer.from(signatureB64, "base64url"));
  } catch {
    return false;
  }
}
