import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, getAccessToken, setTokens } from "../api";
import { connectSocket, disconnectSocket } from "../socket";
import { initVoice, getVoice } from "../voice";
import { useStore } from "../store";
import type { Message, VoicePeer } from "../types";
import { ensureIdentity, getDeviceSecret } from "../e2ee";
import { initSignal } from "../e2ee/signal";
import { initHistoryCache } from "../e2ee/history-cache";
import { t, useLang } from "../i18n";
import { GuildRail } from "../components/GuildRail";
import { Sidebar } from "../components/Sidebar";
import { Chat } from "../components/Chat";
import { MemberList } from "../components/MemberList";
import { VoicePanel } from "../components/VoicePanel";
import { Modals, useModals } from "../components/Modals";

export function MainApp() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const store = useStore();
  const modals = useModals();
  useLang((s) => s.lang); // ri-renderizza al cambio lingua

  // Badge nel titolo della tab: totale dei messaggi non letti
  const totalUnread = Object.values(store.unread).reduce((a, b) => a + b, 0);
  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Nebula` : "Nebula";
  }, [totalUnread]);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (!getAccessToken() && !localStorage.getItem("nebula:refresh")) {
        navigate("/login");
        return;
      }
      try {
        const [{ data: meData }, { data: guildData }, { data: dmData }, { data: unreadData }] =
          await Promise.all([
            api.get("/auth/me"),
            api.get("/guilds"),
            api.get("/channels/dms"),
            api.get("/channels/unreads"),
          ]);
        if (cancelled) return;
        store.setMe(meData.user);
        store.setGuilds(guildData.guilds);
        store.setDms(dmData.channels);
        store.setUnreads(unreadData.unreads ?? {}, unreadData.guildByChannel ?? {});

        // Identità E2EE del dispositivo → cache cronologia cifrata → protocollo Signal.
        void (async () => {
          try {
            await ensureIdentity(meData.user.id);
            const secret = getDeviceSecret();
            if (secret) await initHistoryCache(meData.user.id, secret);
          } catch (e) {
            console.warn("E2EE non inizializzata:", e);
          }
          try {
            await initSignal(meData.user.id);
          } catch (e) {
            console.warn("Signal non inizializzato:", e);
          }
        })();

        // Notifiche desktop (facoltative): chiediamo il permesso una sola volta.
        if ("Notification" in window && Notification.permission === "default") {
          void Notification.requestPermission();
        }

        const socket = connectSocket();
        const voice = await initVoice(socket);

        socket.on("ready", ({ onlineUserIds, iceServers }) => {
          useStore.getState().setOnline(onlineUserIds);
          voice.setIceServers?.(iceServers);
        });
        socket.on("presence:update", ({ userId, online }) =>
          useStore.getState().setPresence(userId, online)
        );
        socket.on("message:new", (msg: Message) => {
          const st = useStore.getState();
          st.addMessage(msg);
          const isMine = msg.author.id === st.me?.id;
          const isActive = st.activeChannel?.id === msg.channelId && !document.hidden;
          if (!isMine && !isActive) {
            st.bumpUnread(msg.channelId);
            if (
              "Notification" in window &&
              Notification.permission === "granted" &&
              document.hidden
            ) {
              new Notification(t("newMessageFrom", { name: msg.author.username }), {
                body: msg.encrypted ? "🔒" : msg.content.slice(0, 120),
              });
            }
          }
        });
        socket.on("message:updated", (msg: Message) => useStore.getState().updateMessage(msg));
        socket.on("message:deleted", ({ id, channelId }) =>
          useStore.getState().removeMessage(channelId, id)
        );
        socket.on("typing", ({ channelId, userId, username }) =>
          useStore.getState().setTyping(channelId, userId, username)
        );
        socket.on(
          "voice:state",
          ({ channelId, peers }: { channelId: string; peers: VoicePeer[] }) => {
            const st = useStore.getState();
            st.setVoiceRoom(channelId, peers);
            if (st.voiceChannelId === channelId) st.setVoicePeers(peers);
          }
        );
        setLoading(false);
      } catch {
        if (!cancelled) {
          setTokens(null, null);
          navigate("/login");
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
      getVoice()?.leave();
      disconnectSocket();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-gray-400">
        <span className="animate-pulse text-2xl">🪐 {t("loading")}</span>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <GuildRail modals={modals} />
      <Sidebar modals={modals} />
      <main className="flex min-w-0 flex-1 flex-col">
        {store.voiceChannelId && <VoicePanel />}
        <Chat />
      </main>
      {store.activeGuild && <MemberList />}
      <Modals controller={modals} />
    </div>
  );
}
