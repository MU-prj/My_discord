# 🪐 Nebula — la tua galassia privata

**Nebula** è la tua alternativa self-hosted a Discord: chat realtime, server e canali,
messaggi diretti, chiamate vocali, **condivisione dello schermo**, **condivisione di
contenuti multimediali** e un **cloud personale** con piani in abbonamento.
Tutto gira su infrastruttura **tua**: nessuna scansione dei contenuti, nessun
"chat control" — i dati restano sul tuo server.

```
        ✦        .              ✦
   .          🪐  N E B U L A        .
        ✦     la tua galassia privata
   .               ✦          .
```

## ✨ Funzionalità

| | |
|---|---|
| 👤 **Account multipli** | Registrazione/login con JWT + refresh token a rotazione |
| 🏰 **Server (guild)** | Crea stazioni spaziali con canali testuali e vocali, ruoli owner/admin/member |
| 💬 **Chat realtime** | Socket.IO: messaggi istantanei, typing indicator, presenza online |
| 📩 **DM e gruppi** | Conversazioni 1:1 e di gruppo fuori dai server |
| 🖥️ **Condivisione schermo** | WebRTC mesh peer-to-peer, con supporto TURN per NAT restrittivi |
| 🎙️ **Canali vocali** | Audio in tempo reale con mute e indicatore di chi condivide |
| 🖼️ **Media** | Immagini, video, audio e file: anteprima in chat, storage S3/MinIO |
| ☁️ **Cloud personale** | Quota per utente in base al piano, barra di utilizzo in app |
| 💳 **Abbonamenti** | Stripe Checkout: Cadetto (gratis, 1 GB) · Astronauta (€2,99, 50 GB) · Comandante (€6,99, 250 GB) — prezzi calcolati sui costi reali, vedi [docs/PIANI.md](docs/PIANI.md) |
| 🎛️ **SFU opzionale** | LiveKit self-hosted per stanze vocali oltre le 6-8 persone (senza, mesh P2P) |
| 🛠️ **Moderazione** | Kick, ban, trasferimento di proprietà, eliminazione canali |
| 🔔 **Non letti e notifiche** | Badge per canale/server, contatore nel titolo, notifiche desktop |
| 🌍 **4 lingue** | Italiano, English, Français, Español |
| 🌐 **Federazione** | Amici e DM cifrate tra istanze Nebula diverse (handle `utente@dominio`, attività firmate Ed25519) — vedi [docs/FEDERAZIONE.md](docs/FEDERAZIONE.md) |
| 🔗 **Inviti** | Codici invito con scadenza per far entrare gli amici |
| 🔐 **E2EE su DM e gruppi** | Testo **e allegati** cifrati end-to-end (ECDH P-256 + AES-256-GCM, chiave di gruppo impacchettata per membro): il server vede solo ciphertext |
| 🔏 **Forward secrecy (Signal)** | DM con **X3DH + Double Ratchet** e gruppi con **sender keys** (libsignal): chiavi effimere, ciphertext decifrabile una sola volta, fingerprint di verifica ufficiale, cronologia in IndexedDB cifrato |
| 🛡️ **Verifica chiavi** | Safety number in stile Signal (60 cifre) per escludere man-in-the-middle |
| 🔑 **Multi-device** | Backup dell'identità E2EE cifrato con passphrase, importabile su altri dispositivi |
| 🔍 **Ricerca** | Full-text per canale (Postgres tsvector + GIN); i messaggi E2EE restano fuori dall'indice |
| 🔒 **Privacy by design** | Self-hosted, TLS automatico, media su dominio dedicato |
| ✅ **CI** | GitHub Actions: typecheck, test, build e immagini Docker a ogni push |

## 🧱 Architettura

```
┌────────────┐   HTTPS/WSS   ┌─────────────┐
│  Browser   │◄─────────────►│    Caddy    │  TLS automatico (Let's Encrypt)
│ React+Vite │               └──────┬──────┘
└─────┬──────┘        ┌─────────────┼─────────────┐
      │ WebRTC        ▼             ▼             ▼
      │ (P2P)   ┌──────────┐  ┌──────────┐  ┌──────────┐
      └────────►│  coturn  │  │  server  │  │  MinIO   │
        voce/   │TURN/STUN │  │ Node+TS  │  │ S3 media │
        schermo └──────────┘  │Socket.IO │  └──────────┘
                              └────┬─────┘
                              ┌────▼─────┐
                              │ Postgres │
                              └──────────┘
```

- **`server/`** — API REST + gateway realtime (Express, Socket.IO, Prisma, Zod, Stripe)
- **`web/`** — client React (Vite, Tailwind 4, Zustand, WebRTC)
- **`deploy/`** — Caddyfile (reverse proxy + TLS) e configurazione coturn
- **`docs/`** — [guida al deploy in cloud](docs/DEPLOY.md) e [architettura](docs/ARCHITETTURA.md)

## 🚀 Avvio rapido (sviluppo)

Prerequisiti: Node 20+, Docker.

```bash
# 1. Infrastruttura locale (Postgres + MinIO)
make dev-infra

# 2. Backend
cd server
echo 'DATABASE_URL=postgresql://nebula:nebula-dev-password@localhost:5432/nebula' > .env
npm install
npx prisma migrate deploy
npm run dev               # → http://localhost:4000

# 3. Frontend (altro terminale)
cd web
npm install
npm run dev               # → http://localhost:5173
```

Apri due browser, crea due account e prova chat, vocale e condivisione schermo.

## 🌍 Produzione in una riga

Dopo aver configurato `.env` e il DNS (vedi [docs/DEPLOY.md](docs/DEPLOY.md)):

```bash
make prod
```

Caddy ottiene i certificati TLS da solo. Fine.

## 🧪 Test e build

```bash
make test    # test backend (vitest)
make build   # typecheck + build di server e web
```

## 📄 Licenza

Vedi [LICENSE](LICENSE).
