import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { generateInviteCode } from "../lib/tokens";

export const guildsRouter = Router();
guildsRouter.use(requireAuth);

const SAFE_USER = { id: true, username: true, avatarUrl: true } as const;

async function requireMembership(guildId: string, userId: string) {
  return prisma.guildMember.findUnique({
    where: { guildId_userId: { guildId, userId } },
  });
}

// I miei server
guildsRouter.get("/", async (req, res) => {
  const memberships = await prisma.guildMember.findMany({
    where: { userId: req.auth!.sub },
    include: { guild: true },
    orderBy: { joinedAt: "asc" },
  });
  res.json({ guilds: memberships.map((m) => ({ ...m.guild, myRole: m.role })) });
});

const createGuildSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).optional(),
});

// Crea un server con canali di default (#generale + Sala Vocale)
guildsRouter.post("/", async (req, res) => {
  const parsed = createGuildSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Nome non valido (2-100 caratteri)" });
    return;
  }
  const guild = await prisma.guild.create({
    data: {
      name: parsed.data.name,
      description: parsed.data.description,
      ownerId: req.auth!.sub,
      members: { create: { userId: req.auth!.sub, role: "OWNER" } },
      channels: {
        create: [
          { type: "TEXT", name: "generale", position: 0 },
          { type: "VOICE", name: "Sala Vocale", position: 1 },
        ],
      },
    },
    include: { channels: true },
  });
  res.status(201).json({ guild });
});

guildsRouter.get("/:guildId", async (req, res) => {
  const membership = await requireMembership(req.params.guildId, req.auth!.sub);
  if (!membership) {
    res.status(403).json({ error: "Non sei membro di questo server" });
    return;
  }
  const guild = await prisma.guild.findUnique({
    where: { id: req.params.guildId },
    include: {
      channels: { orderBy: { position: "asc" } },
      members: { include: { user: { select: SAFE_USER } } },
    },
  });
  res.json({ guild });
});

guildsRouter.delete("/:guildId", async (req, res) => {
  const guild = await prisma.guild.findUnique({ where: { id: req.params.guildId } });
  if (!guild || guild.ownerId !== req.auth!.sub) {
    res.status(403).json({ error: "Solo il proprietario può eliminare il server" });
    return;
  }
  await prisma.guild.delete({ where: { id: guild.id } });
  res.json({ ok: true });
});

// ---- Canali del server ----

const createChannelSchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(["TEXT", "VOICE"]),
  topic: z.string().max(500).optional(),
});

guildsRouter.post("/:guildId/channels", async (req, res) => {
  const membership = await requireMembership(req.params.guildId, req.auth!.sub);
  if (!membership || membership.role === "MEMBER") {
    res.status(403).json({ error: "Servono permessi di amministratore" });
    return;
  }
  const parsed = createChannelSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dati canale non validi" });
    return;
  }
  const count = await prisma.channel.count({ where: { guildId: req.params.guildId } });
  const channel = await prisma.channel.create({
    data: { ...parsed.data, guildId: req.params.guildId, position: count },
  });
  res.status(201).json({ channel });
});

// ---- Inviti ----

guildsRouter.post("/:guildId/invites", async (req, res) => {
  const membership = await requireMembership(req.params.guildId, req.auth!.sub);
  if (!membership) {
    res.status(403).json({ error: "Non sei membro di questo server" });
    return;
  }
  const invite = await prisma.invite.create({
    data: {
      code: generateInviteCode(),
      guildId: req.params.guildId,
      creatorId: req.auth!.sub,
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    },
  });
  res.status(201).json({ invite });
});

guildsRouter.post("/join/:code", async (req, res) => {
  const invite = await prisma.invite.findUnique({
    where: { code: req.params.code },
    include: { guild: true },
  });
  if (
    !invite ||
    (invite.expiresAt && invite.expiresAt < new Date()) ||
    (invite.maxUses !== null && invite.uses >= invite.maxUses)
  ) {
    res.status(404).json({ error: "Invito non valido o scaduto" });
    return;
  }
  const existing = await requireMembership(invite.guildId, req.auth!.sub);
  if (existing) {
    res.json({ guild: invite.guild, alreadyMember: true });
    return;
  }
  await prisma.$transaction([
    prisma.guildMember.create({ data: { guildId: invite.guildId, userId: req.auth!.sub } }),
    prisma.invite.update({ where: { code: invite.code }, data: { uses: { increment: 1 } } }),
  ]);
  res.status(201).json({ guild: invite.guild, alreadyMember: false });
});
