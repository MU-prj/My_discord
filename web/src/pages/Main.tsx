import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, getAccessToken, setTokens } from "../api";
import { connectSocket, disconnectSocket } from "../socket";
import { initVoice, getVoice } from "../voice";
import { useStore } from "../store";
import type { Message, VoicePeer } from "../types";
import { ensureIdentity } from "../e2ee";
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

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (!getAccessToken() && !localStorage.getItem("nebula:refresh")) {
        navigate("/login");
        return;
      }
      try {
        const [{ data: meData }, { data: guildData }, { data: dmData }] = await Promise.all([
          api.get("/auth/me"),
          api.get("/guilds"),
          api.get("/channels/dms"),
        ]);
        if (cancelled) return;
        store.setMe(meData.user);
        store.setGuilds(guildData.guilds);
        store.setDms(dmData.channels);

        // Identità E2EE del dispositivo: genera/carica le chiavi e pubblica la pubblica.
        ensureIdentity(meData.user.id).catch((e) =>
          console.warn("E2EE non inizializzata:", e)
        );

        const socket = connectSocket();
        const mesh = initVoice(socket);

        socket.on("ready", ({ onlineUserIds, iceServers }) => {
          useStore.getState().setOnline(onlineUserIds);
          mesh.setIceServers(iceServers);
        });
        socket.on("presence:update", ({ userId, online }) =>
          useStore.getState().setPresence(userId, online)
        );
        socket.on("message:new", (msg: Message) => useStore.getState().addMessage(msg));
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
        <span className="animate-pulse text-2xl">🪐 Allineamento orbitale…</span>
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
