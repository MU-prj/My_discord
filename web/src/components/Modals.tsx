import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { setupGroupEncryption, exportIdentity, importIdentity } from "../e2ee";
import type { PlanInfo, User } from "../types";
import { formatBytes } from "./Sidebar";

export type ModalKind =
  | "createGuild"
  | "joinInvite"
  | "createChannel"
  | "invite"
  | "plans"
  | "createGroup"
  | "identity"
  | null;

export interface ModalController {
  kind: ModalKind;
  open(kind: ModalKind): void;
  close(): void;
}

export function useModals(): ModalController {
  const [kind, setKind] = useState<ModalKind>(null);
  return { kind, open: setKind, close: () => setKind(null) };
}

export function Modals({ controller }: { controller: ModalController }) {
  if (!controller.kind) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={controller.close}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-space-600 bg-space-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {controller.kind === "createGuild" && <CreateGuild close={controller.close} />}
        {controller.kind === "joinInvite" && <JoinInvite close={controller.close} />}
        {controller.kind === "createChannel" && <CreateChannel close={controller.close} />}
        {controller.kind === "invite" && <InviteCode />}
        {controller.kind === "plans" && <Plans />}
        {controller.kind === "createGroup" && <CreateGroup close={controller.close} />}
        {controller.kind === "identity" && <IdentityBackup />}
      </div>
    </div>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-4 text-xl font-bold text-white">{children}</h3>;
}

const inputCls =
  "w-full rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-white outline-none focus:border-nebula-400";
const primaryBtn =
  "w-full rounded-lg bg-gradient-to-r from-nebula-500 to-comet-400 py-2 font-semibold text-white hover:opacity-90 disabled:opacity-50";

function CreateGuild({ close }: { close: () => void }) {
  const [name, setName] = useState("");
  const store = useStore();

  async function create() {
    if (name.trim().length < 2) return;
    await api.post("/guilds", { name: name.trim() });
    const { data } = await api.get("/guilds");
    store.setGuilds(data.guilds);
    close();
  }

  return (
    <>
      <Title>🌟 Crea la tua stazione spaziale</Title>
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void create()}
        placeholder="Nome del server"
        className={inputCls}
      />
      <button onClick={() => void create()} className={`mt-4 ${primaryBtn}`}>
        Crea server
      </button>
    </>
  );
}

function JoinInvite({ close }: { close: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const store = useStore();

  async function join() {
    try {
      await api.post(`/guilds/join/${code.trim().split("/").pop()}`);
      const { data } = await api.get("/guilds");
      store.setGuilds(data.guilds);
      close();
    } catch (e: any) {
      setError(e.response?.data?.error ?? "Invito non valido");
    }
  }

  return (
    <>
      <Title>🔗 Unisciti a un server</Title>
      <input
        autoFocus
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void join()}
        placeholder="Codice invito"
        className={inputCls}
      />
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <button onClick={() => void join()} className={`mt-4 ${primaryBtn}`}>
        Entra
      </button>
    </>
  );
}

function CreateChannel({ close }: { close: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<"TEXT" | "VOICE">("TEXT");
  const store = useStore();
  const g = store.activeGuild;

  async function create() {
    if (!g || !name.trim()) return;
    await api.post(`/guilds/${g.id}/channels`, { name: name.trim().toLowerCase(), type });
    const { data } = await api.get(`/guilds/${g.id}`);
    store.setActiveGuild(data.guild);
    close();
  }

  return (
    <>
      <Title>➕ Nuovo canale</Title>
      <div className="mb-3 flex gap-2">
        {(["TEXT", "VOICE"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setType(t)}
            className={`flex-1 rounded-lg border py-2 text-sm ${
              type === t ? "border-nebula-400 bg-nebula-500/20 text-white" : "border-space-600 text-gray-400"
            }`}
          >
            {t === "TEXT" ? "# Testuale" : "🔊 Vocale"}
          </button>
        ))}
      </div>
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void create()}
        placeholder="nome-canale"
        className={inputCls}
      />
      <button onClick={() => void create()} className={`mt-4 ${primaryBtn}`}>
        Crea canale
      </button>
    </>
  );
}

