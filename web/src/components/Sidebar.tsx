import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setTokens } from "../api";
import { useStore } from "../store";
import { getSocket, disconnectSocket } from "../socket";
import { getVoice } from "../voice";
import { t, useLang, LANGS, type Lang } from "../i18n";
import type { Channel, User } from "../types";
import type { ModalController } from "./Modals";

/** Colonna canali: canali del server attivo oppure DM/amici. */
export function Sidebar({ modals }: { modals: ModalController }) {
  const store = useStore();
  const g = store.activeGuild;
  useLang((s) => s.lang);

  return (
    <aside className="flex w-60 flex-col border-r border-space-700/50 bg-space-900/70">
      <header className="flex h-12 items-center justify-between border-b border-space-700/50 px-4">
        <h2 className="truncate font-bold text-white">{g ? g.name : t("dmTitle")}</h2>
        {g && (
          <button
            title={t("createInvite")}
            onClick={() => modals.open("invite")}
            className="text-gray-400 transition hover:text-comet-400"
          >
            🔗
          </button>
        )}
      </header>
      <div className="flex-1 overflow-y-auto p-2">
        {g ? <GuildChannels modals={modals} /> : <DmList modals={modals} />}
      </div>
      <UserFooter modals={modals} />
    </aside>
  );
}

