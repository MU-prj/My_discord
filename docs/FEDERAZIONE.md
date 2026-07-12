# 🌐 Federazione tra istanze Nebula

La federazione permette a utenti su **server Nebula diversi** di diventare
amici e scriversi in DM — mantenendo la cifratura end-to-end *attraverso* le
istanze. È la realizzazione piena della visione "ognuno il proprio cloud,
tutti possono parlarsi".

## Come funziona

Ogni utente ha un **handle** globale nel formato `username@dominio` (come le
email o Mastodon). Il tuo lo trovi nel pannello 🌐 della barra laterale.

```
   Istanza A (chat.alice.it)                Istanza B (nebula.bob.dev)
   ┌───────────────────────┐               ┌───────────────────────┐
   │  alice  ──────────────┼─── attività ──┼──────────────►  bob    │
   │                       │   firmata     │                        │
   │  chiave Ed25519 A ────┼── /.well-known┼── verifica firma A     │
   └───────────────────────┘   /nebula     └───────────────────────┘
```

1. **Identità dell'istanza**: ogni server ha una coppia di chiavi **Ed25519**
   generata al primo avvio. La pubblica è esposta su
   `https://<dominio>/.well-known/nebula`.
2. **Scoperta**: quando aggiungi `bob@nebula.bob.dev`, la tua istanza legge il
   `.well-known` di quel dominio e ne memorizza la chiave pubblica.
3. **Attività firmate**: richieste di amicizia, accettazioni e messaggi sono
   pacchetti JSON **firmati** con la chiave della tua istanza e consegnati
   all'`/api/federation/inbox` del server remoto, che **verifica la firma**
   contro la chiave pubblica pubblicata. Nessuna attività non firmata è
   accettata.
4. **E2EE cross-istanza**: la card federata di un utente include il suo
   materiale **pubblico** E2EE (chiave ECDH, identità Signal). I due client
   derivano la chiave di conversazione direttamente: **il contenuto dei
   messaggi è opaco per entrambi i server**, esattamente come nelle DM locali.

## Cosa vede (e non vede) il server

- **Vede**: chi è amico di chi tra istanze, i metadati delle attività
  (mittente, destinatario, orario), il ciphertext dei messaggi.
- **Non vede**: il contenuto dei messaggi cifrati, le chiavi private (che non
  lasciano mai i dispositivi né i rispettivi server).

## Attivare la federazione

Nel `.env`:

```bash
FEDERATION_ENABLED=true
INSTANCE_DOMAIN=chat.tuodominio.tld   # dominio pubblico di QUESTA istanza
FEDERATION_SCHEME=https
```

Poi assicurati che `https://chat.tuodominio.tld/.well-known/nebula` sia
raggiungibile (il Caddyfile incluso lo instrada già al backend). La chiave di
firma si genera da sola al primo avvio e viene persistita nel volume
`server-data` (`/data/instance-key.json`) — **fai il backup di questo file**:
perderlo significa cambiare identità di federazione e dover ristabilire la
fiducia con le altre istanze. Per fissarla esplicitamente puoi impostare
`INSTANCE_SIGNING_KEY` (JWK privata in base64url).

## Sicurezza e limiti

- Ogni attività in arrivo è **verificata in firma**; l'`origin` dichiarato
  deve combaciare con il dominio del mittente.
- I messaggi federati sono accettati solo tra amicizie **già accettate**
  (anti-spam di base).
- La consegna è **best-effort**: se l'istanza remota è offline la richiesta
  resta in stato "in attesa" localmente. Una coda di retry persistente è la
  naturale evoluzione successiva.
- Non c'è ancora blocklist di domini né rate-limiting per istanza: da
  aggiungere prima di aprire la federazione a istanze non fidate.

## Provare in locale (due istanze)

Con due istanze su domini diversi (es. via `/etc/hosts` e `FEDERATION_SCHEME=http`
per lo sviluppo), crea un account su ciascuna, apri il pannello 🌐, copia
l'handle dell'una e invia la richiesta dall'altra. Accettata la richiesta, la
mini-chat federata mostra il badge 🔒 quando la chiave pubblica del remoto è
disponibile.
