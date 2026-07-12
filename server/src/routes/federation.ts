import { Router } from "express";
import crypto from "crypto";
import type { Server } from "socket.io";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { config } from "../config";
import { requireAuth } from "../middleware/auth";
import { loadInstanceKeys } from "../federation/identity";
import {
  parseFederatedAddress,
  isLocalDomain,
  localHandle,
} from "../federation/address";
import {
  deliver,
  discoverInstance,
  verifyIncoming,
  type Activity,
  type SignedActivity,
} from "../federation/delivery";
import { applyActivity } from "../federation/inbox";

/**
 * Rotte di federazione:
 *  - /.well-known/nebula   scoperta pubblica dell'istanza (montata a parte)
 *  - POST /inbox           ricezione attività firmate da altre istanze
 *  - le altre richiedono auth: sono le API che il CLIENT locale usa per
 *    federarsi (aggiungere amici remoti, mandare DM federate, leggerle).
 */

// --- Endpoint pubblico di scoperta (montato su /.well-known/nebula) ---
export const wellKnownRouter = Router();
wellKnownRouter.get("/nebula", (_req, res) => {
  const { publicJwk } = loadInstanceKeys();
  res.json({
    software: "nebula",
    version: "1.0",
    domain: config.federation.domain,
    federation: config.federation.enabled,
    publicKey: publicJwk,
    inbox: `${config.federation.scheme}://${config.federation.domain}/api/federation/inbox`,
  });
});

