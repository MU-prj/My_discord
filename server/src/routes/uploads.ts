import { Router } from "express";
import multer from "multer";
import crypto from "crypto";
import path from "path";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { putObject } from "../lib/s3";
import { canUpload, remainingBytes } from "../lib/quota";
import { config, PlanKey } from "../config";

export const uploadsRouter = Router();
uploadsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes },
});

/**
 * Upload di un contenuto multimediale (immagini, video, audio, file).
 * Applica la quota cloud del piano dell'utente; l'allegato viene poi
 * collegato a un messaggio tramite POST /channels/:id/messages.
 */
uploadsRouter.post("/", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "Nessun file ricevuto" });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
  if (!user) {
    res.status(401).json({ error: "Utente non trovato" });
    return;
  }
  const size = BigInt(file.size);
  if (!canUpload(user.plan as PlanKey, user.storageUsed, size)) {
    res.status(413).json({
      error: "Quota cloud esaurita: passa a un piano superiore",
      remainingBytes: remainingBytes(user.plan as PlanKey, user.storageUsed).toString(),
    });
    return;
  }
  const safeName = path.basename(file.originalname).replace(/[^\w.\-]+/g, "_");
  const key = `${user.id}/${crypto.randomUUID()}/${safeName}`;
  // Blob cifrato lato client (E2EE nelle DM): il server lo tratta come binario opaco.
  const encrypted = req.body?.encrypted === "true";
  const url = await putObject(
    key,
    file.buffer,
    encrypted ? "application/octet-stream" : file.mimetype
  );
  const [attachment] = await prisma.$transaction([
    prisma.attachment.create({
      data: {
        ownerId: user.id,
        key,
        url,
        filename: safeName,
        mimeType: file.mimetype, // MIME originale: serve al client per il rendering dopo la decifratura
        size,
        encrypted,
      },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: { storageUsed: { increment: size } },
    }),
  ]);
  res.status(201).json({
    attachment: { ...attachment, size: attachment.size.toString() },
  });
});

// Riepilogo dello spazio cloud personale
uploadsRouter.get("/usage", async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
  if (!user) {
    res.status(401).json({ error: "Utente non trovato" });
    return;
  }
  res.json({
    plan: user.plan,
    used: user.storageUsed.toString(),
    remaining: remainingBytes(user.plan as PlanKey, user.storageUsed).toString(),
  });
});
