import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";

export const usersRouter = Router();
usersRouter.use(requireAuth);

// publicKey inclusa: serve al client per impostare l'E2EE di gruppo alla creazione
const SAFE_USER = { id: true, username: true, avatarUrl: true, bio: true, publicKey: true } as const;

usersRouter.get("/search", async (req, res) => {
  const q = String(req.query.q ?? "").trim();
  if (q.length < 2) {
    res.json({ users: [] });
    return;
  }
  const users = await prisma.user.findMany({
    where: { username: { contains: q, mode: "insensitive" }, NOT: { id: req.auth!.sub } },
    select: SAFE_USER,
    take: 10,
  });
  res.json({ users });
});

const profileSchema = z.object({
  bio: z.string().max(300).optional(),
  avatarUrl: z.string().url().optional(),
});

usersRouter.patch("/me", async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dati non validi" });
    return;
  }
  const user = await prisma.user.update({
    where: { id: req.auth!.sub },
    data: parsed.data,
    select: SAFE_USER,
  });
  res.json({ user });
});

// ---- Cifratura end-to-end ----

const keySchema = z.object({
  // JWK pubblica ECDH serializzata (generata dal browser, mai la privata!)
  publicKey: z.string().min(20).max(2000),
});

usersRouter.put("/me/keys", async (req, res) => {
  const parsed = keySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Chiave pubblica non valida" });
    return;
  }
  try {
    const jwk = JSON.parse(parsed.data.publicKey);
    if (jwk.kty !== "EC" || jwk.d) throw new Error();
  } catch {
    res.status(400).json({ error: "La chiave deve essere una JWK EC pubblica" });
    return;
  }
  await prisma.user.update({
    where: { id: req.auth!.sub },
    data: { publicKey: parsed.data.publicKey },
  });
  res.json({ ok: true });
});

usersRouter.get("/:userId/keys", async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.params.userId },
    select: { id: true, publicKey: true },
  });
  if (!user) {
    res.status(404).json({ error: "Utente non trovato" });
    return;
  }
  res.json({ userId: user.id, publicKey: user.publicKey });
});

// ---- Amicizie ----

usersRouter.get("/friends", async (req, res) => {
  const me = req.auth!.sub;
  const friendships = await prisma.friendship.findMany({
    where: { OR: [{ fromId: me }, { toId: me }] },
    include: { from: { select: SAFE_USER }, to: { select: SAFE_USER } },
  });
  res.json({
    friends: friendships.map((f) => ({
      id: f.id,
      status: f.status,
      direction: f.fromId === me ? "outgoing" : "incoming",
      user: f.fromId === me ? f.to : f.from,
    })),
  });
});

usersRouter.post("/friends/:userId", async (req, res) => {
  const me = req.auth!.sub;
  const other = req.params.userId;
  if (other === me) {
    res.status(400).json({ error: "Non puoi aggiungere te stesso" });
    return;
  }
  const target = await prisma.user.findUnique({ where: { id: other } });
  if (!target) {
    res.status(404).json({ error: "Utente non trovato" });
    return;
  }
  const existing = await prisma.friendship.findFirst({
    where: {
      OR: [
        { fromId: me, toId: other },
        { fromId: other, toId: me },
      ],
    },
  });
  if (existing) {
    // Se l'altro mi aveva già chiesto l'amicizia, accetto.
    if (existing.fromId === other && existing.status === "PENDING") {
      const updated = await prisma.friendship.update({
        where: { id: existing.id },
        data: { status: "ACCEPTED" },
      });
      res.json({ friendship: updated });
      return;
    }
    res.status(409).json({ error: "Richiesta già esistente" });
    return;
  }
  const friendship = await prisma.friendship.create({
    data: { fromId: me, toId: other },
  });
  res.status(201).json({ friendship });
});

usersRouter.patch("/friends/:id/accept", async (req, res) => {
  const me = req.auth!.sub;
  const f = await prisma.friendship.findUnique({ where: { id: req.params.id } });
  if (!f || f.toId !== me || f.status !== "PENDING") {
    res.status(404).json({ error: "Richiesta non trovata" });
    return;
  }
  const updated = await prisma.friendship.update({
    where: { id: f.id },
    data: { status: "ACCEPTED" },
  });
  res.json({ friendship: updated });
});

usersRouter.delete("/friends/:id", async (req, res) => {
  const me = req.auth!.sub;
  const f = await prisma.friendship.findUnique({ where: { id: req.params.id } });
  if (!f || (f.fromId !== me && f.toId !== me)) {
    res.status(404).json({ error: "Amicizia non trovata" });
    return;
  }
  await prisma.friendship.delete({ where: { id: f.id } });
  res.json({ ok: true });
});
