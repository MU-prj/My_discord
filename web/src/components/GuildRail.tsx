import { api } from "../api";
import { useStore } from "../store";
import { t, useLang } from "../i18n";
import type { ModalController } from "./Modals";

/** Colonna sinistra: home (DM), lista dei server, aggiungi/unisciti. */
export function GuildRail({ modals }: { modals: ModalController }) {
  const { guilds, activeGuild, setActiveGuild, setActiveChannel, unread, guildByChannel } =
    useStore();
  useLang((s) => s.lang);

  // Non letti aggregati per server (per il puntino rosso sulla rail)
  const unreadByGuild: Record<string, number> = {};
  for (const [channelId, n] of Object.entries(unread)) {
    const gid = guildByChannel[channelId];
    if (gid && n > 0) unreadByGuild[gid] = (unreadByGuild[gid] ?? 0) + n;
  }
  const dmUnread = Object.entries(unread).reduce(
    (acc, [channelId, n]) => (guildByChannel[channelId] ? acc : acc + n),
    0
  );

  async function openGuild(id: string) {
    const { data } = await api.get(`/guilds/${id}`);
    setActiveGuild(data.guild);
    const firstText = data.guild.channels?.find((c: { type: string }) => c.type === "TEXT");
    setActiveChannel(firstText ?? null);
  }

  return (
    <nav className="flex w-[72px] flex-col items-center gap-2 overflow-y-auto border-r border-space-700/50 bg-space-950/80 py-3">
      <RailButton
        title={t("homeTooltip")}
        active={!activeGuild}
        badge={dmUnread}
        onClick={() => {
          setActiveGuild(null);
          setActiveChannel(null);
        }}
      >
        🏠
      </RailButton>
      <div className="h-px w-8 bg-space-600" />
      {guilds.map((g) => (
        <RailButton
          key={g.id}
          title={g.name}
          active={activeGuild?.id === g.id}
          badge={unreadByGuild[g.id]}
          onClick={() => openGuild(g.id)}
        >
          {g.iconUrl ? (
            <img src={g.iconUrl} alt={g.name} className="h-full w-full rounded-2xl object-cover" />
          ) : (
            <span className="text-sm font-bold">{initials(g.name)}</span>
          )}
        </RailButton>
      ))}
      <RailButton title={t("createGuildTooltip")} onClick={() => modals.open("createGuild")}>
        <span className="text-xl text-green-400">+</span>
      </RailButton>
      <RailButton title={t("joinTooltip")} onClick={() => modals.open("joinInvite")}>
        <span className="text-lg text-comet-400">🔗</span>
      </RailButton>
      <div className="mt-auto" />
      <RailButton title={t("fedTooltip")} onClick={() => modals.open("federation")}>
        <span className="text-lg text-comet-400">🌐</span>
      </RailButton>
      <RailButton title={t("plansTooltip")} onClick={() => modals.open("plans")}>
        <span className="text-lg text-star-300">✨</span>
      </RailButton>
    </nav>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 3)
    .toUpperCase();
}

function RailButton(props: {
  title: string;
  active?: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <span className="relative shrink-0">
      <button
        title={props.title}
        onClick={props.onClick}
        className={`flex h-12 w-12 items-center justify-center overflow-hidden rounded-2xl transition-all hover:rounded-xl ${
          props.active
            ? "bg-nebula-500 text-white ring-2 ring-nebula-400/60"
            : "bg-space-700 text-gray-200 hover:bg-nebula-500/70"
        }`}
      >
        {props.children}
      </button>
      {(props.badge ?? 0) > 0 && (
        <span className="absolute -bottom-0.5 -right-0.5 min-w-4 rounded-full border-2 border-space-950 bg-red-500 px-1 text-center text-[9px] font-bold leading-3 text-white">
          {props.badge! > 99 ? "99+" : props.badge}
        </span>
      )}
    </span>
  );
}
