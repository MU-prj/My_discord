# 📱 Handoff — App mobile Nebula (per la prossima sessione)

Questo documento è il **contesto di lavoro** per costruire l'app mobile di
Nebula in un repository separato, riusando questo repo come **implementazione
di riferimento** (backend + web client già completi e in CI verde).

---

## 1. Cos'è Nebula (in una riga)

Alternativa self-hosted a Discord, **privacy-first**: chat realtime, server/canali,
DM e gruppi, voce + condivisione schermo (WebRTC mesh o SFU LiveKit), media su
S3/MinIO, piani cloud in abbonamento, **E2EE con forward secrecy (protocollo
Signal)** e **federazione tra istanze**.

## 2. Stato attuale (questo repo)

- `server/` — API REST + gateway Socket.IO (Node, TypeScript, Express, Prisma,
  PostgreSQL). **È la fonte di verità: l'app mobile parla con questo backend
  invariato.**
- `web/` — client React (Vite, Tailwind, Zustand). **È il riferimento
  funzionale e crittografico da replicare su mobile.**
- Documenti chiave da leggere per primi:
  `docs/ARCHITETTURA.md`, `docs/FEDERAZIONE.md`, `docs/PIANI.md`, `docs/DEPLOY.md`.
- Roadmap completata: E2EE v1→v7 (DM/gruppi/allegati/safety number/multi-device/
  forward secrecy Signal + sender keys/cache cifrata), SFU, moderazione, non
  letti, i18n it/en/fr/es, federazione v8.

## 3. Obiettivo della prossima sessione

Creare un'app mobile **React Native (Expo)** nel repository dedicato, che si
connette a un'istanza Nebula e offre, in ordine di priorità:

1. **Fase 1 (MVP)**: login/registrazione, lista DM e server, chat testuale
   realtime (invio/ricezione/typing/presenza), invio immagini, non letti,
   selettore lingua (riusa gli stessi dizionari).
2. **Fase 2 (E2EE)**: cifratura end-to-end delle DM interoperabile col web
   (stesso formato on-the-wire — vedi §6). Almeno la E2EE v1 (ECDH+AES-GCM);
   poi, se fattibile su RN, il protocollo Signal.
3. **Fase 3 (voce/federazione)**: canali vocali (LiveKit ha un SDK React
   Native ufficiale, più semplice della mesh su mobile) e pannello federazione.

Ogni fase è un incremento committato e verde; non serve fare tutto in un colpo.

## 4. Stack consigliato per l'app

- **Expo** (managed) + **expo-router** o React Navigation.
- **Zustand** per lo stato (già usato nel web: la logica dello store è
  riportabile quasi 1:1 da `web/src/store.ts`).
- **axios** con lo stesso interceptor di refresh token (`web/src/api.ts`).
- **socket.io-client** (funziona in React Native).
- **expo-secure-store** per access/refresh token e chiavi private E2EE
  (NON usare AsyncStorage in chiaro per le chiavi).
- Media: `expo-image-picker` + upload multipart.
- Crypto: vedi §6 — è il punto più delicato.

## 5. Superficie API da consumare

Base URL: `https://<istanza>/api`. Auth: header `Authorization: Bearer <accessToken>`.
Il login restituisce `{ user, accessToken, refreshToken }`; su 401 fai
`POST /auth/refresh { refreshToken }` e ripeti (vedi `web/src/api.ts`).

**Auth** `/auth`: `POST /register` · `POST /login` · `POST /refresh` ·
`POST /logout` · `GET /me`.

**Utenti** `/users`: `GET /search?q=` · `PATCH /me` · amici
(`GET/POST/PATCH/DELETE /friends...`) · chiavi E2EE (`PUT /me/keys`,
`GET /:userId/keys`).

**Server** `/guilds`: `GET /` · `POST /` · `GET/DELETE /:id` ·
`POST /:id/channels` · inviti (`POST /:id/invites`, `POST /join/:code`) ·
moderazione (`DELETE /:id/members/:uid`, `POST/DELETE /:id/bans/:uid`,
`POST /:id/transfer`, `DELETE /:id/channels/:cid`).

**Canali/DM** `/channels`: `GET /dms` · `POST /dms/:userId` · `POST /groups` ·
`POST /:id/read` · `GET /unreads` · `POST /:id/members` · chiavi di gruppo
(`POST /:id/keys`, `GET /:id/keys/me`, `POST /:id/keys/append`) · sender keys
(`POST /:id/senderkeys`, `GET /:id/senderkeys/inbox`).

**Messaggi** `/channels/:id/messages`: `GET` (paginazione `?cursor=`) ·
`GET .../search?q=` · `POST { content, encrypted, attachmentIds, replyToId }` ·
`PATCH/DELETE /:messageId`.

**Upload** `/uploads`: `POST` multipart campo `file` (+ campo `encrypted=true`
per blob cifrati) · `GET /usage`.

**Billing** `/billing`: `GET /plans` · `POST /checkout { plan }`.

**Voce** `/voice`: `GET /config` (→ `{ mode: "livekit"|"mesh", url }`) ·
`POST /token { channelId }` (JWT LiveKit).

