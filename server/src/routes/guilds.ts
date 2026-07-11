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

// ---- Moderazione ----

/** true se `actor` può moderare `target` (owner su tutti, admin solo sui member). */
function canModerate(actor: { role: string }, target: { role: string }): boolean {
  if (target.role === "OWNER") return false;
  if (actor.role === "OWNER") return true;
  return actor.role === "ADMIN" && target.role === "MEMBER";
}

// Espelle un membro (kick)
guildsRouter.delete("/:guildId/members/:userId", async (req, res) => {
  const actor = await requireMembership(req.params.guildId, req.auth!.sub);
  const target = await requireMembership(req.params.guildId, req.params.userId);
  if (!actor || !target || !canModerate(actor, target)) {
    res.status(403).json({ error: "Permessi insufficienti" });
    return;
  }
  await prisma.guildMember.delete({ where: { id: target.id } });
  res.json({ ok: true });
});

// Bandisce un utente (e lo rimuove se è membro)
guildsRouter.post("/:guildId/bans/:userId", async (req, res) => {
  const actor = await requireMembership(req.params.guildId, req.auth!.sub);
  const target = await requireMembership(req.params.guildId, req.params.userId);
  if (!actor || (target && !canModerate(actor, target)) || (!target && actor.role === "MEMBER")) {
    res.status(403).json({ error: "Permessi insufficienti" });
    return;
  }
  const reason = typeof req.body?.reason === "string" ? req.body.reason.slice(0, 300) : null;
  await prisma.$transaction([
    prisma.guildBan.upsert({
      where: { guildId_userId: { guildId: req.params.guildId, userId: req.params.userId } },
      update: { reason },
      create: { guildId: req.params.guildId, userId: req.params.userId, reason },
    }),
    ...(target ? [prisma.guildMember.delete({ where: { id: target.id } })] : []),
  ]);
  res.json({ ok: true });
});

guildsRouter.delete("/:guildId/bans/:userId", async (req, res) => {
  const actor = await requireMembership(req.params.guildId, req.auth!.sub);
  if (!actor || actor.role === "MEMBER") {
    res.status(403).json({ error: "Permessi insufficienti" });
    return;
  }
  await prisma.guildBan.deleteMany({
    where: { guildId: req.params.guildId, userId: req.params.userId },
  });
  res.json({ ok: true });
});

guildsRouter.get("/:guildId/bans", async (req, res) => {
  const actor = await requireMembership(req.params.guildId, req.auth!.sub);
  if (!actor || actor.role === "MEMBER") {
    res.status(403).json({ error: "Permessi insufficienti" });
    return;
  }
  const bans = await prisma.guildBan.findMany({
    where: { guildId: req.params.guildId },
    include: { user: { select: SAFE_USER } },
  });
  res.json({ bans });
});

// Trasferimento di proprietà (solo owner → membro esistente)
guildsRouter.post("/:guildId/transfer", async (req, res) => {
  const guild = await prisma.guild.findUnique({ where: { id: req.params.guildId } });
  if (!guild || guild.ownerId !== req.auth!.sub) {
    res.status(403).json({ error: "Solo il proprietario può trasferire il server" });
    return;
  }
  const newOwnerId = String(req.body?.userId ?? "");
  const target = await requireMembership(guild.id, newOwnerId);
  if (!target) {
    res.status(400).json({ error: "Il nuovo proprietario deve essere un membro" });
    return;
  }
  await prisma.$transaction([
    prisma.guild.update({ where: { id: guild.id }, data: { ownerId: newOwnerId } }),
    prisma.guildMember.update({ where: { id: target.id }, data: { role: "OWNER" } }),
    prisma.guildMember.update({
      where: { guildId_userId: { guildId: guild.id, userId: req.auth!.sub } },
      data: { role: "ADMIN" },
    }),
  ]);
  res.json({ ok: true });
});

// Elimina un canale del server
guildsRouter.delete("/:guildId/channels/:channelId", async (req, res) => {
  const actor = await requireMembership(req.params.guildId, req.auth!.sub);
  if (!actor || actor.role === "MEMBER") {
    res.status(403).json({ error: "Permessi insufficienti" });
    return;
  }
  const channel = await prisma.channel.findUnique({ where: { id: req.params.channelId } });
  if (!channel || channel.guildId !== req.params.guildId) {
    res.status(404).json({ error: "Canale non trovato" });
    return;
  }
  const count = await prisma.channel.count({
    where: { guildId: req.params.guildId, type: "TEXT" },
  });
  if (channel.type === "TEXT" && count <= 1) {
    res.status(400).json({ error: "Il server deve avere almeno un canale testuale" });
    return;
  }
  await prisma.channel.delete({ where: { id: channel.id } });
  res.json({ ok: true });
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
  const banned = await prisma.guildBan.findUnique({
    where: { guildId_userId: { guildId: invite.guildId, userId: req.auth!.sub } },
  });
  if (banned) {
    res.status(403).json({ error: "Sei stato bandito da questo server" });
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
