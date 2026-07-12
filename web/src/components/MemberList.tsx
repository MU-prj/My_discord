import { useStore } from "../store";
import { Avatar } from "./Sidebar";
import { api } from "../api";
import { t, useLang } from "../i18n";

/**
 * Colonna destra: membri del server con stato online, apertura DM rapida
 * e azioni di moderazione (kick/ban per owner e admin, trasferimento
 * di proprietà per il solo owner).
 */
export function MemberList() {
  const store = useStore();
  const g = store.activeGuild;
  useLang((s) => s.lang);
  if (!g?.members) return null;

  const myMembership = g.members.find((m) => m.user.id === store.me?.id);
  const myRole = g.ownerId === store.me?.id ? "OWNER" : (myMembership?.role ?? "MEMBER");

  const online = g.members.filter((m) => store.onlineUserIds.has(m.user.id));
  const offline = g.members.filter((m) => !store.onlineUserIds.has(m.user.id));

  async function refreshGuild() {
    const { data } = await api.get(`/guilds/${g!.id}`);
    store.setActiveGuild(data.guild);
  }

  async function openDm(userId: string) {
    if (userId === store.me?.id) return;
    const { data } = await api.post(`/channels/dms/${userId}`);
    store.setActiveGuild(null);
    store.setActiveChannel(data.channel);
    const { data: dms } = await api.get("/channels/dms");
    store.setDms(dms.channels);
  }

  async function kick(userId: string, name: string) {
    if (!confirm(t("kickConfirm", { name }))) return;
    await api.delete(`/guilds/${g!.id}/members/${userId}`);
    await refreshGuild();
  }

  async function ban(userId: string, name: string) {
    if (!confirm(t("banConfirm", { name }))) return;
    await api.post(`/guilds/${g!.id}/bans/${userId}`);
    await refreshGuild();
  }

  async function transfer(userId: string, name: string) {
    if (!confirm(t("transferConfirm", { name }))) return;
    await api.post(`/guilds/${g!.id}/transfer`, { userId });
    await refreshGuild();
  }

  function canModerate(targetRole: string): boolean {
    if (targetRole === "OWNER") return false;
    if (myRole === "OWNER") return true;
    return myRole === "ADMIN" && targetRole === "MEMBER";
  }

  function renderMember(m: { id: string; role: string; user: { id: string; username: string } }, isOnline: boolean) {
    const self = m.user.id === store.me?.id;
    return (
      <div
        key={m.id}
        className={`group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition hover:bg-space-800 ${
          isOnline ? "text-gray-200" : "text-gray-500 opacity-60"
        }`}
      >
        <button onClick={() => void openDm(m.user.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <Avatar user={m.user as never} size={8} />
          <span className="truncate">{m.user.username}</span>
          {m.role === "OWNER" && <span title={t("ownerBadge")}>👑</span>}
          {m.role === "ADMIN" && <span title={t("adminBadge")}>🛡️</span>}
        </button>
        {!self && canModerate(m.role) && (
          <span className="hidden gap-1 group-hover:flex">
            <button
              onClick={() => void kick(m.user.id, m.user.username)}
              title={t("kick")}
              className="text-xs text-gray-500 hover:text-yellow-400"
            >
              🥾
            </button>
            <button
              onClick={() => void ban(m.user.id, m.user.username)}
              title={t("ban")}
              className="text-xs text-gray-500 hover:text-red-400"
            >
              🔨
            </button>
          </span>
        )}
        {!self && myRole === "OWNER" && m.role !== "OWNER" && (
          <button
            onClick={() => void transfer(m.user.id, m.user.username)}
            title={t("makeOwner")}
            className="hidden text-xs text-gray-500 hover:text-star-300 group-hover:block"
          >
            👑
          </button>
        )}
      </div>
    );
  }

  return (
    <aside className="hidden w-56 overflow-y-auto border-l border-space-700/50 bg-space-900/70 p-3 lg:block">
      <Group label={t("online", { n: online.length })} />
      {online.map((m) => renderMember(m, true))}
      <Group label={t("offline", { n: offline.length })} />
      {offline.map((m) => renderMember(m, false))}
    </aside>
  );
}

function Group({ label }: { label: string }) {
  return (
    <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wider text-gray-500 first:mt-0">
      {label}
    </p>
  );
}