**Signal** `/signal`: `PUT /keys` · `GET /status/:userId` · `GET /bundle/:userId`.

**Federazione** `/federation`: `GET /info` · `GET /me` · `GET /friends` ·
`POST /friends/request { handle }` · `POST /friends/accept { handle }` ·
`POST /dm { handle, content, encrypted }` · `GET /dm/:handle/messages`.

**Gateway Socket.IO** (`io("/", { auth: { token: accessToken }, transports: ["websocket"] })`):
- Ricevi: `ready { onlineUserIds, iceServers }`, `presence:update`,
  `message:new|updated|deleted`, `typing`, `voice:state|peer-joined|peer-left|signal|screen`,
  `federation:friend-request|friend-accept|message`.
- Invii: `channel:subscribe|unsubscribe`, `typing`, `voice:join|leave|signal|screen`.

> Per i dettagli esatti dei payload leggi `server/src/routes/*.ts` e
> `server/src/sockets/index.ts` — sono la specifica autorevole.

## 6. Crittografia — DEVE essere interoperabile col web

L'app mobile e il web condividono lo stesso backend: i formati on-the-wire
devono coincidere **byte per byte**, altrimenti i messaggi non si decifrano.
Riferimento: `web/src/e2ee/`.

- **E2EE v1 (DM/gruppi statici)**: identità ECDH **P-256**; chiave di
  conversazione = ECDH → **HKDF-SHA256** (salt = `"nebula-e2ee-v1"`, info
  vuota) → **AES-256-GCM**. Messaggio = `base64( IV(12 byte) ‖ ciphertext )`.
  La chiave pubblica si pubblica come **JWK EC** via `PUT /users/me/keys`.
- **Protocollo Signal (forward secrecy DM)**: X3DH + Double Ratchet. Formato
  messaggio `sig1:<tipo>:<base64 body>` (tipo 3 = PreKey, 1 = Whisper);
  envelope JSON `{ t: testo, a?: [{ id, k }] }` (k = chiave AES base64 del
  file). Bundle via `/signal/*`.
- **Sender keys (forward secrecy gruppi)**: `gsk1:<keyId>:<counter>:<base64>`,
  catena HMAC-SHA256 (mk = HMAC(ck,0x01), ck₊₁ = HMAC(ck,0x02)), distribuzione
  via mailbox `/channels/:id/senderkeys`.
- **Allegati cifrati**: il file è un blob AES-GCM opaco (upload con
  `encrypted=true`); la chiave viaggia nella E2EE del messaggio.
- **Safety number**: v1 = 60 cifre derivate dalle due chiavi pubbliche;
  con Signal = `FingerprintGenerator(5200)` di libsignal.

**⚠️ Nodo tecnico principale su React Native**: RN non ha `crypto.subtle`
(WebCrypto) nativo. Opzioni, in ordine di preferenza:
1. `react-native-quick-crypto` (implementa l'API `crypto`/WebCrypto su JSI) —
   valuta se copre ECDH P-256, HKDF, AES-GCM e HMAC che ci servono.
2. Polyfill WebCrypto (`react-native-webview-crypto` / `expo-crypto` +
   librerie mirate) — più attrito.
3. Per libsignal: la libreria web `@privacyresearch/libsignal-protocol-typescript`
   usa `setWebCrypto(...)`; funziona se le fornisci una WebCrypto valida
   (quick-crypto). **Verifica presto un roundtrip** (cifra su web, decifra su
   mobile e viceversa) prima di costruirci sopra la UI.
   Se Signal risulta impraticabile su RN nella Fase 2, consegna la E2EE v1
   (che è interoperabile) e rimanda Signal, documentando la scelta.

## 7. Riuso diretto dal web

Portabili quasi 1:1 (adattando solo lo storage e le viste):
- `web/src/store.ts` (Zustand) → logica di stato
- `web/src/api.ts` → client HTTP + refresh (sostituisci localStorage con SecureStore)
- `web/src/socket.ts` → connessione gateway
- `web/src/i18n.ts` → **riusa i dizionari così come sono** (it/en/fr/es)
- `web/src/e2ee/primitives.ts` → primitive crypto (riscritte sulla WebCrypto di RN)
- `web/src/types.ts` → tipi condivisi

## 8. Definizione di "fatto" per ogni fase

- Compila e gira su Expo Go / simulatore.
- Test unitari sulle primitive crypto con **roundtrip di interoperabilità**
  (un vettore cifrato dal web deve decifrarsi sul mobile) — è il test più
  importante del progetto.
- CI GitHub Actions nel repo mobile (lint + typecheck + test + `expo export`
  o build). Modella il workflow su `.github/workflows/ci.yml` di questo repo.
- README con: come puntare l'app a un'istanza (`API_URL`), come lanciarla,
  stato delle fasi.

## 9. Come impostare la prossima sessione

Fornisci al modello **entrambi i repository**: questo (Nebula, sola lettura di
riferimento) e quello nuovo (dove sviluppare l'app). Poi usa il prompt in fondo.
