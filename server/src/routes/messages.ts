import { Router } from "express";
import { z } from "zod";
import type { Server } from "socket.io";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { assertChannelAccess } from "./channels";

const SAFE_USER = { id: true, username: true, avatarUrl: true } as const;
const MESSAGE_INCLUDE = {
  author: { select: SAFE_USER },
  attachments: true,
} as const;

function serializeMessage(m: {
  attachments: { size: bigint; [k: string]: unknown }[];
  [k: string]: unknown;
}) {
  return {
    ...m,
    attachments: m.attachments.map((a) => ({ ...a, size: a.size.toString() })),
  };
}

export function messagesRouter(io: Server): Router {
  const router = Router();
  router.use(requireAuth);

  // Ricerca full-text nel canale (Postgres tsvector; i messaggi E2EE sono
  // esclusi by design: il server non può indicizzare ciò che non legge).
  router.get("/:channelId/messages/search", async (req, res) => {
    const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
    if (!channel) {
      res.status(403).json({ error: "Accesso negato al canale" });
      return;
    }
    const q = String(req.query.q ?? "").trim();
    if (q.length < 2 || q.length > 200) {
      res.json({ messages: [] });
      return;
    }
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Message"
      WHERE "channelId" = ${channel.id}
        AND "searchVector" @@ plainto_tsquery('simple', ${q})
      ORDER BY "createdAt" DESC
      LIMIT 25`;
    const ids = rows.map((r) => r.id);
    const found = await prisma.message.findMany({
      where: { id: { in: ids } },
      include: MESSAGE_INCLUDE,
    });
    const byId = new Map(found.map((m) => [m.id, m]));
    res.json({
      messages: ids
        .map((id) => byId.get(id))
        .filter((m): m is NonNullable<typeof m> => Boolean(m))
        .map(serializeMessage),
    });
  });

  // Cronologia paginata (cursore = id dell'ultimo messaggio caricato)
  router.get("/:channelId/messages", async (req, res) => {
    const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
    if (!channel) {
      res.status(403).json({ error: "Accesso negato al canale" });
      return;
    }
    const cursor = req.query.cursor ? String(req.query.cursor) : undefined;
    const messages = await prisma.message.findMany({
      where: { channelId: channel.id },
      include: MESSAGE_INCLUDE,
      orderBy: { createdAt: "desc" },
      take: 50,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    res.json({ messages: messages.reverse().map(serializeMessage) });
  });

  // I messaggi E2EE trasportano ciphertext base64 (~4/3 del testo + IV),
  // quindi il limite è più alto di quello in chiaro.
  const sendSchema = z
    .object({
      content: z.string().max(16000),
      encrypted: z.boolean().optional(),
      attachmentIds: z.array(z.string()).max(10).optional(),
      replyToId: z.string().optional(),
    })
    .refine((m) => m.encrypted || m.content.length <= 4000, {
      message: "Messaggio troppo lungo",
    });

  router.post("/:channelId/messages", async (req, res) => {
    const channel = await assertChannelAccess(req.params.channelId, req.auth!.sub);
    if (!channel) {
      res.status(403).json({ error: "Accesso negato al canale" });
      return;
    }
    const parsed = sendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Messaggio non valido" });
      return;
    }
    const { content, encrypted = false, attachmentIds = [], replyToId } = parsed.data;
    if (!content.trim() && attachmentIds.length === 0) {
      res.status(400).json({ error: "Messaggio vuoto" });
      return;
    }
    // Collega solo allegati caricati dall'autore e non ancora usati
    if (attachmentIds.length > 0) {
      const owned = await prisma.attachment.count({
        where: { id: { in: attachmentIds }, ownerId: req.auth!.sub, messageId: null },
      });
      if (owned !== attachmentIds.length) {
        res.status(400).json({ error: "Allegati non validi" });
        return;
      }
    }
    const message = await prisma.message.create({
      data: {
        channelId: channel.id,
        authorId: req.auth!.sub,
        content: content.trim(),
        encrypted,
        replyToId,
        attachments: { connect: attachmentIds.map((id) => ({ id })) },
      },
      include: MESSAGE_INCLUDE,
    });
    const payload = serializeMessage(message);
    io.to(`channel:${channel.id}`).emit("message:new", payload);
    res.status(201).json({ message: payload });
  });

  router.patch("/:channelId/messages/:messageId", async (req, res) => {
    const content = String(req.body?.content ?? "").trim();
    if (!content || content.length > 4000) {
      res.status(400).json({ error: "Contenuto non valido" });
      return;
    }
    const existing = await prisma.message.findUnique({ where: { id: req.params.messageId } });
    if (!existing || existing.authorId !== req.auth!.sub || existing.channelId !== req.params.channelId) {
      res.status(403).json({ error: "Non puoi modificare questo messaggio" });
      return;
    }
    const message = await prisma.message.update({
      where: { id: existing.id },
      data: { content, editedAt: new Date() },
      include: MESSAGE_INCLUDE,
    });
    const payload = serializeMessage(message);
    io.to(`channel:${message.channelId}`).emit("message:updated", payload);
    res.json({ message: payload });
  });

  router.delete("/:channelId/messages/:messageId", async (req, res) => {
    const existing = await prisma.message.findUnique({ where: { id: req.params.messageId } });
    if (!existing || existing.channelId !== req.params.channelId) {
      res.status(404).json({ error: "Messaggio non trovato" });
      return;
    }
    if (existing.authorId !== req.auth!.sub) {
      // Consenti anche a owner/admin del server di moderare
      const channel = await prisma.channel.findUnique({ where: { id: existing.channelId } });
      const membership = channel?.guildId
        ? await prisma.guildMember.findUnique({
            where: { guildId_userId: { guildId: channel.guildId, userId: req.auth!.sub } },
          })
        : null;
      if (!membership || membership.role === "MEMBER") {
        res.status(403).json({ error: "Non puoi eliminare questo messaggio" });
        return;
      }
    }
    await prisma.message.delete({ where: { id: existing.id } });
    io.to(`channel:${existing.channelId}`).emit("message:deleted", {
      id: existing.id,
      channelId: existing.channelId,
    });
    res.json({ ok: true });
  });

  return router;
}
