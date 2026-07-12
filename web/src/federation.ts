import { api } from "./api";
import type { FederatedFriend, FederatedMessage, User } from "./types";

/**
 * Client della federazione. Gli amici remoti sono identificati da un handle
 * "username@domain"; la loro card contiene il materiale pubblico E2EE, quindi
 * la cifratura funziona anche verso un altro server Nebula.
 */

export async function federationInfo(): Promise<{ enabled: boolean; domain: string }> {
  try {
    const { data } = await api.get("/federation/info");
    return { enabled: Boolean(data.enabled), domain: data.domain };
  } catch {
    return { enabled: false, domain: "" };
  }
}

export async function myHandle(): Promise<string | null> {
  try {
    const { data } = await api.get("/federation/me");
    return data.handle as string;
  } catch {
    return null;
  }
}

export async function listFederatedFriends(): Promise<FederatedFriend[]> {
  const { data } = await api.get("/federation/friends");
  return data.friends as FederatedFriend[];
}

export async function requestFederatedFriend(handle: string): Promise<{ delivered: boolean }> {
  const { data } = await api.post("/federation/friends/request", { handle });
  return { delivered: Boolean(data.delivered) };
}

export async function acceptFederatedFriend(handle: string): Promise<void> {
  await api.post("/federation/friends/accept", { handle });
}

export async function federatedMessages(handle: string): Promise<FederatedMessage[]> {
  const { data } = await api.get(`/federation/dm/${encodeURIComponent(handle)}/messages`);
  return data.messages as FederatedMessage[];
}

export async function sendFederatedMessage(
  handle: string,
  content: string,
  encrypted: boolean
): Promise<FederatedMessage> {
  const { data } = await api.post("/federation/dm", { handle, content, encrypted });
  return data.message as FederatedMessage;
}

/**
 * Rappresenta un amico remoto come `User` per riusare il cifrario E2EE v1
 * (ECDH statico) sulla sua chiave pubblica federata.
 */
export function remoteAsUser(friend: FederatedFriend): User | null {
  if (!friend.remote?.e2eePublicKey) return null;
  return {
    id: friend.handle, // l'handle fa da id stabile
    username: friend.remote.username,
    avatarUrl: friend.remote.avatarUrl,
    publicKey: friend.remote.e2eePublicKey,
  };
}