// --- Router principale della federazione ---
export function federationRouter(io: Server): Router {
  const router = Router();

  // Inbox server-to-server: NON autenticata via JWT, ma via firma dell'attività.
  router.post("/inbox", async (req, res) => {
    if (!config.federation.enabled) {
      res.status(404).json({ error: "Federazione non abilitata" });
      return;
    }
    const signed = req.body as SignedActivity;
    if (!signed?.activity || !signed.signature || !signed.origin) {
      res.status(400).json({ error: "Attività malformata" });
      return;
    }
    if (!(await verifyIncoming(signed))) {
      res.status(401).json({ error: "Firma non valida" });
      return;
    }
    const ok = await applyActivity(signed.activity, io);
    res.status(ok ? 202 : 422).json({ accepted: ok });
  });

  // Da qui in poi: API per il client locale (autenticate).
  router.use(requireAuth);

  // Info sulla federazione dell'istanza
  router.get("/info", (_req, res) => {
    res.json({
      enabled: config.federation.enabled,
      domain: config.federation.domain,
    });
  });

  // Il mio handle federato
  router.get("/me", async (req, res) => {
    res.json({ handle: localHandle(req.auth!.username) });
  });

  // Materiale pubblico da annunciare/consegnare con le attività
  async function publicCard(userId: string): Promise<Record<string, unknown>> {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      include: { signalIdentity: true },
    });
    return {
      avatarUrl: u?.avatarUrl ?? null,
      e2eePublicKey: u?.publicKey ?? null,
      signalIdentityKey: u?.signalIdentity?.identityKey ?? null,
    };
  }

  function makeActivity(
    type: Activity["type"],
    fromUsername: string,
    toHandle: string,
    body: Record<string, unknown>
  ): Activity {
    return {
      id: crypto.randomUUID(),
      type,
      from: localHandle(fromUsername),
      to: toHandle,
      createdAt: new Date().toISOString(),
      body,
    };
  }

  const requestSchema = z.object({ handle: z.string().min(3).max(120) });

  // Invia una richiesta di amicizia a un handle remoto
  router.post("/friends/request", async (req, res) => {
    if (!config.federation.enabled) {
      res.status(404).json({ error: "Federazione non abilitata" });
      return;
    }
    const parsed = requestSchema.safeParse(req.body);
    const addr = parsed.success ? parseFederatedAddress(parsed.data.handle) : null;
    if (!addr) {
      res.status(400).json({ error: "Handle non valido (usa username@dominio)" });
      return;
    }
    if (isLocalDomain(addr.domain)) {
      res.status(400).json({ error: "È un utente locale: usa la ricerca normale" });
      return;
    }
    if (!(await discoverInstance(addr.domain))) {
      res.status(502).json({ error: "Istanza remota non raggiungibile" });
      return;
    }
    await prisma.federatedFriendship.upsert({
      where: { localUserId_remoteHandle: { localUserId: req.auth!.sub, remoteHandle: addr.handle } },
      update: { direction: "outgoing", state: "PENDING" },
      create: {
        localUserId: req.auth!.sub,
        remoteHandle: addr.handle,
        direction: "outgoing",
        state: "PENDING",
      },
    });
    const activity = makeActivity(
      "friend.request",
      req.auth!.username,
      addr.handle,
      await publicCard(req.auth!.sub)
    );
    const delivered = await deliver(activity);
    res.status(201).json({ ok: true, delivered });
  });

  // Accetta una richiesta federata in arrivo
  router.post("/friends/accept", async (req, res) => {
    const addr = parseFederatedAddress(String(req.body?.handle ?? ""));
    if (!addr) {
      res.status(400).json({ error: "Handle non valido" });
      return;
    }
    const fr = await prisma.federatedFriendship.findUnique({
      where: { localUserId_remoteHandle: { localUserId: req.auth!.sub, remoteHandle: addr.handle } },
    });
    if (!fr) {
      res.status(404).json({ error: "Richiesta non trovata" });
      return;
    }
    await prisma.federatedFriendship.update({ where: { id: fr.id }, data: { state: "ACCEPTED" } });
    const delivered = await deliver(
      makeActivity("friend.accept", req.auth!.username, addr.handle, await publicCard(req.auth!.sub))
    );
    res.json({ ok: true, delivered });
  });

  // Le mie amicizie federate (con la card remota, se in cache)
  router.get("/friends", async (req, res) => {
    const list = await prisma.federatedFriendship.findMany({
      where: { localUserId: req.auth!.sub },
      orderBy: { createdAt: "desc" },
    });
    const handles = list.map((f) => f.remoteHandle);
    const remotes = await prisma.remoteUser.findMany({ where: { handle: { in: handles } } });
    const byHandle = new Map(remotes.map((r) => [r.handle, r]));
    res.json({
      friends: list.map((f) => ({
        handle: f.remoteHandle,
        direction: f.direction,
        state: f.state,
        remote: byHandle.get(f.remoteHandle)
          ? {
              username: byHandle.get(f.remoteHandle)!.username,
              domain: byHandle.get(f.remoteHandle)!.domain,
              avatarUrl: byHandle.get(f.remoteHandle)!.avatarUrl,
              e2eePublicKey: byHandle.get(f.remoteHandle)!.e2eePublicKey,
              signalIdentityKey: byHandle.get(f.remoteHandle)!.signalIdentityKey,
            }
          : null,
      })),
    });
  });

  const dmSchema = z.object({
    handle: z.string().min(3).max(120),
    content: z.string().max(16000),
    encrypted: z.boolean().optional(),
  });

  // Invia una DM federata (ciphertext opaco) a un amico remoto
  router.post("/dm", async (req, res) => {
    const parsed = dmSchema.safeParse(req.body);
    const addr = parsed.success ? parseFederatedAddress(parsed.data.handle) : null;
    if (!parsed.success || !addr) {
      res.status(400).json({ error: "Dati non validi" });
      return;
    }
    const fr = await prisma.federatedFriendship.findUnique({
      where: { localUserId_remoteHandle: { localUserId: req.auth!.sub, remoteHandle: addr.handle } },
    });
    if (!fr || fr.state !== "ACCEPTED") {
      res.status(403).json({ error: "Non siete amici federati" });
      return;
    }
    const stored = await prisma.federatedMessage.create({
      data: {
        localUserId: req.auth!.sub,
        remoteHandle: addr.handle,
        direction: "out",
        content: parsed.data.content,
        encrypted: parsed.data.encrypted !== false,
      },
    });
    const delivered = await deliver(
      makeActivity("dm.message", req.auth!.username, addr.handle, {
        msgId: stored.id,
        content: parsed.data.content,
        encrypted: parsed.data.encrypted !== false,
      })
    );
    res.status(201).json({ message: stored, delivered });
  });

  // Cronologia federata con un handle remoto
  router.get("/dm/:handle/messages", async (req, res) => {
    const addr = parseFederatedAddress(req.params.handle);
    if (!addr) {
      res.status(400).json({ error: "Handle non valido" });
      return;
    }
    const messages = await prisma.federatedMessage.findMany({
      where: { localUserId: req.auth!.sub, remoteHandle: addr.handle },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    res.json({ messages });
  });

  return router;
}
