import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";

/**
 * Distribuzione delle chiavi del protocollo Signal (X3DH).
 *
 * Il server è un semplice "postino" di materiale PUBBLICO:
 *  - ogni utente pubblica identità, signed pre-key e un lotto di pre-key monouso;
 *  - chi vuole aprire una sessione richiede il bundle del partner: la pre-key
 *    monouso viene consegnata una volta sola (e cancellata) per garantire
 *    la proprietà di forward secrecy dell'X3DH.
 * Nessuna chiave privata o di sessione transita mai da qui.
 */
export const signalRouter = Router();
signalRouter.use(requireAuth);

const b64 = z.string().min(8).max(400);

const uploadSchema = z.object({
  registrationId: z.number().int().min(0),
  identityKey: b64,
  signedPreKey: z.object({ keyId: z.number().int().min(0), pubKey: b64, signature: b64 }),
  preKeys: z.array(z.object({ keyId: z.number().int().min(0), pubKey: b64 })).min(1).max(200),
});

// Pubblica (o rinnova) il bundle: sostituisce identità e ricarica le pre-key.
signalRouter.put("/keys", async (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Bundle Signal non valido" });
    return;
  }
  const me = req.auth!.sub;
  const { registrationId, identityKey, signedPreKey, preKeys } = parsed.data;
  await prisma.$transaction([
    prisma.signalIdentity.upsert({
      where: { userId: me },
      update: {
        registrationId,
        identityKey,
        signedPreKeyId: signedPreKey.keyId,
        signedPreKey: signedPreKey.pubKey,
        signedPreKeySig: signedPreKey.signature,
      },
      create: {
        userId: me,
        registrationId,
        identityKey,
        signedPreKeyId: signedPreKey.keyId,
        signedPreKey: signedPreKey.pubKey,
        signedPreKeySig: signedPreKey.signature,
      },
    }),
    prisma.signalPreKey.deleteMany({ where: { userId: me } }),
    prisma.signalPreKey.createMany({
      data: preKeys.map((k) => ({ userId: me, keyId: k.keyId, pubKey: k.pubKey })),
    }),
  ]);
  res.json({ ok: true });
});

// Ha pubblicato un bundle? (non consuma pre-key; identityKey serve al
// safety number, è materiale pubblico)
signalRouter.get("/status/:userId", async (req, res) => {
  const identity = await prisma.signalIdentity.findUnique({
    where: { userId: req.params.userId },
    select: { userId: true, identityKey: true },
  });
  const remaining = identity
    ? await prisma.signalPreKey.count({ where: { userId: req.params.userId } })
    : 0;
  res.json({
    available: Boolean(identity),
    preKeysRemaining: remaining,
    identityKey: identity?.identityKey ?? null,
  });
});

// Bundle X3DH per aprire una sessione: consuma UNA pre-key monouso.
signalRouter.get("/bundle/:userId", async (req, res) => {
  const identity = await prisma.signalIdentity.findUnique({
    where: { userId: req.params.userId },
  });
  if (!identity) {
    res.status(404).json({ error: "Nessun bundle Signal per questo utente" });
    return;
  }
  // Preleva e cancella atomicamente una pre-key monouso (se esaurite, il
  // protocollo consente comunque la sessione senza: meno protezione X3DH).
  const preKey = await prisma.$transaction(async (tx) => {
    const k = await tx.signalPreKey.findFirst({
      where: { userId: identity.userId },
      orderBy: { keyId: "asc" },
    });
    if (k) await tx.signalPreKey.delete({ where: { id: k.id } });
    return k;
  });
  res.json({
    registrationId: identity.registrationId,
    identityKey: identity.identityKey,
    signedPreKey: {
      keyId: identity.signedPreKeyId,
      pubKey: identity.signedPreKey,
      signature: identity.signedPreKeySig,
    },
    preKey: preKey ? { keyId: preKey.keyId, pubKey: preKey.pubKey } : null,
  });
});
