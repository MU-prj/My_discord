import { config } from "../config";

/**
 * Handle federati nel formato "username@domain" (come le email/Mastodon).
 * Un handle senza dominio, o con il nostro dominio, è locale.
 */

export interface FederatedAddress {
  username: string;
  domain: string;
  handle: string; // normalizzato username@domain
}

const HANDLE_RE = /^@?([a-zA-Z0-9_.]{2,32})@([a-z0-9.-]+\.[a-z]{2,})$/i;

export function parseFederatedAddress(input: string): FederatedAddress | null {
  const trimmed = input.trim();
  const m = HANDLE_RE.exec(trimmed);
  if (!m) return null;
  const username = m[1];
  const domain = m[2].toLowerCase();
  return { username, domain, handle: `${username}@${domain}` };
}

export function isLocalDomain(domain: string): boolean {
  return domain.toLowerCase() === config.federation.domain.toLowerCase();
}

export function localHandle(username: string): string {
  return `${username}@${config.federation.domain}`;
}
