import { useEffect, useRef, useState } from "react";
import { t, useLang } from "../i18n";
import {
  federationInfo,
  myHandle,
  listFederatedFriends,
  requestFederatedFriend,
  acceptFederatedFriend,
  federatedMessages,
  sendFederatedMessage,
  remoteAsUser,
} from "../federation";
import { canEncryptWith, dmCipher } from "../e2ee";
import { getSocket } from "../socket";
import type { FederatedFriend, FederatedMessage } from "../types";
import { Avatar } from "./Sidebar";

/**
 * Pannello di federazione: mostra il tuo handle, permette di aggiungere amici
 * su altre istanze Nebula e di chattarci. Le DM federate sono cifrate E2EE
 * (ECDH sulla chiave pubblica federata del remoto) quando disponibile.
 */
export function FederationPanel({ close }: { close: () => void }) {
  useLang((s) => s.lang);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [handle, setHandle] = useState<string | null>(null);
  const [friends, setFriends] = useState<FederatedFriend[]>([]);
  const [target, setTarget] = useState<string>("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<FederatedFriend | null>(null);

  async function refresh() {
    setFriends(await listFederatedFriends().catch(() => []));
  }

  useEffect(() => {
    void (async () => {
      const info = await federationInfo();
      setEnabled(info.enabled);
      if (!info.enabled) return;
      setHandle(await myHandle());
      await refresh();
    })();
    const socket = getSocket();
    const onChange = () => void refresh();
    socket?.on("federation:friend-request", onChange);
    socket?.on("federation:friend-accept", onChange);
    return () => {
      socket?.off("federation:friend-request", onChange);
      socket?.off("federation:friend-accept", onChange);
    };
  }, []);

  async function addFriend() {
    setError(null);
    setNotice(null);
    try {
      const { delivered } = await requestFederatedFriend(target.trim());
      setNotice(delivered ? t("fedRequestSent", { handle: target.trim() }) : t("fedNotDelivered"));
      setTarget("");
      await refresh();
    } catch (e: any) {
      setError(e.response?.data?.error ?? t("fedInvalidHandle"));
    }
  }

  async function accept(f: FederatedFriend) {
    await acceptFederatedFriend(f.handle);
    await refresh();
  }

  if (enabled === false) {
    return (
      <>
        <h3 className="mb-3 text-xl font-bold text-white">{t("fedTitle")}</h3>
        <p className="text-sm text-gray-400">{t("fedNotEnabled")}</p>
      </>
    );
  }

  if (open) {
    return <FederatedChat friend={open} onBack={() => setOpen(null)} />;
  }

  return (
    <>
      <h3 className="mb-1 text-xl font-bold text-white">{t("fedTitle")}</h3>
      {handle && (
        <div className="mb-4">
          <p className="text-xs uppercase tracking-wide text-gray-500">{t("fedYourHandle")}</p>
          <p className="select-all font-mono text-comet-400">{handle}</p>
        </div>
      )}

      <p className="mb-1 text-sm font-semibold text-gray-300">{t("fedAddFriend")}</p>
      <div className="flex gap-2">
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void addFriend()}
          placeholder={t("fedHandlePlaceholder")}
          className="flex-1 rounded-lg border border-space-600 bg-space-800 px-3 py-2 font-mono text-sm text-white outline-none focus:border-nebula-400"
        />
        <button
          onClick={() => void addFriend()}
          className="rounded-lg bg-gradient-to-r from-nebula-500 to-comet-400 px-3 py-2 text-sm font-semibold text-white hover:opacity-90"
        >
          {t("fedRequestBtn")}
        </button>
      </div>
      {notice && <p className="mt-2 text-sm text-green-400">{notice}</p>}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}

      <p className="mb-1 mt-5 text-sm font-semibold text-gray-300">{t("fedFriends")}</p>
      {friends.length === 0 && <p className="text-sm text-gray-500">{t("fedNoFriends")}</p>}
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {friends.map((f) => (
          <div
            key={f.handle}
            className="flex items-center gap-2 rounded-md bg-space-800/70 px-2 py-1.5 text-sm"
          >
            <Avatar user={remoteAsUser(f) ?? { id: f.handle, username: f.remote?.username ?? f.handle, avatarUrl: null }} size={7} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-gray-200">{f.handle}</span>
              <span className="text-xs text-gray-500">
                {f.state === "ACCEPTED"
                  ? ""
                  : f.state === "DECLINED"
                    ? t("fedDeclined")
                    : f.direction === "incoming"
                      ? t("fedIncoming")
                      : t("fedPending")}
              </span>
            </span>
            {f.state === "PENDING" && f.direction === "incoming" && (
              <button
                onClick={() => void accept(f)}
                className="rounded bg-nebula-500 px-2 py-1 text-xs font-semibold text-white hover:bg-nebula-400"
              >
                {t("fedAccept")}
              </button>
            )}
            {f.state === "ACCEPTED" && (
              <button
                onClick={() => setOpen(f)}
                className="rounded bg-space-700 px-2 py-1 text-xs text-comet-400 hover:bg-space-600"
              >
                {t("fedOpenChat")}
              </button>
            )}
          </div>
        ))}
      </div>
      <button onClick={close} className="mt-4 w-full rounded-lg bg-space-700 py-2 text-sm text-gray-300 hover:bg-space-600">
        ✕
      </button>
    </>
  );
}

