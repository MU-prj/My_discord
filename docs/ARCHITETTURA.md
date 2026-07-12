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

Limite pratico della mesh: ~6–8 partecipanti per stanza vocale.

**SFU LiveKit (opzionale)**: se `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`
sono configurati, il client rileva la modalità da `GET /api/voice/config` e la
voce passa dall'SFU: il backend emette token JWT per stanza (= id del canale,
con gli stessi controlli d'accesso), il client usa `livekit-client`
(`web/src/livekit.ts`) con la stessa interfaccia della mesh (`VoiceBackend`).
La presenza nella sidebar continua a passare dal gateway Socket.IO.
Senza configurazione, tutto resta in mesh P2P a zero infrastruttura.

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

- **Allegati E2EE (v2)**: nei canali cifrati anche i file vengono cifrati nel
  browser prima dell'upload (`Attachment.encrypted = true`, blob opaco su
  MinIO con MIME `application/octet-stream`); il destinatario scarica,
  decifra in locale e visualizza tramite object URL. Il nome file e il MIME
  originale restano in chiaro come metadati (compromesso documentato).
- **Verifica delle chiavi (v2)**: cliccando il badge 🔒 si apre il *safety
  number* della conversazione — 60 cifre derivate (SHA-256, doppio round)
  dalle due chiavi pubbliche ordinate, identiche per entrambi i lati. Se i due
  utenti le confrontano su un canale esterno e coincidono, un MITM sulle
  chiavi pubblicate è escluso.

- **Gruppi cifrati (v3)**: alla creazione di un gruppo, se tutti i membri
  hanno una chiave pubblica, il creatore genera una chiave AES-256 di canale
  e la deposita sul server *impacchettata* per ciascun membro con la chiave
  pairwise ECDH (`ChannelKey`, incluso il self-wrap del creatore). Il server
  accetta **solo il primo deposito** per canale (un membro non può ruotare la
  chiave escludendo gli altri) e verifica che i destinatari siano membri.
  Ogni membro apre il proprio pacchetto in locale e usa la chiave di gruppo
  per testo e allegati; per il server è tutto ciphertext.

- **Forward secrecy con il protocollo Signal (v6)**: nelle DM in cui entrambi
  hanno pubblicato un pre-key bundle, i messaggi usano **X3DH + Double
  Ratchet** (libreria `@privacyresearch/libsignal-protocol-typescript`).
  Il server (`/api/signal/*`) fa solo da distributore di bundle pubblici:
  le pre-key monouso vengono consegnate una volta sola e cancellate.
  Semantica fedele a Signal: il ciphertext a ratchet è decifrabile **una sola
  volta** dal destinatario, quindi la cronologia leggibile vive nella cache
  locale del dispositivo (chi invia salva il proprio testo, chi riceve lo
  salva dopo la decifratura); su un dispositivo nuovo i vecchi messaggi FS
  non sono recuperabili — è il prezzo, voluto, della forward secrecy.
  Gli allegati viaggiano con una chiave AES monouso trasportata dentro
  l'envelope a ratchet (formato `sig1:<tipo>:<base64>`, envelope JSON
  `{t, a:[{id,k}]}`). Badge in chat: **🔒 E2EE·FS**. I messaggi v1
  preesistenti nella stessa DM restano leggibili con il cifrario statico.
- **Forward secrecy nei gruppi con sender keys (v7)**: se tutti i membri
  hanno un bundle Signal, ogni mittente genera una **catena hash** per gruppo
  (mk_i = HMAC(ck,0x01), ck₊₁ = HMAC(ck,0x02)) e la consegna agli altri
  cifrata sulle **sessioni Signal pairwise**, tramite una mailbox one-shot
  sul server (`/channels/:id/senderkeys`). Ogni messaggio avanza la catena:
  compromettere lo stato attuale non rivela i messaggi passati. Gestiti i
  messaggi fuori ordine (chiavi saltate, one-shot) e i nuovi membri (ricevono
  la catena dal punto corrente: la cronologia precedente resta illeggibile).
  Formato: `gsk1:<keyId>:<counter>:<base64>`.
- **Safety number unificato (v7)**: con Signal attivo la verifica usa il
  `FingerprintGenerator` ufficiale di libsignal (5200 iterazioni, come
  Signal) sulle identità a ratchet; il numero v1 resta per i canali statici.
- **Cache cronologia cifrata (v7)**: i plaintext dei messaggi FS (decifrabili
  una sola volta) vivono in IndexedDB cifrati con AES-256-GCM, chiave
  derivata via HKDF dal segreto di dispositivo: chi legge il disco senza il
  segreto vede solo ciphertext.
- **Sync multi-device (v4)**: dal footer utente (🔑) si esporta l'identità
  come backup cifrato con passphrase (PBKDF2-SHA256 310k iterazioni →
  AES-256-GCM, formato `nebula-id-v1:…`); importandolo su un altro
  dispositivo la cronologia cifrata torna leggibile ovunque. Il backup
  transita solo tra le mani dell'utente, mai dal server.

Limiti dichiarati — punti della roadmap successiva:
niente forward secrecy (chiavi statiche, non è il protocollo Signal completo)
e i gruppi cifrati non supportano l'aggiunta di nuovi membri dopo la
creazione (richiederebbe il re-wrap della chiave di canale).

### Ricerca full-text

Colonna generata `Message.searchVector` (`to_tsvector('simple', …)`, indice
GIN) mantenuta dal database; endpoint `GET /channels/:id/messages/search?q=…`
con gli stessi controlli d'accesso della cronologia. I messaggi E2EE sono
esclusi dall'indice by design: il server non può indicizzare ciò che non
legge (la UI lo spiega nei canali cifrati).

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

1. ~~E2EE sulle DM~~ ✅ v1 — ~~allegati cifrati~~ ✅ v2 — ~~safety numbers~~ ✅ v2
   — ~~gruppi cifrati~~ ✅ v3 — ~~sync multi-device~~ ✅ v4 — ~~re-wrap per
   nuovi membri~~ ✅ v5 — ~~forward secrecy (protocollo Signal)~~ ✅ v6 —
   ~~FS nei gruppi (sender keys)~~ ✅ v7 — ~~safety number unificato~~ ✅ v7 —
   ~~cache cronologia in IndexedDB cifrato~~ ✅ v7. La roadmap crittografica
   è completa; eventuali evoluzioni: rotazione delle sender key alla rimozione
   di un membro, MLS per gruppi molto grandi.
2. ~~Ricerca full-text dei messaggi~~ ✅ (Postgres `tsvector` + GIN, per canale).
3. ~~SFU per stanze vocali grandi~~ ✅ (LiveKit opzionale) — resta: registrazione.
4. ~~Moderazione~~ ✅ (kick/ban/trasferimento/eliminazione canali).
5. ~~Non letti e notifiche~~ ✅ — ~~i18n it/en/fr/es~~ ✅.
6. ~~Federazione tra istanze Nebula~~ ✅ v8 (attività firmate Ed25519,
   scoperta via `.well-known`, E2EE cross-istanza) — vedi
   [FEDERAZIONE.md](FEDERAZIONE.md). Evoluzioni: coda di retry persistente,
   blocklist/rate-limit per istanza, gruppi federati.
7. App mobile (React Native riusando store e API client).
