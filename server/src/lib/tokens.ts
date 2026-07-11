import jwt from "jsonwebtoken";
import crypto from "crypto";
import { config } from "../config";
import { prisma } from "./prisma";

export interface AccessPayload {
  sub: string; // user id
  username: string;
}

export function signAccessToken(payload: AccessPayload): string {
  return jwt.sign(payload, config.jwt.accessSecret, { expiresIn: config.jwt.accessTtl });
}

export function verifyAccessToken(token: string): AccessPayload {
  return jwt.verify(token, config.jwt.accessSecret) as AccessPayload;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function issueRefreshToken(userId: string): Promise<string> {
  const token = crypto.randomBytes(48).toString("base64url");
  const expiresAt = new Date(Date.now() + config.jwt.refreshTtlDays * 24 * 3600 * 1000);
  await prisma.refreshToken.create({
    data: { tokenHash: hashToken(token), userId, expiresAt },
  });
  return token;
}

/** Ruota il refresh token: invalida quello usato e ne emette uno nuovo. */
export async function rotateRefreshToken(
  token: string
): Promise<{ userId: string; newToken: string } | null> {
  const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record || record.expiresAt < new Date()) return null;
  await prisma.refreshToken.delete({ where: { id: record.id } });
  const newToken = await issueRefreshToken(record.userId);
  return { userId: record.userId, newToken };
}

export async function revokeRefreshToken(token: string): Promise<void> {
  await prisma.refreshToken.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export function generateInviteCode(): string {
  return crypto.randomBytes(6).toString("base64url");
}
