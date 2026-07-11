import { api } from "../api";
import { useStore } from "../store";
import type { ModalController } from "./Modals";

/** Colonna sinistra: home (DM), lista dei server, aggiungi/unisciti. */
export function GuildRail({ modals }: { modals: ModalController }) {
  const { guilds, activeGuild, setActiveGuild, setActiveChannel } = useStore();

  async function openGuild(id: string) {
    const { data } = await api.get(`/guilds/${id}`);
    setActiveGuild(data.guild);
    const firstText = data.guild.channels?.find((c: { type: string }) => c.type === "TEXT");
    setActiveChannel(firstText ?? null);
  }

  return (
    <nav className="flex w-[72px] flex-col items-center gap-2 overflow-y-auto border-r border-space-700/50 bg-space-950/80 py-3">
      <RailButton
        title="Messaggi diretti"
        active={!activeGuild}
        onClick={() => {
          setActiveGuild(null);
          setActiveChannel(null);
        }}
      >
        🏠
      </RailButton>
      <div className="h-px w-8 bg-space-600" />
      {guilds.map((g) => (
        <RailButton key={g.id} title={g.name} active={activeGuild?.id === g.id} onClick={() => openGuild(g.id)}>
          {g.iconUrl ? (
            <img src={g.iconUrl} alt={g.name} className="h-full w-full rounded-2xl object-cover" />
          ) : (
            <span className="text-sm font-bold">{initials(g.name)}</span>
          )}
        </RailButton>
      ))}
      <RailButton title="Crea un server" onClick={() => modals.open("createGuild")}>
        <span className="text-xl text-green-400">+</span>
      </RailButton>
      <RailButton title="Unisciti con un invito" onClick={() => modals.open("joinInvite")}>
        <span className="text-lg text-comet-400">🔗</span>
      </RailButton>
      <div className="mt-auto" />
      <RailButton title="Piani cloud" onClick={() => modals.open("plans")}>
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
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      title={props.title}
      onClick={props.onClick}
      className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl transition-all hover:rounded-xl ${
        props.active
          ? "bg-nebula-500 text-white ring-2 ring-nebula-400/60"
          : "bg-space-700 text-gray-200 hover:bg-nebula-500/70"
      }`}
    >
      {props.children}
    </button>
  );
}
