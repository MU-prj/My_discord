import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { getSocket } from "../socket";
import {
  canEncryptWith,
  dmCipher,
  groupCipherFor,
  safetyNumberWith,
  rewrapGroupKeyFor,
  encryptFileWithRandomKey,
  decryptWithRawKey,
  type ChatCipher,
} from "../e2ee";
import {
  signalChannelFor,
  signalFingerprintWith,
  parseEnvelope,
  SIG_PREFIX,
  type SignalChannel,
  type SignalEnvelope,
} from "../e2ee/signal";
import { senderKeyChannelFor, GSK_PREFIX } from "../e2ee/senderkeys";
import { t, useLang } from "../i18n";
import type { Attachment, Message, User } from "../types";
import { Avatar, formatBytes } from "./Sidebar";

/** Vista chat: cronologia, allegati multimediali, typing, invio con upload. */
export function Chat() {
  const store = useStore();
  const channel = store.activeChannel;
  const messages = channel ? (store.messages[channel.id] ?? []) : [];
  const bottomRef = useRef<HTMLDivElement>(null);
  const [showSafety, setShowSafety] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [crypto, setCrypto] = useState<ChannelCrypto | null>(null);
  useLang((s) => s.lang);

  // Crittografia del canale: Signal (forward secrecy) o pairwise statico per
  // le DM, chiave di gruppo per i GROUP_DM.
  useEffect(() => {
    setCrypto(null);
    if (!channel) return;
    let cancelled = false;
    if (channel.type === "DM") {
      const partner = (channel.members ?? []).find(
        (m) => m.id !== useStore.getState().me?.id
      );
      const staticCipher = canEncryptWith(partner) ? dmCipher(partner!) : undefined;
      if (!partner) return;
      void signalChannelFor(partner).then((signal) => {
        if (cancelled) return;
        if (signal) setCrypto({ kind: "signal", signal, cipher: staticCipher });
        else if (staticCipher) setCrypto({ kind: "static", cipher: staticCipher });
      });
      // Nel frattempo abilita subito il fallback statico, se disponibile
      if (staticCipher) setCrypto({ kind: "static", cipher: staticCipher });
    } else if (channel.type === "GROUP_DM") {
      void (async () => {
        const staticCipher = await groupCipherFor(channel.id);
        if (!cancelled && staticCipher) setCrypto({ kind: "static", cipher: staticCipher });
        // Sender keys (FS) se tutti i membri hanno Signal; il cifrario statico
        // resta come fallback per i messaggi v3 preesistenti.
        const senderKeys = await senderKeyChannelFor(channel).catch(() => null);
        if (!cancelled && senderKeys) {
          setCrypto({ kind: "signal", signal: senderKeys, cipher: staticCipher ?? undefined });
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [channel?.id, channel?.members?.length]);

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

  // Segna come letto: all'apertura del canale e a ogni nuovo messaggio mentre è attivo
  useEffect(() => {
    if (!channel) return;
    useStore.getState().clearUnread(channel.id);
    void api.post(`/channels/${channel.id}/read`).catch(() => {});
  }, [channel?.id, messages.length]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, channel?.id]);

  if (!channel) {
    return (
      <div className="starfield relative flex flex-1 flex-col items-center justify-center text-gray-500">
        <span className="mb-3 text-5xl">🌌</span>
        <p className="text-lg">{t("chooseChannel")}</p>
        <p className="text-sm">{t("galaxyYours")}</p>
      </div>
    );
  }

  const typing = (store.typing[channel.id] ?? []).filter(
    (t) => Date.now() - t.at < 4000 && t.userId !== store.me?.id
  );

  const dmPartner: User | undefined =
    channel.type === "DM"
      ? (channel.members ?? []).find((m) => m.id !== store.me?.id)
      : undefined;
  const e2ee = crypto !== null;
  const fs = crypto?.kind === "signal";
  const title = dmPartner?.username ?? channel.name ?? "canale";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-space-700/50 px-4">
        <span className="text-gray-500">{channel.type === "TEXT" ? "#" : "@"}</span>
        <h3 className="font-bold text-white">{title}</h3>
        {e2ee && (
          <button
            onClick={() => dmPartner && setShowSafety(true)}
            title={fs ? t("e2eeBadgeSignal") : dmPartner ? t("e2eeBadgeDm") : t("e2eeBadgeGroup")}
            className="rounded bg-green-500/15 px-1.5 py-0.5 text-xs text-green-400 transition hover:bg-green-500/30"
          >
            {fs ? "🔒 E2EE·FS" : "🔒 E2EE"}
          </button>
        )}
        {channel.topic && <span className="truncate text-sm text-gray-500">— {channel.topic}</span>}
        <span className="ml-auto flex gap-3">
          {channel.type === "GROUP_DM" && (
            <button
              onClick={() => setAddOpen((v) => !v)}
              title={t("addMember")}
              className="text-gray-400 transition hover:text-white"
            >
              👥+
            </button>
          )}
          <button
            onClick={() => setSearchOpen((v) => !v)}
            title={t("searchChannel")}
            className="text-gray-400 transition hover:text-white"
          >
            🔍
          </button>
        </span>
      </header>

      {addOpen && channel.type === "GROUP_DM" && (
        <AddMemberPanel channel={channel} e2ee={e2ee} close={() => setAddOpen(false)} />
      )}
      {searchOpen && <SearchPanel channelId={channel.id} e2ee={e2ee} />}
      {showSafety && dmPartner && (
        <SafetyModal partner={dmPartner} fs={fs} close={() => setShowSafety(false)} />
      )}

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {messages.map((m, i) => (
          <MessageRow
            key={m.id}
            msg={m}
            compact={messages[i - 1]?.author.id === m.author.id}
            crypto={crypto ?? undefined}
          />
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="h-5 px-4 text-xs text-gray-400">
        {typing.length > 0 && (
          <span className="animate-pulse">
            ✍️ {t("typing", { names: typing.map((x) => x.username).join(", ") })}
          </span>
        )}
      </div>

      <Composer
        channelId={channel.id}
        placeholder={t(e2ee ? "messageEncIn" : "messageIn", { name: title })}
        crypto={crypto ?? undefined}
      />
    </div>
  );
}

/** Crittografia attiva sul canale: statica (v1/gruppi) o Signal con fallback statico. */
export interface ChannelCrypto {
  kind: "static" | "signal";
  cipher?: ChatCipher; // fallback per messaggi v1 e allegati senza chiave nell'envelope
  signal?: SignalChannel;
}

interface DecryptedView {
  text: string;
  fileKeys?: Record<string, string>; // attachmentId → chiave AES base64 (solo Signal)
}

/**
 * Contenuto del messaggio pronto per la visualizzazione: decifra i messaggi
 * E2EE con il meccanismo giusto (ratchet Signal con cache locale, oppure
 * cifrario statico) e restituisce anche le chiavi degli allegati Signal.
 */
function useDecrypted(msg: Message, crypto?: ChannelCrypto): DecryptedView {
  const [view, setView] = useState<DecryptedView>(
    msg.encrypted ? { text: "🔒 …" } : { text: msg.content }
  );
  useEffect(() => {
    let cancelled = false;
    if (!msg.encrypted) {
      setView({ text: msg.content });
      return;
    }
    async function decode(): Promise<DecryptedView> {
      if (msg.content.startsWith(SIG_PREFIX) || msg.content.startsWith(GSK_PREFIX)) {
        if (!crypto?.signal) return { text: t("encMessage") };
        const plaintext = await crypto.signal.decrypt(msg.id, msg.author.id, msg.content);
        const env: SignalEnvelope = parseEnvelope(plaintext);
        return {
          text: env.t,
          fileKeys: Object.fromEntries((env.a ?? []).map((x) => [x.id, x.k])),
        };
      }
      if (!crypto?.cipher) return { text: t("encMessage") };
      return { text: await crypto.cipher.decryptText(msg.content) };
    }
    decode()
      .then((v) => !cancelled && setView(v))
      .catch(() => !cancelled && setView({ text: t("encNotDecryptable") }));
    return () => {
      cancelled = true;
    };
  }, [msg.id, msg.content, msg.encrypted, crypto]);
  return view;
}

function MessageRow({
  msg,
  compact,
  crypto,
}: {
  msg: Message;
  compact: boolean;
  crypto?: ChannelCrypto;
}) {
  const me = useStore((s) => s.me);
  const mine = msg.author.id === me?.id;
  const { text: displayText, fileKeys } = useDecrypted(msg, crypto);

  async function remove() {
    if (!confirm(t("deleteMsgConfirm"))) return;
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
            {displayText}
            {msg.editedAt && <span className="ml-1 text-[10px] text-gray-500">{t("edited")}</span>}
          </p>
        )}
        {msg.attachments.map((a) =>
          a.encrypted ? (
            <EncryptedAttachment key={a.id} a={a} cipher={crypto?.cipher} fileKey={fileKeys?.[a.id]} />
          ) : (
            <MediaView key={a.id} url={a.url} filename={a.filename} mimeType={a.mimeType} size={a.size} />
          )
        )}
      </div>
      {mine && (
        <button
          onClick={() => void remove()}
          title={t("deleteTooltip")}
          className="hidden self-start text-xs text-gray-500 hover:text-red-400 group-hover:block"
        >
          🗑
        </button>
      )}
    </div>
  );
}

function MediaView(props: { url: string; filename: string; mimeType: string; size: string }) {
  const { url, filename, mimeType, size } = props;
  if (mimeType.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img src={url} alt={filename} className="mt-1 max-h-80 max-w-md rounded-lg" />
      </a>
    );
  }
  if (mimeType.startsWith("video/")) {
    return <video src={url} controls className="mt-1 max-h-80 max-w-md rounded-lg" />;
  }
  if (mimeType.startsWith("audio/")) {
    return <audio src={url} controls className="mt-1" />;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      download={filename}
      className="mt-1 flex w-fit items-center gap-2 rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-comet-400 hover:border-comet-400"
    >
      📎 {filename} <span className="text-xs text-gray-500">({formatBytes(Number(size))})</span>
    </a>
  );
}

/**
 * Allegato E2EE: scarica il blob cifrato, lo decifra in locale e lo mostra.
 * Con `fileKey` (Signal) usa la chiave monouso dell'envelope; altrimenti
 * il cifrario statico del canale.
 */
function EncryptedAttachment({
  a,
  cipher,
  fileKey,
}: {
  a: Attachment;
  cipher?: ChatCipher;
  fileKey?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    async function load() {
      if (!cipher && !fileKey) {
        setFailed(true);
        return;
      }
      try {
        const res = await fetch(a.url);
        if (!res.ok) throw new Error(String(res.status));
        const encryptedBuf = await res.arrayBuffer();
        const plain = fileKey
          ? await decryptWithRawKey(fileKey, encryptedBuf)
          : await cipher!.decryptFile(encryptedBuf);
        objectUrl = URL.createObjectURL(new Blob([plain], { type: a.mimeType }));
        if (!cancelled) setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id, cipher, fileKey]);

  if (failed) {
    return (
      <p className="mt-1 w-fit rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-gray-500">
        {t("encAttachment")}
      </p>
    );
  }
  if (!url) {
    return (
      <p className="mt-1 w-fit animate-pulse rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-gray-400">
        {t("encDecrypting", { name: a.filename })}
      </p>
    );
  }
  return <MediaView url={url} filename={a.filename} mimeType={a.mimeType} size={a.size} />;
}

/**
 * Verifica delle chiavi: con Signal attivo usa il fingerprint ufficiale del
 * protocollo (identità a ratchet), altrimenti il safety number v1.
 */
function SafetyModal({
  partner,
  fs,
  close,
}: {
  partner: User;
  fs?: boolean;
  close: () => void;
}) {
  const [number, setNumber] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        if (fs) {
          const fp = await signalFingerprintWith(partner);
          if (fp) {
            setNumber(fp);
            return;
          }
        }
        setNumber(await safetyNumberWith(partner));
      } catch {
        setNumber(null);
      }
    })();
  }, [partner.id, partner.publicKey, fs]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={close}>
      <div
        className="w-full max-w-md rounded-2xl border border-space-600 bg-space-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-2 text-xl font-bold text-white">{t("verifyKeysTitle")}</h3>
        <p className="mb-4 text-sm text-gray-400">
          {t("verifyKeysDesc", { name: partner.username })}
        </p>
        <div className="grid grid-cols-4 gap-2 rounded-lg border border-space-600 bg-space-800 p-4 text-center font-mono text-sm text-comet-400">
          {number ? (
            number.split(" ").map((g, i) => <span key={i}>{g}</span>)
          ) : (
            <span className="col-span-4 text-gray-500">{t("keysUnavailable")}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Ricerca full-text nel canale corrente (i messaggi E2EE non sono indicizzati). */
function SearchPanel({ channelId, e2ee }: { channelId: string; e2ee: boolean }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Message[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(async () => {
      if (query.trim().length < 2) {
        setResults(null);
        return;
      }
      setBusy(true);
      try {
        const { data } = await api.get(`/channels/${channelId}/messages/search`, {
          params: { q: query },
        });
        setResults(data.messages);
      } finally {
        setBusy(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query, channelId]);

  return (
    <div className="border-b border-space-700/50 bg-space-900/80 p-3">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("searchPlaceholder")}
        className="w-full rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-white outline-none focus:border-nebula-400"
      />
      {e2ee && <p className="mt-1 text-[11px] text-gray-500">{t("e2eeSearchNote")}</p>}
      {busy && <p className="mt-2 text-xs text-gray-400">{t("scanning")}</p>}
      {results && (
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {results.length === 0 && <p className="text-sm text-gray-500">{t("noResults")}</p>}
          {results.map((m) => (
            <div key={m.id} className="rounded-md bg-space-800/70 px-3 py-2">
              <p className="text-xs text-nebula-400">
                {m.author.username} · {new Date(m.createdAt).toLocaleString("it-IT")}
              </p>
              <p className="truncate text-sm text-gray-200">{m.content}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Aggiunta di un membro a un gruppo; se il gruppo è E2EE, fa anche il re-wrap. */
function AddMemberPanel({
  channel,
  e2ee,
  close,
}: {
  channel: { id: string; members?: User[] };
  e2ee: boolean;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<User[]>([]);
  const store = useStore();

  useEffect(() => {
    const timer = setTimeout(async () => {
      if (query.trim().length < 2) return setResults([]);
      const { data } = await api.get("/users/search", { params: { q: query } });
      const memberIds = new Set((channel.members ?? []).map((m) => m.id));
      setResults(data.users.filter((u: User) => !memberIds.has(u.id)));
    }, 250);
    return () => clearTimeout(timer);
  }, [query, channel.id]);

  async function add(user: User) {
    const { data } = await api.post(`/channels/${channel.id}/members`, { userId: user.id });
    if (e2ee) await rewrapGroupKeyFor(channel.id, user);
    const { data: dms } = await api.get("/channels/dms");
    store.setDms(dms.channels);
    if (data.channel) store.setActiveChannel(data.channel);
    close();
  }

  return (
    <div className="border-b border-space-700/50 bg-space-900/80 p-3">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("addPeople")}
        className="w-full rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-white outline-none focus:border-nebula-400"
      />
      {results.map((u) => (
        <button
          key={u.id}
          onClick={() => void add(u)}
          className="mt-1 flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-gray-300 hover:bg-space-700"
        >
          <Avatar user={u} size={7} /> {u.username}
          {e2ee && !u.publicKey && <span className="ml-auto text-xs text-yellow-500">⚠️ no E2EE</span>}
        </button>
      ))}
    </div>
  );
}

interface PendingFile {
  attachment: Attachment;
  fileKey?: string; // chiave AES monouso (solo modalità Signal)
}

function Composer({
  channelId,
  placeholder,
  crypto,
}: {
  channelId: string;
  placeholder: string;
  crypto?: ChannelCrypto;
}) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);

  async function uploadFiles(files: FileList | File[]) {
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        let toSend: File = file;
        let fileKey: string | undefined;
        const form = new FormData();
        if (crypto?.kind === "signal") {
          // Signal: chiave casuale per file, trasportata nell'envelope a ratchet.
          const { cipherBytes, keyB64 } = await encryptFileWithRandomKey(await file.arrayBuffer());
          toSend = new File([cipherBytes], file.name, { type: file.type || "application/octet-stream" });
          fileKey = keyB64;
          form.append("encrypted", "true"); // prima del file: multer legge i campi in ordine
        } else if (crypto?.cipher) {
          // E2EE statico: il file viene cifrato nel browser con la chiave del canale.
          const sealed = await crypto.cipher.encryptFile(await file.arrayBuffer());
          toSend = new File([sealed], file.name, { type: file.type || "application/octet-stream" });
          form.append("encrypted", "true");
        }
        form.append("file", toSend);
        const { data } = await api.post("/uploads", form);
        setPending((p) => [...p, { attachment: data.attachment, fileKey }]);
      }
    } catch (e: any) {
      setError(e.response?.data?.error ?? t("uploadFailed"));
    } finally {
      setUploading(false);
    }
  }

  async function send() {
    let content = text.trim();
    if (!content && pending.length === 0) return;
    setText("");
    const files = pending;
    const attachmentIds = files.map((f) => f.attachment.id);
    setPending([]);
    try {
      let encrypted = false;
      let sentEnvelope: string | null = null;
      if (crypto?.kind === "signal" && crypto.signal) {
        const envelope = JSON.stringify({
          t: content,
          ...(files.length > 0
            ? { a: files.map((f) => ({ id: f.attachment.id, k: f.fileKey ?? "" })) }
            : {}),
        });
        content = await crypto.signal.encrypt(envelope);
        sentEnvelope = envelope;
        encrypted = true;
      } else if (crypto?.cipher && content) {
        content = await crypto.cipher.encryptText(content);
        encrypted = true;
      }
      const { data } = await api.post(`/channels/${channelId}/messages`, {
        content,
        encrypted,
        attachmentIds,
      });
      // Il ratchet è indirizzato al partner: il mittente conserva il testo in cache locale.
      if (sentEnvelope && crypto?.signal) crypto.signal.cacheSent(data.message.id, sentEnvelope);
    } catch (e: any) {
      setError(e.response?.data?.error ?? t("sendFailed"));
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
          {pending.map((f) => (
            <span
              key={f.attachment.id}
              className="flex items-center gap-1 rounded-md border border-space-600 bg-space-800 px-2 py-1 text-xs text-gray-300"
            >
              📎 {f.attachment.filename}
              <button
                onClick={() =>
                  setPending((p) => p.filter((x) => x.attachment.id !== f.attachment.id))
                }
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
          title={t("attach")}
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
          placeholder={`${placeholder} — ${t("dragFiles")}`}
          className="flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-gray-600"
        />
        <button onClick={() => void send()} title={t("send")} className="text-xl text-nebula-400 hover:text-nebula-500">
          🚀
        </button>
      </div>
    </div>
  );
}
