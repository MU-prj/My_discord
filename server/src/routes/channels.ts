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
