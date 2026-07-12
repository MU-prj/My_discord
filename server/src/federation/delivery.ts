import type { JsonWebKey } from "crypto";
import { prisma } from "../lib/prisma";
import { config } from "../config";
import { loadInstanceKeys, signPayload, verifyPayload } from "./identity";

/**
 * Trasporto server-to-server della federazione.
 *
 * Scoperta: GET https://<domain>/.well-known/nebula → { domain, publicKey, ... }.
 * Consegna: POST https://<domain>/api/federation/inbox con un'attività firmata.
 * Le attività in arrivo sono verificate con la chiave pubblica dell'istanza
 * mittente (recuperata/cachata via scoperta).
 */

export interface WellKnown {
  software: string;
  version: string;
  domain: string;
  publicKey: Record<string, unknown>; // JWK Ed25519 pubblica
  inbox: string;
}

export type ActivityType =
  | "friend.request"
  | "friend.accept"
  | "friend.decline"
  | "dm.message"
  | "key.announce";

export interface Activity {
  id: string;
  type: ActivityType;
  from: string; // handle mittente: username@domain
  to: string; // handle destinatario: username@domain
  createdAt: string;
  body: Record<string, unknown>;
}

export interface SignedActivity {
  activity: Activity;
  signature: string;
  origin: string; // dominio dell'istanza firmataria
}

function baseUrl(domain: string): string {
  return `${config.federation.scheme}://${domain}`;
}

/** Scopre (e cachea) un'istanza remota tramite il suo /.well-known/nebula. */
export async function discoverInstance(domain: string): Promise<WellKnown | null> {
  try {
    const res = await fetch(`${baseUrl(domain)}/.well-known/nebula`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const wk = (await res.json()) as WellKnown;
    if (!wk.publicKey || wk.domain?.toLowerCase() !== domain.toLowerCase()) return null;
    await prisma.federatedInstance.upsert({
      where: { domain },
      update: {
        publicKey: JSON.stringify(wk.publicKey),
        softwareName: wk.software,
        version: wk.version,
      },
      create: {
        domain,
        publicKey: JSON.stringify(wk.publicKey),
        softwareName: wk.software,
        version: wk.version,
      },
    });
    return wk;
  } catch {
    return null;
  }
}

async function instancePublicKey(domain: string): Promise<Record<string, unknown> | null> {
  const cached = await prisma.federatedInstance.findUnique({ where: { domain } });
  if (cached) return JSON.parse(cached.publicKey) as Record<string, unknown>;
  const wk = await discoverInstance(domain);
  return wk ? wk.publicKey : null;
}

/** Firma un'attività con la chiave di questa istanza. */
export function signActivity(activity: Activity): SignedActivity {
  const { privateKey } = loadInstanceKeys();
  return {
    activity,
    signature: signPayload(activity, privateKey),
    origin: config.federation.domain,
  };
}

/** Verifica un'attività in arrivo contro la chiave pubblica dell'istanza di origine. */
export async function verifyIncoming(signed: SignedActivity): Promise<boolean> {
  const fromDomain = signed.activity.from.split("@")[1];
  // L'origine dichiarata deve combaciare con il dominio del mittente.
  if (!fromDomain || fromDomain.toLowerCase() !== signed.origin.toLowerCase()) return false;
  const jwk = await instancePublicKey(signed.origin);
  if (!jwk) return false;
  return verifyPayload(signed.activity, signed.signature, jwk as JsonWebKey);
}

/** Consegna un'attività firmata all'inbox dell'istanza del destinatario. */
export async function deliver(activity: Activity): Promise<boolean> {
  const toDomain = activity.to.split("@")[1];
  if (!toDomain) return false;
  const wk = await discoverInstance(toDomain);
  const inbox = wk?.inbox ?? `${baseUrl(toDomain)}/api/federation/inbox`;
  try {
    const res = await fetch(inbox, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(signActivity(activity)),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