function GuildChannels({ modals }: { modals: ModalController }) {
  const store = useStore();
  const g = store.activeGuild!;
  const canManage = g.myRole !== "MEMBER" || g.ownerId === store.me?.id;
  const text = (g.channels ?? []).filter((c) => c.type === "TEXT");
  const voice = (g.channels ?? []).filter((c) => c.type === "VOICE");

  async function joinVoice(channel: Channel) {
    const mesh = getVoice();
    if (!mesh) return;
    if (store.voiceChannelId === channel.id) return;
    if (store.voiceChannelId) mesh.leave();
    try {
      const peers = await mesh.join(channel.id);
      if (peers !== null) store.setVoice(channel.id, useStore.getState().voiceRooms[channel.id] ?? []);
    } catch (e) {
      alert(t("micUnavailable") + (e as Error).message);
    }
  }

  async function deleteChannel(c: Channel) {
    if (!confirm(t("deleteChannelConfirm", { name: c.name ?? "" }))) return;
    await api.delete(`/guilds/${g.id}/channels/${c.id}`);
    const { data } = await api.get(`/guilds/${g.id}`);
    store.setActiveGuild(data.guild);
    if (store.activeChannel?.id === c.id) store.setActiveChannel(null);
  }

  return (
    <>
      <SectionTitle
        label={t("textChannels")}
        onAdd={canManage ? () => modals.open("createChannel") : undefined}
      />
      {text.map((c) => (
        <ChannelRow
          key={c.id}
          icon="#"
          name={c.name ?? ""}
          active={store.activeChannel?.id === c.id}
          unread={store.unread[c.id]}
          onClick={() => store.setActiveChannel(c)}
          onDelete={canManage ? () => void deleteChannel(c) : undefined}
        />
      ))}
      <SectionTitle label={t("voiceChannels")} />
      {voice.map((c) => {
        const inRoom = store.voiceRooms[c.id] ?? [];
        return (
          <div key={c.id}>
            <ChannelRow
              icon="🔊"
              name={c.name ?? ""}
              active={store.voiceChannelId === c.id}
              onClick={() => void joinVoice(c)}
              onDelete={canManage ? () => void deleteChannel(c) : undefined}
            />
            {inRoom.map((p) => (
              <div key={p.socketId} className="ml-8 flex items-center gap-1.5 py-0.5 text-xs text-gray-400">
                <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
                {p.username} {p.screen && <span title={t("sharingScreen")}>🖥️</span>}
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

function DmList({ modals }: { modals: ModalController }) {
  const store = useStore();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<User[]>([]);

  useEffect(() => {
    const t = setTimeout(async () => {
      if (query.trim().length < 2) {
        setResults([]);
        return;
      }
      const { data } = await api.get("/users/search", { params: { q: query } });
      setResults(data.users);
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  async function openDm(userId: string) {
    const { data } = await api.post(`/channels/dms/${userId}`);
    const { data: dms } = await api.get("/channels/dms");
    store.setDms(dms.channels);
    store.setActiveChannel(data.channel);
    setQuery("");
    setResults([]);
  }

  return (
    <>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("searchUsers")}
        className="mb-2 w-full rounded-md border border-space-600 bg-space-800 px-2 py-1.5 text-sm outline-none focus:border-nebula-400"
      />
      {results.map((u) => (
        <button
          key={u.id}
          onClick={() => void openDm(u.id)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-gray-300 hover:bg-space-700"
        >
          <Avatar user={u} size={7} /> {u.username}
          <span className="ml-auto text-xs text-comet-400">{t("openDm")}</span>
        </button>
      ))}
      <SectionTitle label={t("conversations")} onAdd={() => modals.open("createGroup")} />
      {store.dms.map((c) => {
        const others = (c.members ?? []).filter((m) => m.id !== store.me?.id);
        const label =
          c.type === "GROUP_DM" ? (c.name ?? t("emptyGroupHint")) : (others[0]?.username ?? "?");
        const unreadCount = store.unread[c.id] ?? 0;
        const online = others.some((o) => store.onlineUserIds.has(o.id));
        return (
          <button
            key={c.id}
            onClick={() => store.setActiveChannel(c)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition ${
              store.activeChannel?.id === c.id
                ? "bg-space-700 text-white"
                : "text-gray-400 hover:bg-space-800 hover:text-gray-200"
            }`}
          >
            <span className="relative">
              {c.type === "GROUP_DM" ? "👥" : <Avatar user={others[0]} size={7} />}
              {online && (
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-space-900 bg-green-400" />
              )}
            </span>
            <span className="truncate">{label}</span>
            {unreadCount > 0 && <UnreadBadge n={unreadCount} />}
          </button>
        );
      })}
    </>
  );
}

export function UnreadBadge({ n }: { n: number }) {
  return (
    <span className="ml-auto min-w-5 rounded-full bg-red-500 px-1.5 py-0.5 text-center text-[10px] font-bold leading-none text-white">
      {n > 99 ? "99+" : n}
    </span>
  );
}

export function Avatar({ user, size = 8 }: { user?: User; size?: number }) {
  const px = size * 4;
  if (user?.avatarUrl) {
    return (
      <img
        src={user.avatarUrl}
        alt={user.username}
        style={{ width: px, height: px }}
        className="rounded-full object-cover"
      />
    );
  }
  return (
    <span
      style={{ width: px, height: px }}
      className="flex items-center justify-center rounded-full bg-gradient-to-br from-nebula-500 to-comet-400 text-xs font-bold text-white"
    >
      {(user?.username ?? "?")[0]?.toUpperCase()}
    </span>
  );
}

function SectionTitle({ label, onAdd }: { label: string; onAdd?: () => void }) {
  return (
    <div className="mb-1 mt-3 flex items-center justify-between px-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
      {label}
      {onAdd && (
        <button onClick={onAdd} title="Aggiungi" className="text-gray-400 hover:text-white">
          +
        </button>
      )}
    </div>
  );
}

function ChannelRow(props: {
  icon: string;
  name: string;
  active: boolean;
  unread?: number;
  onClick: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      className={`group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition ${
        props.active ? "bg-space-700 text-white" : "text-gray-400 hover:bg-space-800 hover:text-gray-200"
      }`}
    >
      <button onClick={props.onClick} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <span className="w-4 text-center text-gray-500">{props.icon}</span>
        <span className="truncate">{props.name}</span>
      </button>
      {(props.unread ?? 0) > 0 && <UnreadBadge n={props.unread!} />}
      {props.onDelete && (
        <button
          onClick={props.onDelete}
          title={t("deleteTooltip")}
          className="hidden text-xs text-gray-500 hover:text-red-400 group-hover:block"
        >
          🗑
        </button>
      )}
    </div>
  );
}

function UserFooter({ modals }: { modals: ModalController }) {
  const { me } = useStore();
  const navigate = useNavigate();
  const { lang, setLang } = useLang();

  async function logout() {
    const refresh = localStorage.getItem("nebula:refresh");
    try {
      await api.post("/auth/logout", { refreshToken: refresh });
    } catch {
      /* logout best-effort */
    }
    getVoice()?.leave();
    disconnectSocket();
    setTokens(null, null);
    navigate("/login");
  }

  if (!me) return null;
  const used = Number(me.storageUsed ?? 0);
  const quota = Number(me.storageQuota ?? 1);
  return (
    <footer className="border-t border-space-700/50 bg-space-950/60 p-3">
      <div className="flex items-center gap-2">
        <Avatar user={me} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{me.username}</p>
          <p className="text-xs text-gray-500">
            {t("plan")} {me.plan ?? "FREE"}
          </p>
        </div>
        <button
          onClick={() => modals.open("identity")}
          title={t("deviceKeys")}
          className="text-gray-400 hover:text-star-300"
        >
          🔑
        </button>
        <button onClick={() => void logout()} title={t("logout")} className="text-gray-400 hover:text-red-400">
          ⏻
        </button>
      </div>
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        className="mt-2 w-full rounded-md border border-space-600 bg-space-800 px-1 py-1 text-xs text-gray-300 outline-none"
      >
        {LANGS.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </select>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-space-700">
        <div
          className="h-full rounded-full bg-gradient-to-r from-nebula-500 to-comet-400"
          style={{ width: `${Math.min(100, (used / quota) * 100)}%` }}
        />
      </div>
      <p className="mt-1 text-[10px] text-gray-500">
        {t("cloud")}: {formatBytes(used)} / {formatBytes(quota)}
      </p>
    </footer>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(1)} ${units[i]}`;
}

// Mantiene vivo il riferimento al socket per i typing indicator della chat
export { getSocket };
