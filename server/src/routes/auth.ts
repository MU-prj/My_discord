import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  signAccessToken,
  issueRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
} from "../lib/tokens";
import { requireAuth } from "../middleware/auth";
import { PLANS, PlanKey } from "../config";

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email(),
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_.]+$/, "Solo lettere, numeri, underscore e punto"),
  password: z.string().min(8).max(128),
});

function publicUser(u: {
  id: string;
  email: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  plan: string;
  storageUsed: bigint;
}) {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    plan: u.plan,
    storageUsed: u.storageUsed.toString(),
    storageQuota: PLANS[u.plan as PlanKey].quotaBytes.toString(),
  };
}

authRouter.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Dati non validi" });
    return;
  }
  const { email, username, password } = parsed.data;
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email }, { username }] },
  });
  if (existing) {
    res.status(409).json({ error: "Email o username già in uso" });
    return;
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({ data: { email, username, passwordHash } });
  const accessToken = signAccessToken({ sub: user.id, username: user.username });
  const refreshToken = await issueRefreshToken(user.id);
  res.status(201).json({ user: publicUser(user), accessToken, refreshToken });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dati non validi" });
    return;
  }
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    res.status(401).json({ error: "Credenziali errate" });
    return;
  }
  const accessToken = signAccessToken({ sub: user.id, username: user.username });
  const refreshToken = await issueRefreshToken(user.id);
  res.json({ user: publicUser(user), accessToken, refreshToken });
});

authRouter.post("/refresh", async (req, res) => {
  const token = String(req.body?.refreshToken ?? "");
  if (!token) {
    res.status(400).json({ error: "refreshToken mancante" });
    return;
  }
  const rotated = await rotateRefreshToken(token);
  if (!rotated) {
    res.status(401).json({ error: "Refresh token non valido" });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: rotated.userId } });
  if (!user) {
    res.status(401).json({ error: "Utente non trovato" });
    return;
  }
  const accessToken = signAccessToken({ sub: user.id, username: user.username });
  res.json({ user: publicUser(user), accessToken, refreshToken: rotated.newToken });
});

authRouter.post("/logout", async (req, res) => {
  const token = String(req.body?.refreshToken ?? "");
  if (token) await revokeRefreshToken(token);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
  if (!user) {
    res.status(404).json({ error: "Utente non trovato" });
    return;
  }
  res.json({ user: publicUser(user) });
});