function InviteCode() {
  const [code, setCode] = useState<string | null>(null);
  const g = useStore((s) => s.activeGuild);

  useEffect(() => {
    if (!g) return;
    void api.post(`/guilds/${g.id}/invites`).then(({ data }) => setCode(data.invite.code));
  }, [g?.id]);

  return (
    <>
      <Title>🛸 Invita nella tua galassia</Title>
      <p className="mb-3 text-sm text-gray-400">
        Condividi questo codice: è valido per 7 giorni.
      </p>
      <div className="flex items-center gap-2 rounded-lg border border-space-600 bg-space-800 px-3 py-2 font-mono text-comet-400">
        <span className="flex-1 truncate">{code ?? "…"}</span>
        <button
          onClick={() => code && navigator.clipboard.writeText(code)}
          className="text-sm text-gray-400 hover:text-white"
        >
          Copia
        </button>
      </div>
    </>
  );
}

function Plans() {
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const me = useStore((s) => s.me);

  useEffect(() => {
    void api.get("/billing/plans").then(({ data }) => setPlans(data.plans));
  }, []);

  async function subscribe(plan: string) {
    try {
      const { data } = await api.post("/billing/checkout", { plan });
      window.location.href = data.url;
    } catch (e: any) {
      setError(e.response?.data?.error ?? "Checkout non disponibile");
    }
  }

  return (
    <>
      <Title>✨ Piani cloud Nebula</Title>
      <div className="space-y-3">
        {plans.map((p) => {
          const current = me?.plan === p.key;
          return (
            <div
              key={p.key}
              className={`rounded-xl border p-4 ${
                current ? "border-nebula-400 bg-nebula-500/10" : "border-space-600 bg-space-800"
              }`}
            >
              <div className="flex items-baseline justify-between">
                <h4 className="font-bold text-white">
                  {p.key === "FREE" ? "🌑" : p.key === "PLUS" ? "🌕" : "☀️"} {p.name}
                </h4>
                <span className="text-lg font-bold text-comet-400">
                  {p.priceEur === 0 ? "Gratis" : `€${p.priceEur}/mese`}
                </span>
              </div>
              <p className="mt-1 text-sm text-gray-400">
                {formatBytes(Number(p.quotaBytes))} di spazio cloud per i tuoi contenuti
              </p>
              {!current && p.key !== "FREE" && (
                <button onClick={() => void subscribe(p.key)} className={`mt-3 ${primaryBtn}`}>
                  Passa a {p.name}
                </button>
              )}
              {current && <p className="mt-2 text-xs font-semibold text-nebula-400">Piano attuale</p>}
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
    </>
  );
}

/** Sync multi-device: esporta/importa l'identità E2EE protetta da passphrase. */
function IdentityBackup() {
  const [tab, setTab] = useState<"export" | "import">("export");
  const [passphrase, setPassphrase] = useState("");
  const [payload, setPayload] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function doExport() {
    setError(null);
    try {
      const backup = await exportIdentity(passphrase);
      setPayload(backup);
      await navigator.clipboard.writeText(backup).catch(() => {});
      setMessage("Backup generato (e copiato negli appunti). Conservalo in un posto sicuro.");
    } catch (e: any) {
      setError(e.message ?? "Esportazione fallita");
    }
  }

  async function doImport() {
    setError(null);
    try {
      await importIdentity(payload, passphrase);
      setMessage("Identità importata! Ricarico l'app…");
      setTimeout(() => window.location.reload(), 800);
    } catch {
      setError("Backup o passphrase non validi");
    }
  }

  return (
    <>
      <Title>🔑 Chiavi del dispositivo (E2EE)</Title>
      <p className="mb-3 text-sm text-gray-400">
        I messaggi cifrati si aprono solo con la tua chiave privata. Esportala (protetta da
        passphrase) e importala su un altro dispositivo per leggere ovunque le tue conversazioni.
      </p>
      <div className="mb-4 flex rounded-lg bg-space-800 p-1 text-sm">
        {(["export", "import"] as const).map((t) => (
          <button
            key={t}
            onClick={() => {
              setTab(t);
              setMessage(null);
              setError(null);
              setPayload("");
            }}
            className={`flex-1 rounded-md py-2 transition ${
              tab === t ? "bg-nebula-500 font-semibold text-white" : "text-gray-400 hover:text-white"
            }`}
          >
            {t === "export" ? "Esporta" : "Importa"}
          </button>
        ))}
      </div>
      <input
        type="password"
        value={passphrase}
        onChange={(e) => setPassphrase(e.target.value)}
        placeholder="Passphrase (minimo 8 caratteri)"
        className={inputCls}
      />
      {tab === "import" && (
        <textarea
          value={payload}
          onChange={(e) => setPayload(e.target.value)}
          placeholder="Incolla qui il backup (nebula-id-v1:…)"
          rows={4}
          className={`mt-2 ${inputCls} resize-none font-mono text-xs`}
        />
      )}
      {tab === "export" && payload && (
        <textarea
          readOnly
          value={payload}
          rows={4}
          className={`mt-2 ${inputCls} resize-none font-mono text-xs`}
        />
      )}
      {message && <p className="mt-2 text-sm text-green-400">{message}</p>}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <button
        onClick={() => void (tab === "export" ? doExport() : doImport())}
        disabled={passphrase.length < 8 || (tab === "import" && !payload.trim())}
        className={`mt-4 ${primaryBtn}`}
      >
        {tab === "export" ? "Genera backup cifrato" : "Importa identità"}
      </button>
    </>
  );
}

function CreateGroup({ close }: { close: () => void }) {
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<User[]>([]);
  const [selected, setSelected] = useState<User[]>([]);
  const store = useStore();

  useEffect(() => {
    const t = setTimeout(async () => {
      if (query.trim().length < 2) return setResults([]);
      const { data } = await api.get("/users/search", { params: { q: query } });
      setResults(data.users);
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  async function create() {
    if (!name.trim() || selected.length === 0) return;
    const { data } = await api.post("/channels/groups", {
      name: name.trim(),
      memberIds: selected.map((u) => u.id),
    });
    // Se tutti i membri hanno una chiave pubblica il gruppo nasce cifrato E2EE;
    // altrimenti resta in chiaro (nessun errore, solo assenza del badge 🔒).
    await setupGroupEncryption(data.channel.id, data.channel.members ?? []);
    const { data: dms } = await api.get("/channels/dms");
    store.setDms(dms.channels);
    store.setActiveChannel(data.channel);
    close();
  }

  return (
    <>
      <Title>👥 Nuovo gruppo</Title>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nome del gruppo"
        className={inputCls}
      />
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Aggiungi persone…"
        className={`mt-2 ${inputCls}`}
      />
      <div className="mt-2 flex flex-wrap gap-1">
        {selected.map((u) => (
          <span key={u.id} className="rounded bg-nebula-500/30 px-2 py-0.5 text-xs text-white">
            {u.username}{" "}
            <button onClick={() => setSelected((s) => s.filter((x) => x.id !== u.id))}>✕</button>
          </span>
        ))}
      </div>
      {results
        .filter((r) => !selected.some((s) => s.id === r.id))
        .map((u) => (
          <button
            key={u.id}
            onClick={() => setSelected((s) => [...s, u])}
            className="mt-1 block w-full rounded px-2 py-1 text-left text-sm text-gray-300 hover:bg-space-700"
          >
            + {u.username}
          </button>
        ))}
      <button onClick={() => void create()} className={`mt-4 ${primaryBtn}`}>
        Crea gruppo
      </button>
    </>
  );
}
