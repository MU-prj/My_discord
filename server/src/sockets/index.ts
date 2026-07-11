import type { Server, Socket } from "socket.io";
import { verifyAccessToken } from "../lib/tokens";
import { prisma } from "../lib/prisma";
import { assertChannelAccess } from "../routes/channels";
import { config } from "../config";

/**
 * Gateway realtime di Nebula.
 *
 * Stanze Socket.IO:
 *  - user:<id>     → notifiche personali
 *  - channel:<id>  → messaggi/typing di un canale a cui si è "iscritti"
 *  - voice:<id>    → partecipanti a un canale vocale (mesh WebRTC)
 *
 * La voce/video/schermo usa WebRTC peer-to-peer (mesh): il server fa solo
 * da rendezvous scambiando offerte/risposte/ICE tra i peer.
 */

interface VoicePeer {
  socketId: string;
  userId: string;
  username: string;
  screen: boolean;
}

// channelId → peers connessi in vocale
const voiceRooms = new Map<string, Map<string, VoicePeer>>();
// userId → numero di socket connessi (per la presenza)
const onlineCounts = new Map<string, number>();

function voicePeersOf(channelId: string): VoicePeer[] {
  return Array.from(voiceRooms.get(channelId)?.values() ?? []);
}

function leaveVoice(io: Server, socket: Socket, channelId: string): void {
  const room = voiceRooms.get(channelId);
  if (!room?.has(socket.id)) return;
  room.delete(socket.id);
  if (room.size === 0) voiceRooms.delete(channelId);
  socket.leave(`voice:${channelId}`);
  io.to(`voice:${channelId}`).emit("voice:peer-left", { channelId, socketId: socket.id });
  io.emit("voice:state", { channelId, peers: voicePeersOf(channelId) });
}

export function setupGateway(io: Server): void {
  // Autenticazione dell'handshake tramite access token JWT
  io.use((socket, next) => {
    try {
      const token = String(socket.handshake.auth?.token ?? "");
      const payload = verifyAccessToken(token);
      socket.data.userId = payload.sub;
      socket.data.username = payload.username;
      next();
    } catch {
      next(new Error("Non autenticato"));
    }
  });

  io.on("connection", async (socket) => {
    const userId = socket.data.userId as string;
    const username = socket.data.username as string;
    socket.join(`user:${userId}`);

    // Presenza: primo socket dell'utente → online
    const count = (onlineCounts.get(userId) ?? 0) + 1;
    onlineCounts.set(userId, count);
    if (count === 1) io.emit("presence:update", { userId, online: true });

    socket.emit("ready", {
      onlineUserIds: Array.from(onlineCounts.keys()),
      iceServers: [
        { urls: ["stun:stun.l.google.com:19302"] },
        ...(config.turn.url
          ? [
              {
                urls: [config.turn.url],
                username: config.turn.username,
                credential: config.turn.password,
              },
            ]
          : []),
      ],
    });

    // Iscrizione a un canale (dopo verifica dei permessi)
    socket.on("channel:subscribe", async (channelId: string, ack?: (ok: boolean) => void) => {
      const channel = await assertChannelAccess(String(channelId), userId);
      if (channel) socket.join(`channel:${channel.id}`);
      ack?.(Boolean(channel));
    });

    socket.on("channel:unsubscribe", (channelId: string) => {
      socket.leave(`channel:${String(channelId)}`);
    });

    socket.on("typing", async (channelId: string) => {
      if (!socket.rooms.has(`channel:${channelId}`)) return;
      socket.to(`channel:${channelId}`).emit("typing", { channelId, userId, username });
    });

    // ---- Voce / video / condivisione schermo (segnalazione WebRTC) ----

    socket.on(
      "voice:join",
      async (channelId: string, ack?: (peers: VoicePeer[] | null) => void) => {
        const channel = await assertChannelAccess(String(channelId), userId);
        if (!channel) {
          ack?.(null);
          return;
        }
        // Un socket può stare in un solo canale vocale alla volta
        for (const [cid, room] of voiceRooms) {
          if (room.has(socket.id)) leaveVoice(io, socket, cid);
        }
        const existing = voicePeersOf(channelId);
        if (!voiceRooms.has(channelId)) voiceRooms.set(channelId, new Map());
        voiceRooms
          .get(channelId)!
          .set(socket.id, { socketId: socket.id, userId, username, screen: false });
        socket.join(`voice:${channelId}`);
        socket.to(`voice:${channelId}`).emit("voice:peer-joined", {
          channelId,
          peer: { socketId: socket.id, userId, username, screen: false },
        });
        io.emit("voice:state", { channelId, peers: voicePeersOf(channelId) });
        // Il nuovo arrivato riceve i peer esistenti e inizia le offerte verso di loro
        ack?.(existing);
      }
    );

    socket.on("voice:leave", (channelId: string) => {
      leaveVoice(io, socket, String(channelId));
    });

    // Relay della segnalazione WebRTC (SDP offer/answer e candidati ICE)
    socket.on("voice:signal", ({ to, data }: { to: string; data: unknown }) => {
      io.to(String(to)).emit("voice:signal", { from: socket.id, data });
    });

    // Notifica di condivisione schermo attiva/disattiva
    socket.on("voice:screen", ({ channelId, on }: { channelId: string; on: boolean }) => {
      const peer = voiceRooms.get(String(channelId))?.get(socket.id);
      if (!peer) return;
      peer.screen = Boolean(on);
      io.to(`voice:${channelId}`).emit("voice:screen", {
        channelId,
        socketId: socket.id,
        on: peer.screen,
      });
      io.emit("voice:state", { channelId, peers: voicePeersOf(String(channelId)) });
    });

    socket.on("voice:peers", (channelId: string, ack?: (peers: VoicePeer[]) => void) => {
      ack?.(voicePeersOf(String(channelId)));
    });

    socket.on("disconnect", () => {
      for (const cid of Array.from(voiceRooms.keys())) leaveVoice(io, socket, cid);
      const remaining = (onlineCounts.get(userId) ?? 1) - 1;
      if (remaining <= 0) {
        onlineCounts.delete(userId);
        io.emit("presence:update", { userId, online: false });
      } else {
        onlineCounts.set(userId, remaining);
      }
    });
  });

  // Evita richieste al DB inutili nel gateway per utenti rimossi:
  // le API REST restano la fonte di verità per i permessi persistenti.
  void prisma;
}
