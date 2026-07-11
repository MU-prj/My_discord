import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setTokens } from "../api";
import { t, useLang, LANGS, type Lang } from "../i18n";

/** Pagina di accesso/registrazione con estetica cosmica. */
export function AuthPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const { lang, setLang } = useLang();
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = mode === "login" ? { email, password } : { email, username, password };
      const { data } = await api.post(`/auth/${mode}`, body);
      setTokens(data.accessToken, data.refreshToken);
      navigate("/app");
    } catch (err: any) {
      setError(err.response?.data?.error ?? t("connError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="starfield relative flex h-full items-center justify-center p-4">
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        className="absolute right-4 top-4 rounded-md border border-space-600 bg-space-800 px-2 py-1 text-xs text-gray-300 outline-none"
      >
        {LANGS.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </select>
      <div className="w-full max-w-md rounded-2xl border border-space-600/60 bg-space-900/80 p-8 shadow-2xl shadow-nebula-500/10 backdrop-blur">
        <div className="mb-6 text-center">
          <div className="mb-2 text-4xl">🪐</div>
          <h1 className="bg-gradient-to-r from-nebula-400 to-comet-400 bg-clip-text text-3xl font-bold text-transparent">
            Nebula
          </h1>
          <p className="mt-1 text-sm text-gray-400">{t("tagline")}</p>
        </div>

        <div className="mb-6 flex rounded-lg bg-space-800 p-1 text-sm">
          {(["login", "register"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`flex-1 rounded-md py-2 transition ${
                mode === m ? "bg-nebula-500 font-semibold text-white" : "text-gray-400 hover:text-white"
              }`}
            >
              {m === "login" ? t("login") : t("register")}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-4">
          <Field label={t("email")} type="email" value={email} onChange={setEmail} required />
          {mode === "register" && (
            <Field label={t("username")} value={username} onChange={setUsername} required minLength={3} />
          )}
          <Field
            label={t("password")}
            type="password"
            value={password}
            onChange={setPassword}
            required
            minLength={mode === "register" ? 8 : 1}
          />
          {error && <p className="text-sm text-red-400">{error}</p>}
          <button
            disabled={busy}
            className="w-full rounded-lg bg-gradient-to-r from-nebula-500 to-comet-400 py-2.5 font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? t("wait") : mode === "login" ? t("submitLogin") : t("submitRegister")}
          </button>
        </form>
      </div>
    </div>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  minLength?: number;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">
        {props.label}
      </span>
      <input
        type={props.type ?? "text"}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        required={props.required}
        minLength={props.minLength}
        className="w-full rounded-lg border border-space-600 bg-space-800 px-3 py-2 text-white outline-none transition focus:border-nebula-400"
      />
    </label>
  );
}
