import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";

export const channelsRouter = Router();
channelsRouter.use(requireAuth);

// publicKey inclusa: serve al client per derivare la chiave E2EE della DM
const SAFE_USER = { id: true, username: true, avatarUrl: true, publicKey: true } as const;

/**
 * Controllo di accesso a un canale:
 * - canale di server → l'utente deve essere membro del server;
 * - DM / gruppo → l'utente deve essere tra i ChannelMember.
 */
export async function assertChannelAccess(channelId: string, userId: string) {
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) return null;
  if (channel.guildId) {
    const membership = await prisma.guildMember.findUnique({
      where: { guildId_userId: { guildId: channel.guildId, userId } },
    });
    return membership ? channel : null;
  }
  const member = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId, userId } },
  });
  return member ? channel : null;
}

// Le mie conversazioni dirette (DM e gruppi)
channelsRouter.get("/dms", async (req, res) => {
  const memberships = await prisma.channelMember.findMany({
    where: { userId: req.auth!.sub },
    include: {
      channel: {
        include: {
          members: { include: { user: { select: SAFE_USER } } },
          messages: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      },
    },
  });
  res.json({
    channels: memberships.map((m) => ({
      ...m.channel,
      members: m.channel.members.map((cm) => cm.user),
      lastMessage: m.channel.messages[0] ?? null,
      messages: undefined,
    })),
  });
});

// Apre (o riusa) una DM 1:1 con un altro utente
channelsRouter.post("/dms/:userId", async (req, res) => {
  const me = req.auth!.sub;
  const other = req.params.userId;
  if (other === me) {
    res.status(400).json({ error: "Non puoi aprire una DM con te stesso" });
    return;
  }
  const target = await prisma.user.findUnique({ where: { id: other } });
  if (!target) {
    res.status(404).json({ error: "Utente non trovato" });
    return;
  }
  const existing = await prisma.channel.findFirst({
    where: {
      type: "DM",
      AND: [{ members: { some: { userId: me } } }, { members: { some: { userId: other } } }],
    },
    include: { members: { include: { user: { select: SAFE_USER } } } },
  });
  if (existing) {
    res.json({ channel: { ...existing, members: existing.members.map((m) => m.user) } });
    return;
  }
  const channel = await prisma.channel.create({
    data: {
      type: "DM",
      members: { create: [{ userId: me }, { userId: other }] },
    },
    include: { members: { include: { user: { select: SAFE_USER } } } },
  });
  res.status(201).json({ channel: { ...channel, members: channel.members.map((m) => m.user) } });
});

// ---- Chiavi E2EE di gruppo ----

const groupKeysSchema = z.object({
  keys: z
    .array(z.object({ userId: z.string(), wrappedKey: z.string().min(16).max(4000) }))
    .min(1)
    .max(25),
});

/**
 * Deposita le chiavi di gruppo impacchettate (una per membro).
 * Solo il primo deposito è accettato: impedisce a un membro di ruotare la
 * chiave escludendo gli altri. Il server non può decifrare nulla di ciò
 * che riceve qui.
 */
channelsRouter.post("/:channelId/keys", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel || channel.type !== "GROUP_DM") {
    res.status(403).json({ error: "Canale non valido per chiavi di gruppo" });
    return;
  }
  const parsed = groupKeysSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Chiavi non valide" });
    return;
  }
  const existing = await prisma.channelKey.count({ where: { channelId: channel.id } });
  if (existing > 0) {
    res.status(409).json({ error: "Chiavi già depositate per questo gruppo" });
    return;
  }
  const members = await prisma.channelMember.findMany({ where: { channelId: channel.id } });
  const memberIds = new Set(members.map((m) => m.userId));
  if (!parsed.data.keys.every((k) => memberIds.has(k.userId))) {
    res.status(400).json({ error: "Le chiavi devono essere destinate ai membri del gruppo" });
    return;
  }
  await prisma.channelKey.createMany({
    data: parsed.data.keys.map((k) => ({
      channelId: channel.id,
      userId: k.userId,
      wrappedById: req.auth!.sub,
      wrappedKey: k.wrappedKey,
    })),
  });
  res.status(201).json({ ok: true });
});

// La mia chiave di gruppo (se il gruppo è cifrato), con la pubblica di chi l'ha impacchettata
channelsRouter.get("/:channelId/keys/me", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel) {
    res.status(403).json({ error: "Accesso negato al canale" });
    return;
  }
  const key = await prisma.channelKey.findUnique({
    where: { channelId_userId: { channelId: channel.id, userId: req.auth!.sub } },
    include: { wrappedBy: { select: { id: true, publicKey: true } } },
  });
  res.json({
    key: key
      ? { wrappedKey: key.wrappedKey, wrappedBy: key.wrappedBy }
      : null,
  });
});

// Crea un gruppo DM
const groupSchema = z.object({
  name: z.string().min(1).max(100),
  memberIds: z.array(z.string()).min(1).max(24),
});

channelsRouter.post("/groups", async (req, res) => {
  const parsed = groupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dati gruppo non validi" });
    return;
  }
  const ids = Array.from(new Set([req.auth!.sub, ...parsed.data.memberIds]));
  const channel = await prisma.channel.create({
    data: {
      type: "GROUP_DM",
      name: parsed.data.name,
      members: { create: ids.map((userId) => ({ userId })) },
    },
    include: { members: { include: { user: { select: SAFE_USER } } } },
  });
  res.status(201).json({ channel: { ...channel, members: channel.members.map((m) => m.user) } });
});
