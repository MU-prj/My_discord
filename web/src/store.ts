import { create } from "zustand";
import type { User, Guild, Channel, Message, VoicePeer } from "./types";

interface NebulaState {
  me: User | null;
  guilds: Guild[];
  activeGuild: Guild | null;
  dms: Channel[];
  activeChannel: Channel | null;
  messages: Record<string, Message[]>; // channelId → messaggi
  onlineUserIds: Set<string>;
  typing: Record<string, { userId: string; username: string; at: number }[]>;
  // Stato vocale
  voiceChannelId: string | null;
  voicePeers: VoicePeer[];
  voiceRooms: Record<string, VoicePeer[]>; // channelId → chi è in vocale
  screenSharing: boolean;
  unread: Record<string, number>; // channelId → messaggi non letti
  guildByChannel: Record<string, string>; // channelId → guildId (per i badge sulla rail)

  setMe(me: User | null): void;
  setGuilds(guilds: Guild[]): void;
  setActiveGuild(g: Guild | null): void;
  setDms(dms: Channel[]): void;
  setActiveChannel(c: Channel | null): void;
  setMessages(channelId: string, msgs: Message[]): void;
  prependMessages(channelId: string, msgs: Message[]): void;
  addMessage(msg: Message): void;
  updateMessage(msg: Message): void;
  removeMessage(channelId: string, id: string): void;
  setPresence(userId: string, online: boolean): void;
  setOnline(ids: string[]): void;
  setTyping(channelId: string, userId: string, username: string): void;
  setVoice(channelId: string | null, peers: VoicePeer[]): void;
  setVoicePeers(peers: VoicePeer[]): void;
  setVoiceRoom(channelId: string, peers: VoicePeer[]): void;
  setScreenSharing(on: boolean): void;
  setUnreads(unread: Record<string, number>, guildByChannel: Record<string, string>): void;
  bumpUnread(channelId: string): void;
  clearUnread(channelId: string): void;
}

export const useStore = create<NebulaState>((set) => ({
  me: null,
  guilds: [],
  activeGuild: null,
  dms: [],
  activeChannel: null,
  messages: {},
  onlineUserIds: new Set(),
  typing: {},
  voiceChannelId: null,
  voicePeers: [],
  voiceRooms: {},
  screenSharing: false,
  unread: {},
  guildByChannel: {},

  setMe: (me) => set({ me }),
  setGuilds: (guilds) => set({ guilds }),
  setActiveGuild: (activeGuild) => set({ activeGuild }),
  setDms: (dms) => set({ dms }),
  setActiveChannel: (activeChannel) => set({ activeChannel }),
  setMessages: (channelId, msgs) =>
    set((s) => ({ messages: { ...s.messages, [channelId]: msgs } })),
  prependMessages: (channelId, msgs) =>
    set((s) => ({
      messages: { ...s.messages, [channelId]: [...msgs, ...(s.messages[channelId] ?? [])] },
    })),
  addMessage: (msg) =>
    set((s) => {
      const list = s.messages[msg.channelId] ?? [];
      if (list.some((m) => m.id === msg.id)) return s;
      return { messages: { ...s.messages, [msg.channelId]: [...list, msg] } };
    }),
  updateMessage: (msg) =>
    set((s) => ({
      messages: {
        ...s.messages,
        [msg.channelId]: (s.messages[msg.channelId] ?? []).map((m) =>
          m.id === msg.id ? msg : m
        ),
      },
    })),
  removeMessage: (channelId, id) =>
    set((s) => ({
      messages: {
        ...s.messages,
        [channelId]: (s.messages[channelId] ?? []).filter((m) => m.id !== id),
      },
    })),
  setPresence: (userId, online) =>
    set((s) => {
      const next = new Set(s.onlineUserIds);
      if (online) next.add(userId);
      else next.delete(userId);
      return { onlineUserIds: next };
    }),
  setOnline: (ids) => set({ onlineUserIds: new Set(ids) }),
  setTyping: (channelId, userId, username) =>
    set((s) => {
      const now = Date.now();
      const list = (s.typing[channelId] ?? []).filter(
        (t) => t.userId !== userId && now - t.at < 4000
      );
      return { typing: { ...s.typing, [channelId]: [...list, { userId, username, at: now }] } };
    }),
  setVoice: (voiceChannelId, voicePeers) => set({ voiceChannelId, voicePeers }),
  setVoicePeers: (voicePeers) => set({ voicePeers }),
  setVoiceRoom: (channelId, peers) =>
    set((s) => ({ voiceRooms: { ...s.voiceRooms, [channelId]: peers } })),
  setScreenSharing: (screenSharing) => set({ screenSharing }),
  setUnreads: (unread, guildByChannel) => set({ unread, guildByChannel }),
  bumpUnread: (channelId) =>
    set((s) => ({ unread: { ...s.unread, [channelId]: (s.unread[channelId] ?? 0) + 1 } })),
  clearUnread: (channelId) =>
    set((s) => ({ unread: { ...s.unread, [channelId]: 0 } })),
}));
