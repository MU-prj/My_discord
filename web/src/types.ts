export interface User {
  id: string;
  username: string;
  email?: string;
  avatarUrl: string | null;
  bio?: string | null;
  publicKey?: string | null;
  plan?: "FREE" | "PLUS" | "PRO";
  storageUsed?: string;
  storageQuota?: string;
}

export type ChannelType = "TEXT" | "VOICE" | "DM" | "GROUP_DM";

export interface Channel {
  id: string;
  type: ChannelType;
  name: string | null;
  topic?: string | null;
  guildId: string | null;
  members?: User[];
}

export interface Guild {
  id: string;
  name: string;
  description?: string | null;
  iconUrl: string | null;
  ownerId: string;
  channels?: Channel[];
  members?: { id: string; role: string; user: User }[];
  myRole?: string;
}

export interface Attachment {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  size: string;
  encrypted?: boolean;
}

export interface Message {
  id: string;
  channelId: string;
  content: string;
  encrypted?: boolean;
  author: User;
  attachments: Attachment[];
  editedAt: string | null;
  createdAt: string;
}

export interface VoicePeer {
  socketId: string;
  userId: string;
  username: string;
  screen: boolean;
}

export interface PlanInfo {
  key: "FREE" | "PLUS" | "PRO";
  name: string;
  quotaBytes: string;
  priceEur: number;
}

export interface FederatedFriend {
  handle: string; // username@domain
  direction: "outgoing" | "incoming";
  state: "PENDING" | "ACCEPTED" | "DECLINED";
  remote: {
    username: string;
    domain: string;
    avatarUrl: string | null;
    e2eePublicKey: string | null;
    signalIdentityKey: string | null;
  } | null;
}

export interface FederatedMessage {
  id: string;
  remoteHandle: string;
  direction: "in" | "out";
  content: string;
  encrypted: boolean;
  createdAt: string;
}
