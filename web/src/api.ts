import axios from "axios";

/**
 * Client HTTP con gestione automatica del token:
 * - allega l'access token a ogni richiesta;
 * - su 401 tenta il refresh e ripete la richiesta una volta.
 */
export const api = axios.create({ baseURL: "/api" });

let accessToken: string | null =
  typeof localStorage !== "undefined" ? localStorage.getItem("nebula:access") : null;

export function setTokens(access: string | null, refresh: string | null): void {
  accessToken = access;
  if (access) localStorage.setItem("nebula:access", access);
  else localStorage.removeItem("nebula:access");
  if (refresh) localStorage.setItem("nebula:refresh", refresh);
  else localStorage.removeItem("nebula:refresh");
}

export function getAccessToken(): string | null {
  return accessToken;
}

api.interceptors.request.use((cfg) => {
  if (accessToken) cfg.headers.Authorization = `Bearer ${accessToken}`;
  return cfg;
});

let refreshing: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  const refresh = localStorage.getItem("nebula:refresh");
  if (!refresh) return false;
  try {
    const { data } = await axios.post("/api/auth/refresh", { refreshToken: refresh });
    setTokens(data.accessToken, data.refreshToken);
    return true;
  } catch {
    setTokens(null, null);
    return false;
  }
}

api.interceptors.response.use(
  (r) => r,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retried) {
      original._retried = true;
      refreshing ??= tryRefresh().finally(() => (refreshing = null));
      if (await refreshing) return api(original);
    }
    return Promise.reject(error);
  }
);
