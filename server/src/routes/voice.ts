import { Router } from "express";
import { AccessToken } from "livekit-server-sdk";
import { requireAuth } from "../middleware/auth";
import { assertChannelAccess } from "./channels";
import { config } from "../config";

/**
 * Voce/schermo: se LIVEKIT_URL è configurato, i client usano l'SFU LiveKit
 * (stanze grandi, qualità costante); altrimenti restano sulla mesh P2P.
 * Il server emette solo token di accesso alle stanze, previa verifica dei
 * permessi sul canale: la stanza LiveKit ha lo stesso id del canale.
 */
export const voiceRouter = Router();
voiceRouter.use(requireAuth);

export function voiceMode(): "livekit" | "mesh" {
  return config.livekit.url && config.livekit.apiKey && config.livekit.apiSecret
    ? "livekit"
    : "mesh";
}

voiceRouter.get("/config", (_req, res) => {
  res.json({ mode: voiceMode(), url: config.livekit.url || null });
});

voiceRouter.post("/token", async (req, res) => {
  if (voiceMode() !== "livekit") {
    res.status(503).json({ error: "SFU non configurato: la voce usa la mesh P2P" });
    return;
  }
  const channelId = String(req.body?.channelId ?? "");
  const channel = await assertChannelAccess(channelId, req.auth!.sub);
  if (!channel) {
    res.status(403).json({ error: "Accesso negato al canale" });
    return;
  }
  const token = await buildVoiceToken(
    config.livekit.apiKey,
    config.livekit.apiSecret,
    channel.id,
    req.auth!.sub,
    req.auth!.username
  );
  res.json({ token, url: config.livekit.url });
});

/** Costruisce il JWT LiveKit (estratto per essere testabile senza rete). */
export async function buildVoiceToken(
  apiKey: string,
  apiSecret: string,
  room: string,
  identity: string,
  name: string
): Promise<string> {
  const at = new AccessToken(apiKey, apiSecret, { identity, name, ttl: "2h" });
  at.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
  });
  return at.toJwt();
}
