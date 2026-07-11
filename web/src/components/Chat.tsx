import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { getSocket } from "../socket";
import type { Attachment, Message } from "../types";
import { Avatar, formatBytes } from "./Sidebar";

/** Vista chat: cronologia, allegati multimediali, typing, invio con upload. */
export function Chat() {
  const store = useStore();
  const channel = store.activeChannel;
  const messages = channel ? (store.messages[channel.id] ?? []) : [];
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!channel) return;
    const socket = getSocket();
    socket?.emit("channel:subscribe", channel.id);
    if (!useStore.getState().messages[channel.id]) {
      void api
        .get(`/channels/${channel.id}/messages`)
        .then(({ data }) => useStore.getState().setMessages(channel.id, data.messages));
    }
    return () => {
      socket?.emit("channel:unsubscribe", channel.id);
    };
  }, [channel?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, channel?.id]);

  if (!channel) {
    return (
      <div className="starfield relative flex flex-1 flex-col items-center justify-center text-gray-500">
        <span className="mb-3 text-5xl">🌌</span>
        <p className="text-lg">Scegli un canale o apri una DM per iniziare.</p>
        <p className="text-sm">La galassia è tua.</p>
      </div>
    );
  }

  const typing = (store.typing[channel.id] ?? []).filter(
    (t) => Date.now() - t.at < 4000 && t.userId !== store.me?.id
  );

  const title =
    channel.type === "DM"
      ? (channel.members ?? []).find((m) => m.id !== store.me?.id)?.username ?? "DM"
      : channel.name ?? "canale";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-space-700/50 px-4">
        <span className="text-gray-500">{channel.type === "TEXT" ? "#" : "@"}</span>
        <h3 className="font-bold text-white">{title}</h3>
        {channel.topic && <span className="truncate text-sm text-gray-500">— {channel.topic}</span>}
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {messages.map((m, i) => (
          <MessageRow key={m.id} msg={m} compact={messages[i - 1]?.author.id === m.author.id} />
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="h-5 px-4 text-xs text-gray-400">
        {typing.length > 0 && (
          <span className="animate-pulse">
            ✍️ {typing.map((t) => t.username).join(", ")} sta scrivendo…
          </span>
        )}
      </div>

      <Composer channelId={channel.id} placeholder={`Messaggio in ${title}`} />
    </div>
  );
}

function MessageRow({ msg, compact }: { msg: Message; compact: boolean }) {
  const me = useStore((s) => s.me);
  const mine = msg.author.id === me?.id;

  async function remove() {
    if (!confirm("Eliminare questo messaggio?")) return;
    await api.delete(`/channels/${msg.channelId}/messages/${msg.id}`);
  }

  return (
    <div className={`group flex gap-3 rounded px-2 hover:bg-space-800/50 ${compact ? "py-0.5" : "mt-3 py-1"}`}>
      <div className="w-10 shrink-0">{!compact && <Avatar user={msg.author} size={10} />}</div>
      <div className="min-w-0 flex-1">
        {!compact && (
          <p className="flex items-baseline gap-2">
            <span className="font-semibold text-nebula-400">{msg.author.username}</span>
            <span className="text-[10px] text-gray-500">
              {new Date(msg.createdAt).toLocaleString("it-IT")}
            </span>
          </p>
        )}
        {msg.content && (
          <p className="whitespace-pre-wrap break-words text-[15px] text-gray-200">
            {msg.content}
            {msg.editedAt && <span className="ml-1 text-[10px] text-gray-500">(modificato)</span>}
          </p>
        )}
        {msg.attachments.map((a) => (
          <AttachmentView key={a.id} a={a} />
        ))}
      </div>
      {mine && (
        <button
          onClick={() => void remove()}
          title="Elimina"
          className="hidden self-start text-xs text-gray-500 hover:text-red-400 group-hover:block"
        >
          🗑
        </button>
      )}
    </div>
  );
}

function AttachmentView({ a }: { a: Attachment }) {
  if (a.mimeType.startsWith("image/")) {
    return (
      <a href={a.url} target="_blank" rel="noreferrer">
        <img src={a.url} alt={a.filename} className="mt-1 max-h-80 max-w-md rounded-lg" />
      </a>
    );
  }
  if (a.mimeType.startsWith("video/")) {
    return <video src={a.url} controls className="mt-1 max-h-80 max-w-md rounded-lg" />;
  }
  if (a.mimeType.startsWith("audio/")) {
    return <audio src={a.url} controls className="mt-1" />;
  }
  return (
    <a
      href={a.url}
      target="_blank"
      rel="noreferrer"
      className="mt-1 flex w-fit items-center gap-2 rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-comet-400 hover:border-comet-400"
    >
      📎 {a.filename} <span className="text-xs text-gray-500">({formatBytes(Number(a.size))})</span>
    </a>
  );
}

function Composer({ channelId, placeholder }: { channelId: string; placeholder: string }) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);

  async function uploadFiles(files: FileList | File[]) {
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append("file", file);
        const { data } = await api.post("/uploads", form);
        setPending((p) => [...p, data.attachment]);
      }
    } catch (e: any) {
      setError(e.response?.data?.error ?? "Upload fallito");
    } finally {
      setUploading(false);
    }
  }

  async function send() {
    const content = text.trim();
    if (!content && pending.length === 0) return;
    setText("");
    const attachmentIds = pending.map((a) => a.id);
    setPending([]);
    try {
      await api.post(`/channels/${channelId}/messages`, { content, attachmentIds });
    } catch (e: any) {
      setError(e.response?.data?.error ?? "Invio fallito");
    }
  }

  function onType(v: string) {
    setText(v);
    const now = Date.now();
    if (now - lastTyping.current > 2000) {
      lastTyping.current = now;
      getSocket()?.emit("typing", channelId);
    }
  }

  return (
    <div
      className="px-4 pb-4"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files);
      }}
    >
      {pending.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {pending.map((a) => (
            <span
              key={a.id}
              className="flex items-center gap-1 rounded-md border border-space-600 bg-space-800 px-2 py-1 text-xs text-gray-300"
            >
              📎 {a.filename}
              <button
                onClick={() => setPending((p) => p.filter((x) => x.id !== a.id))}
                className="ml-1 text-gray-500 hover:text-red-400"
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {error && <p className="mb-1 text-xs text-red-400">{error}</p>}
      <div className="flex items-center gap-2 rounded-xl border border-space-600 bg-space-800 px-3 py-2 focus-within:border-nebula-400">
        <button
          title="Allega contenuti multimediali"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="text-xl text-gray-400 transition hover:text-comet-400 disabled:animate-pulse"
        >
          {uploading ? "⏳" : "＋"}
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => e.target.files && void uploadFiles(e.target.files)}
        />
        <input
          value={text}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={placeholder + " — trascina file per condividerli"}
          className="flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-gray-600"
        />
        <button onClick={() => void send()} title="Invia" className="text-xl text-nebula-400 hover:text-nebula-500">
          🚀
        </button>
      </div>
    </div>
  );
}
