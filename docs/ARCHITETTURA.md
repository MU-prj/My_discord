# 🧱 Architettura di Nebula

## Componenti

| Componente | Tecnologia | Ruolo |
|---|---|---|
| `server/` | Node 20+, TypeScript, Express | API REST (auth, guild, canali, messaggi, upload, billing) |
| Gateway realtime | Socket.IO | Messaggi live, typing, presenza, segnalazione WebRTC |
| Database | PostgreSQL 16 + Prisma | Utenti, server, canali, messaggi, allegati, abbonamenti |
| Storage media | MinIO (S3-compatible) | Immagini, video, audio, file — con quota per utente |
| `web/` | React 18, Vite, Tailwind 4, Zustand | Client SPA |
| Voce/schermo | WebRTC (mesh P2P) + coturn | Audio e screen sharing senza passare dal server |
| Reverse proxy | Caddy 2 | TLS automatico, routing `/api`, `/socket.io`, statici |
| Billing | Stripe Checkout + webhook | Piani cloud in abbonamento |

## Flussi principali

### Autenticazione
Access token JWT (15 min) + refresh token opaco (30 giorni, hashato in DB,
**a rotazione**: ogni refresh invalida il precedente). Il client (`web/src/api.ts`)
rinnova in automatico su 401.

### Messaggi
1. Il client invia `POST /api/channels/:id/messages` (con eventuali `attachmentIds`).
2. Il server valida l'accesso al canale (membro del server o della DM).
3. Salva su Postgres e fa broadcast `message:new` alla stanza `channel:<id>`.
4. I client iscritti (evento `channel:subscribe`, verificato lato server)
   aggiornano lo store.

### Upload multimediali
1. `POST /api/uploads` (multipart) → verifica **quota del piano** (`lib/quota.ts`).
2. L'oggetto va su MinIO con chiave `userId/uuid/nomefile`; `storageUsed`
   viene incrementato in transazione.
3. L'allegato "orfano" viene collegato al messaggio al momento dell'invio.

### Voce e condivisione schermo
Topologia **mesh**: ogni partecipante ha una `RTCPeerConnection` verso ciascun
altro. Il server fa solo da rendezvous (`voice:join`, `voice:signal`,
`voice:leave`) — l'audio/video **non transita mai** dal backend.

- Chi entra riceve la lista dei peer presenti e invia le offerte SDP.
- La condivisione schermo (`getDisplayMedia`) aggiunge una traccia video alle
  connessioni esistenti e rinegozia; il flag `screen` è propagato a tutti.
- Dietro NAT simmetrici serve il relay **TURN** (coturn), le cui credenziali
  arrivano al client nell'evento `ready`.

Limite pratico della mesh: ~6–8 partecipanti per stanza vocale. Oltre,
il passo successivo è un **SFU** (LiveKit o mediasoup): il gateway di
segnalazione è già isolato in `server/src/sockets/index.ts` e il client in
`web/src/webrtc.ts`, quindi la sostituzione è localizzata.

### Cifratura end-to-end delle DM (v1)

Nelle conversazioni 1:1 il testo è cifrato **nel browser**, il server archivia
solo ciphertext (`Message.encrypted = true`).

- **Identità**: coppia ECDH P-256 generata alla prima sessione
  (`web/src/e2ee/`); la privata resta in localStorage del dispositivo, la
  pubblica (JWK) è pubblicata via `PUT /api/users/me/keys`.
- **Chiave di conversazione**: ECDH(mia privata, sua pubblica) → HKDF-SHA256 →
  AES-256-GCM. Simmetrica: entrambi i lati derivano la stessa chiave.
- **Formato**: `base64(IV(12B) ‖ ciphertext)`; IV casuale per messaggio, GCM
  garantisce integrità (i payload manomessi vengono rifiutati).
- **UI**: badge "🔒 E2EE" nell'header della DM quando entrambi hanno una
  chiave; i messaggi non decifrabili (es. nuovo dispositivo) mostrano un
  segnaposto, mai un errore.

Limiti dichiarati della v1 — punti della roadmap successiva:
niente forward secrecy (chiavi statiche, non è il protocollo Signal completo),
gli **allegati** e i **gruppi** non sono ancora E2EE, la cronologia è leggibile
solo dai dispositivi che possiedono la chiave privata (niente sync multi-device),
e non c'è ancora verifica out-of-band delle chiavi (safety numbers): un server
malevolo potrebbe in teoria sostituire le chiavi pubblicate (MITM).

### Piani e quota
`config.ts → PLANS` definisce quota e prezzo. Il webhook Stripe aggiorna
`User.plan`; la quota è applicata a ogni upload. I prezzi reali vivono su
Stripe (Price ID in `.env`), quindi si cambiano senza toccare il codice.

## Sicurezza

- Password con bcrypt (cost 12); refresh token salvati solo come SHA-256.
- Tutte le rotte (tranne register/login/refresh/plans/webhook) richiedono JWT;
  l'handshake Socket.IO è autenticato con lo stesso token.
- Controllo accessi centralizzato per canale (`assertChannelAccess`).
- Upload: nome file sanificato, limite dimensione, quota per piano.
- Webhook Stripe verificato con firma. CORS ristretto a `WEB_ORIGIN`.
- In produzione tutto è dietro TLS; MinIO espone i media in sola lettura su
  dominio separato con chiavi non indovinabili.

## Evoluzioni suggerite

1. ~~E2EE sulle DM~~ ✅ fatto (v1) — prossimi passi: forward secrecy (double
   ratchet/MLS), allegati e gruppi cifrati, verifica delle chiavi (safety
   numbers), sync multi-device.
2. **SFU** per stanze vocali grandi + registrazione.
3. Ricerca full-text dei messaggi (Postgres `tsvector` o Meilisearch).
4. App mobile (React Native riusando store e API client).
5. Federazione tra istanze Nebula (in stile Matrix).
