import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { getVoice } from "../voice";
import { t, useLang } from "../i18n";

/**
 * Pannello vocale attivo: partecipanti, mute, condivisione schermo,
 * riproduzione degli stream remoti (audio nascosto, schermi in video).
 */
export function VoicePanel() {
  const store = useStore();
  const [muted, setMuted] = useState(false);
  useLang((s) => s.lang);
  const [streams, setStreams] = useState<Map<string, { audio?: MediaStream; screen?: MediaStream }>>(
    new Map()
  );

  useEffect(() => {
    const mesh = getVoice();
    if (!mesh) return;
    mesh.onStream = (socketId, stream, kind) => {
      setStreams((prev) => {
        const next = new Map(prev);
        const entry = { ...(next.get(socketId) ?? {}) };
        if (stream) entry[kind] = stream;
        else delete entry[kind];
        if (Object.keys(entry).length === 0) next.delete(socketId);
        else next.set(socketId, entry);
        return next;
      });
    };
    mesh.onScreenEnded = () => useStore.getState().setScreenSharing(false);
  }, []);

  function leave() {
    getVoice()?.leave();
    store.setVoice(null, []);
    store.setScreenSharing(false);
    setStreams(new Map());
  }

  function toggleMute() {
    getVoice()?.setMuted(!muted);
    setMuted(!muted);
  }

  async function toggleScreen() {
    const mesh = getVoice();
    if (!mesh) return;
    if (store.screenSharing) {
      mesh.stopScreenShare();
      store.setScreenSharing(false);
    } else {
      try {
        await mesh.startScreenShare();
        store.setScreenSharing(true);
      } catch {
        /* utente ha annullato la selezione dello schermo */
      }
    }
  }

  const screens = Array.from(streams.entries()).filter(([, s]) => s.screen);
  // La mesh identifica i peer per socketId, l'SFU per userId: cerca su entrambi
  const peerName = (id: string) =>
    id === "self"
      ? t("you")
      : store.voicePeers.find((p) => p.socketId === id || p.userId === id)?.username ?? "…";

  return (
    <section className="border-b border-space-700/50 bg-space-900/80 p-3">
      <div className="flex items-center gap-3">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-green-400">
          <span className="h-2 w-2 animate-pulse rounded-full bg-green-400" />
          {t("voiceConnected")}
        </span>
        <div className="flex -space-x-1">
          {store.voicePeers.map((p) => (
            <span
              key={p.socketId}
              title={p.username}
              className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-space-900 bg-gradient-to-br from-nebula-500 to-comet-400 text-[10px] font-bold text-white"
            >
              {p.username[0]?.toUpperCase()}
            </span>
          ))}
        </div>
        <div className="ml-auto flex gap-2">
          <VoiceButton onClick={toggleMute} active={muted} title={muted ? t("micUnmute") : t("micMute")}>
            {muted ? "🔇" : "🎙️"}
          </VoiceButton>
          <VoiceButton
            onClick={() => void toggleScreen()}
            active={store.screenSharing}
            title={store.screenSharing ? t("stopShare") : t("shareScreen")}
          >
            🖥️
          </VoiceButton>
          <VoiceButton onClick={leave} danger title={t("disconnect")}>
            📞
          </VoiceButton>
        </div>
      </div>

      {screens.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          {screens.map(([socketId, s]) => (
            <figure key={socketId} className="overflow-hidden rounded-lg border border-space-600">
              <VideoView stream={s.screen!} />
              <figcaption className="bg-space-950/80 px-2 py-1 text-xs text-gray-300">
                {t("screenOf", { name: peerName(socketId) })}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {/* Audio remoto (elementi nascosti) */}
      {Array.from(streams.entries())
        .filter(([id, s]) => s.audio && id !== "self")
        .map(([id, s]) => (
          <AudioSink key={id} stream={s.audio!} />
        ))}
    </section>
  );
}

function VoiceButton(props: {
  onClick: () => void;
  title: string;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={props.onClick}
      title={props.title}
      className={`flex h-9 w-9 items-center justify-center rounded-lg text-lg transition ${
        props.danger
          ? "bg-red-500/20 hover:bg-red-500/40"
          : props.active
            ? "bg-nebula-500 text-white"
            : "bg-space-700 hover:bg-space-600"
      }`}
    >
      {props.children}
    </button>
  );
}

function VideoView({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className="max-h-72 w-full bg-black object-contain" />;
}

function AudioSink({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <audio ref={ref} autoPlay />;
}
