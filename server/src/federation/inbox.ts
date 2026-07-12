import { prisma } from "../lib/prisma";
import type { Server } from "socket.io";
import type { Activity } from "./delivery";
import { parseFederatedAddress, isLocalDomain } from "./address";

/**
 * Applica un'attività federata GIÀ verificata (firma valida).
 * Risolve il destinatario locale e crea le righe corrispondenti,
 * poi notifica in realtime l'utente coinvolto.
 */
export async function applyActivity(activity: Activity, io: Server): Promise<boolean> {
  const to = parseFederatedAddress(activity.to);
  if (!to || !isLocalDomain(to.domain)) return false;
  const localUser = await prisma.user.findUnique({ where: { username: to.username } });
  if (!localUser) return false;

  const from = parseFederatedAddress(activity.from);
  if (!from) return false;

  switch (activity.type) {
    case "friend.request": {
      await cacheRemoteUser(from.handle, activity.body);
      await prisma.federatedFriendship.upsert({
        where: { localUserId_remoteHandle: { localUserId: localUser.id, remoteHandle: from.handle } },
        update: { direction: "incoming", state: "PENDING" },
        create: {
          localUserId: localUser.id,
          remoteHandle: from.handle,
          direction: "incoming",
          state: "PENDING",
        },
      });
      io.to(`user:${localUser.id}`).emit("federation:friend-request", { from: from.handle });
      return true;
    }

    case "friend.accept": {
      await cacheRemoteUser(from.handle, activity.body);
      await prisma.federatedFriendship.updateMany({
        where: { localUserId: localUser.id, remoteHandle: from.handle },
        data: { state: "ACCEPTED" },
      });
      io.to(`user:${localUser.id}`).emit("federation:friend-accept", { from: from.handle });
      return true;
    }

    case "friend.decline": {
      await prisma.federatedFriendship.updateMany({
        where: { localUserId: localUser.id, remoteHandle: from.handle },
        data: { state: "DECLINED" },
      });
      return true;
    }

    case "dm.message": {
      // Accetta messaggi solo da amicizie accettate (anti-spam di base).
      const friendship = await prisma.federatedFriendship.findUnique({
        where: {
          localUserId_remoteHandle: { localUserId: localUser.id, remoteHandle: from.handle },
        },
      });
      if (!friendship || friendship.state !== "ACCEPTED") return false;
      const remoteMsgId = String(activity.body.msgId ?? activity.id);
      const created = await prisma.federatedMessage
        .create({
          data: {
            localUserId: localUser.id,
            remoteHandle: from.handle,
            direction: "in",
            content: String(activity.body.content ?? ""),
            encrypted: activity.body.encrypted !== false,
            remoteMsgId,
          },
        })
        .catch(() => null); // vincolo unico → messaggio duplicato, ignora
      if (created) {
        io.to(`user:${localUser.id}`).emit("federation:message", {
          from: from.handle,
          message: { ...created, size: undefined },
        });
      }
      return true;
    }

    case "key.announce": {
      await cacheRemoteUser(from.handle, activity.body);
      return true;
    }

    default:
      return false;
  }
}

/** Aggiorna la cache dell'utente remoto con il materiale pubblico ricevuto. */
async function cacheRemoteUser(handle: string, body: Record<string, unknown>): Promise<void> {
  const addr = parseFederatedAddress(handle);
  if (!addr) return;
  const instance = await prisma.federatedInstance.findUnique({ where: { domain: addr.domain } });
  if (!instance) return;
  await prisma.remoteUser.upsert({
    where: { handle },
    update: {
      avatarUrl: str(body.avatarUrl),
      e2eePublicKey: str(body.e2eePublicKey),
      signalIdentityKey: str(body.signalIdentityKey),
    },
    create: {
      handle,
      username: addr.username,
      domain: addr.domain,
      instanceId: instance.id,
      avatarUrl: str(body.avatarUrl),
      e2eePublicKey: str(body.e2eePublicKey),
      signalIdentityKey: str(body.signalIdentityKey),
    },
  });
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
