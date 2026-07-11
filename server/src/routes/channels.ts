import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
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

// ---- Non letti ----

// Segna un canale come letto adesso
channelsRouter.post("/:channelId/read", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel) {
    res.status(403).json({ error: "Accesso negato al canale" });
    return;
  }
  await prisma.readState.upsert({
    where: { userId_channelId: { userId: req.auth!.sub, channelId: channel.id } },
    update: { lastReadAt: new Date() },
    create: { userId: req.auth!.sub, channelId: channel.id },
  });
  res.json({ ok: true });
});

// Conteggio dei messaggi non letti per tutti i miei canali
channelsRouter.get("/unreads", async (req, res) => {
  const me = req.auth!.sub;
  const [memberships, dmMemberships] = await Promise.all([
    prisma.guildMember.findMany({ where: { userId: me }, select: { guildId: true } }),
    prisma.channelMember.findMany({ where: { userId: me }, select: { channelId: true } }),
  ]);
  const guildChannels = await prisma.channel.findMany({
    where: { guildId: { in: memberships.map((m) => m.guildId) }, type: "TEXT" },
    select: { id: true, guildId: true },
  });
  const ids = [...guildChannels.map((c) => c.id), ...dmMemberships.map((m) => m.channelId)];
  if (ids.length === 0) {
    res.json({ unreads: {} });
    return;
  }
  const rows = await prisma.$queryRaw<{ channelId: string; count: bigint }[]>`
    SELECT m."channelId", COUNT(*) AS count
    FROM "Message" m
    LEFT JOIN "ReadState" r ON r."channelId" = m."channelId" AND r."userId" = ${me}
    WHERE m."channelId" IN (${Prisma.join(ids)})
      AND m."authorId" <> ${me}
      AND m."createdAt" > COALESCE(r."lastReadAt", to_timestamp(0))
    GROUP BY m."channelId"`;
  const unreads: Record<string, number> = {};
  for (const r of rows) unreads[r.channelId] = Number(r.count);
  res.json({ unreads, guildByChannel: Object.fromEntries(guildChannels.map((c) => [c.id, c.guildId])) });
});

// ---- Membri dei gruppi ----

// Aggiunge un membro a un gruppo (qualsiasi membro può invitare)
channelsRouter.post("/:channelId/members", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel || channel.type !== "GROUP_DM") {
    res.status(403).json({ error: "Canale non valido" });
    return;
  }
  const userId = String(req.body?.userId ?? "");
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) {
    res.status(404).json({ error: "Utente non trovato" });
    return;
  }
  const already = await prisma.channelMember.findUnique({
    where: { channelId_userId: { channelId: channel.id, userId } },
  });
  if (already) {
    res.status(409).json({ error: "È già nel gruppo" });
    return;
  }
  await prisma.channelMember.create({ data: { channelId: channel.id, userId } });
  const updated = await prisma.channel.findUnique({
    where: { id: channel.id },
    include: { members: { include: { user: { select: SAFE_USER } } } },
  });
  res.status(201).json({
    channel: updated ? { ...updated, members: updated.members.map((m) => m.user) } : null,
  });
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

/**
 * Re-wrap per un nuovo membro: chi è già dentro il gruppo cifrato deposita
 * la chiave di canale impacchettata per l'ultimo arrivato. Consentito solo
 * se il richiedente possiede una chiave e il destinatario è membro senza chiave.
 */
channelsRouter.post("/:channelId/keys/append", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel || channel.type !== "GROUP_DM") {
    res.status(403).json({ error: "Canale non valido" });
    return;
  }
  const userId = String(req.body?.userId ?? "");
  const wrappedKey = String(req.body?.wrappedKey ?? "");
  if (!userId || wrappedKey.length < 16 || wrappedKey.length > 4000) {
    res.status(400).json({ error: "Dati non validi" });
    return;
  }
  const [myKey, targetMember, targetKey] = await Promise.all([
    prisma.channelKey.findUnique({
      where: { channelId_userId: { channelId: channel.id, userId: req.auth!.sub } },
    }),
    prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId: channel.id, userId } },
    }),
    prisma.channelKey.findUnique({
      where: { channelId_userId: { channelId: channel.id, userId } },
    }),
  ]);
  if (!myKey || !targetMember || targetKey) {
    res.status(403).json({ error: "Re-wrap non consentito" });
    return;
  }
  await prisma.channelKey.create({
    data: { channelId: channel.id, userId, wrappedById: req.auth!.sub, wrappedKey },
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

// ---- Sender keys (forward secrecy nei gruppi) ----

const senderKeysSchema = z.object({
  keys: z
    .array(z.object({ toId: z.string(), payload: z.string().min(16).max(8000) }))
    .min(1)
    .max(25),
});

/**
 * Deposita la propria sender key cifrata (via sessione Signal pairwise)
 * per uno o più membri del gruppo. Sovrascrive l'eventuale consegna
 * precedente non ancora ritirata.
 */
channelsRouter.post("/:channelId/senderkeys", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel || channel.type !== "GROUP_DM") {
    res.status(403).json({ error: "Canale non valido" });
    return;
  }
  const parsed = senderKeysSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Payload non valido" });
    return;
  }
  const members = await prisma.channelMember.findMany({ where: { channelId: channel.id } });
  const memberIds = new Set(members.map((m) => m.userId));
  if (!parsed.data.keys.every((k) => memberIds.has(k.toId) && k.toId !== req.auth!.sub)) {
    res.status(400).json({ error: "Destinatari non validi" });
    return;
  }
  await prisma.$transaction(
    parsed.data.keys.map((k) =>
      prisma.senderKeyDelivery.upsert({
        where: {
          channelId_fromId_toId: {
            channelId: channel.id,
            fromId: req.auth!.sub,
            toId: k.toId,
          },
        },
        update: { payload: k.payload },
        create: {
          channelId: channel.id,
          fromId: req.auth!.sub,
          toId: k.toId,
          payload: k.payload,
        },
      })
    )
  );
  res.status(201).json({ ok: true });
});

// Ritira (e cancella: consegna one-shot) le sender key in attesa per me.
channelsRouter.get("/:channelId/senderkeys/inbox", async (req, res) => {
  const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
  if (!channel) {
    res.status(403).json({ error: "Accesso negato al canale" });
    return;
  }
  const rows = await prisma.senderKeyDelivery.findMany({
    where: { channelId: channel.id, toId: req.auth!.sub },
  });
  if (rows.length > 0) {
    await prisma.senderKeyDelivery.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
    });
  }
  res.json({ deliveries: rows.map((r) => ({ fromId: r.fromId, payload: r.payload })) });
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