/** Mini-chat con un amico federato, cifrata E2EE quando la chiave è disponibile. */
function FederatedChat({ friend, onBack }: { friend: FederatedFriend; onBack: () => void }) {
  useLang((s) => s.lang);
  const [messages, setMessages] = useState<FederatedMessage[]>([]);
  const [text, setText] = useState("");
  const [plain, setPlain] = useState<Record<string, string>>({});
  const bottomRef = useRef<HTMLDivElement>(null);

  const remoteUser = remoteAsUser(friend);
  const e2ee = canEncryptWith(remoteUser ?? undefined);
  const cipher = e2ee && remoteUser ? dmCipher(remoteUser) : null;

  async function load() {
    const msgs = await federatedMessages(friend.handle);
    setMessages(msgs);
    // Decifra i messaggi cifrati per la visualizzazione
    const out: Record<string, string> = {};
    for (const m of msgs) {
      if (m.encrypted && cipher) {
        out[m.id] = await cipher.decryptText(m.content).catch(() => "🔒");
      }
    }
    setPlain(out);
  }

  useEffect(() => {
    void load();
    const socket = getSocket();
    const onMsg = () => void load();
    socket?.on("federation:message", onMsg);
    return () => {
      socket?.off("federation:message", onMsg);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friend.handle]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  async function send() {
    const content = text.trim();
    if (!content) return;
    setText("");
    let payload = content;
    let encrypted = false;
    if (cipher) {
      payload = await cipher.encryptText(content);
      encrypted = true;
    }
    const msg = await sendFederatedMessage(friend.handle, payload, encrypted);
    setMessages((m) => [...m, msg]);
    if (encrypted) setPlain((p) => ({ ...p, [msg.id]: content }));
  }

  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <button onClick={onBack} className="text-gray-400 hover:text-white">
          ←
        </button>
        <Avatar user={remoteUser ?? { id: friend.handle, username: friend.handle, avatarUrl: null }} size={8} />
        <div className="min-w-0">
          <p className="truncate font-bold text-white">{friend.remote?.username ?? friend.handle}</p>
          <p className="truncate text-xs text-gray-500">{friend.handle}</p>
        </div>
      </div>
      {e2ee && <p className="mb-2 text-xs text-green-400">{t("fedCrossE2ee")}</p>}
      <div className="mb-3 h-64 space-y-2 overflow-y-auto rounded-lg border border-space-700 bg-space-950/50 p-3">
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
            <span
              className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-sm ${
                m.direction === "out" ? "bg-nebula-500 text-white" : "bg-space-700 text-gray-200"
              }`}
            >
              {m.encrypted ? (plain[m.id] ?? "🔒 …") : m.content}
            </span>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void send()}
          placeholder={t("fedMessagePlaceholder")}
          className="flex-1 rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-sm text-white outline-none focus:border-nebula-400"
        />
        <button onClick={() => void send()} className="rounded-lg bg-nebula-500 px-3 text-lg text-white hover:bg-nebula-400">
          🚀
        </button>
      </div>
    </>
  );
}
