import { useStore } from "../store";
import { Avatar } from "./Sidebar";
import { api } from "../api";

/** Colonna destra: membri del server con stato online e apertura DM rapida. */
export function MemberList() {
  const store = useStore();
  const g = store.activeGuild;
  if (!g?.members) return null;

  const online = g.members.filter((m) => store.onlineUserIds.has(m.user.id));
  const offline = g.members.filter((m) => !store.onlineUserIds.has(m.user.id));

  async function openDm(userId: string) {
    if (userId === store.me?.id) return;
    const { data } = await api.post(`/channels/dms/${userId}`);
    store.setActiveGuild(null);
    store.setActiveChannel(data.channel);
    const { data: dms } = await api.get("/channels/dms");
    store.setDms(dms.channels);
  }

  return (
    <aside className="hidden w-56 overflow-y-auto border-l border-space-700/50 bg-space-900/70 p-3 lg:block">
      <Group label={`In orbita — ${online.length}`} />
      {online.map((m) => (
        <MemberRow key={m.id} name={m.user.username} role={m.role} online onClick={() => void openDm(m.user.id)}>
          <Avatar user={m.user} size={8} />
        </MemberRow>
      ))}
      <Group label={`Offline — ${offline.length}`} />
      {offline.map((m) => (
        <MemberRow key={m.id} name={m.user.username} role={m.role} onClick={() => void openDm(m.user.id)}>
          <Avatar user={m.user} size={8} />
        </MemberRow>
      ))}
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

function MemberRow(props: {
  name: string;
  role: string;
  online?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={props.onClick}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-space-800 ${
        props.online ? "text-gray-200" : "text-gray-500 opacity-60"
      }`}
    >
      {props.children}
      <span className="truncate">{props.name}</span>
      {props.role === "OWNER" && <span title="Proprietario">👑</span>}
      {props.role === "ADMIN" && <span title="Admin">🛡️</span>}
    </button>
  );
}
