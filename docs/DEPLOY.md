# 🚀 Portare Nebula in cloud — guida completa

Questa guida ti porta da zero a un'istanza Nebula pubblica con dominio,
HTTPS, voce/schermo funzionanti e abbonamenti attivi.

## 1. Cosa ti serve (e quanto costa)

| Cosa | Dove | Costo indicativo |
|---|---|---|
| **VPS cloud** | Hetzner (CX22/CX32), Contabo, OVH, DigitalOcean | 4–15 €/mese |
| **Dominio** | Cloudflare Registrar, Namecheap, OVH | 8–15 €/anno |
| **Certificati TLS** | Let's Encrypt (automatico via Caddy) | Gratis |
| **Stripe** | stripe.com (per gli abbonamenti) | Gratis + commissioni ~1,5 % + 0,25 € |
| **Email transazionali** (opz.) | Resend, Postmark | Gratis/low cost |

Consiglio pratico per partire: **Hetzner CX22** (2 vCPU, 4 GB RAM, 40 GB disco,
~4,5 €/mese) in datacenter EU (Falkenstein/Norimberga) — ottimo anche per la
privacy: dati in Europa, GDPR. Quando gli utenti crescono, passa a CX32/CX42 o
sposta MinIO su un volume dedicato.

> ⚠️ Voce e schermo di default sono P2P (mesh): il traffico media non passa
> dal server (tranne il relay TURN). Per stanze vocali > 6–8 persone attiva
> l'**SFU LiveKit incluso**: genera le chiavi
> (`docker run --rm livekit/livekit-server generate-keys`), compila
> `deploy/livekit/livekit.yaml` e le variabili `LIVEKIT_*` in `.env`,
> aggiungi il record DNS `livekit.` e apri 7881/tcp + 50000-50100/udp.
>
> 💡 Per i media conviene **Hetzner Object Storage** (S3-compatibile,
> ~5 €/TB/mese) al posto di MinIO su disco: punta `S3_ENDPOINT`,
> `S3_ACCESS_KEY`, `S3_SECRET_KEY` e `S3_PUBLIC_URL` al bucket Hetzner e togli
> il servizio `minio` dal compose. Il modello dei costi è in
> [PIANI.md](PIANI.md).

## 2. Prepara il VPS

```bash
# Accedi al server appena creato
ssh root@IP_DEL_SERVER

# Aggiorna e installa Docker
apt update && apt upgrade -y
curl -fsSL https://get.docker.com | sh

# Utente non-root (buona pratica)
adduser nebula && usermod -aG docker,sudo nebula

# Firewall
apt install -y ufw
ufw allow OpenSSH
ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp   # web
ufw allow 3478/tcp && ufw allow 3478/udp                     # TURN
ufw allow 49160:49200/udp                                    # relay TURN
ufw enable
```

## 3. Dominio e DNS

Compra un dominio (es. `mianebula.it`) e crea questi record **A** puntando
all'IP del VPS:

| Record | Tipo | Valore |
|---|---|---|
| `chat.mianebula.it` | A | IP del VPS |
| `media.mianebula.it` | A | IP del VPS |
| `turn.mianebula.it` | A | IP del VPS |

Se usi Cloudflare: lascia `chat` e `media` anche proxati va bene, ma **`turn`
deve essere "DNS only"** (nuvoletta grigia), il TURN non passa dal proxy.

## 4. Installa Nebula

```bash
su - nebula
git clone https://github.com/mu-prj/my_discord.git nebula && cd nebula

cp .env.example .env
nano .env
```

Compila `.env`:

- `DOMAIN=chat.mianebula.it`, `MEDIA_DOMAIN=media.mianebula.it`,
  `WEB_ORIGIN=https://chat.mianebula.it`
- Segreti: genera ognuno con `openssl rand -base64 48`
  (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DB_PASSWORD`, `S3_SECRET_KEY`)
- `S3_PUBLIC_URL=https://media.mianebula.it`
- TURN: `TURN_URL=turn:turn.mianebula.it:3478` + credenziali robuste

Poi configura coturn in `deploy/coturn/turnserver.conf`:
`realm=turn.mianebula.it`, decommenta `external-ip=IP_DEL_VPS` e allinea
`user=...` alle credenziali del `.env`.

Avvia tutto:

```bash
docker compose --profile prod up -d --build
docker compose --profile prod logs -f caddy   # controlla che ottenga i certificati
```

Apri `https://chat.mianebula.it` → registra il primo account. 🎉

Ultimo passo per i media: rendi il bucket leggibile pubblicamente
(gli URL contengono ID casuali non indovinabili):

```bash
docker compose exec minio mc alias set local http://localhost:9000 "$S3_ACCESS_KEY" "$S3_SECRET_KEY"
docker compose exec minio mc anonymous set download local/nebula-media
```

## 5. Attiva gli abbonamenti (Stripe)

1. Crea un account su [stripe.com](https://stripe.com) e completa i dati aziendali
   (per incassare davvero serve una posizione fiscale: in Italia tipicamente
   P.IVA — parlane con un commercialista).
2. **Prodotti** → crea "Nebula Astronauta" (€4,99/mese ricorrente) e
   "Nebula Comandante" (€9,99/mese). Copia i `price_...` in
   `STRIPE_PRICE_PLUS` / `STRIPE_PRICE_PRO`.
3. **Developers → API keys** → copia la Secret key in `STRIPE_SECRET_KEY`.
4. **Developers → Webhooks** → endpoint `https://chat.mianebula.it/api/billing/webhook`
   con eventi `checkout.session.completed` e `customer.subscription.deleted`.
   Copia il signing secret in `STRIPE_WEBHOOK_SECRET`.
5. `docker compose --profile prod up -d server` per ricaricare.

Da questo momento il bottone "Passa a…" nell'app apre Stripe Checkout e al
pagamento la quota cloud dell'utente si aggiorna da sola.

## 6. Backup e manutenzione

```bash
# Backup database (mettilo in cron ogni notte)
docker compose exec db pg_dump -U nebula nebula | gzip > backup-$(date +%F).sql.gz

# Backup media
docker run --rm -v nebula_minio-data:/data -v $PWD:/backup alpine \
  tar czf /backup/media-$(date +%F).tar.gz /data

# Aggiornamenti
git pull && docker compose --profile prod up -d --build
```

Consigli:
- attiva gli **snapshot automatici** del provider (Hetzner: ~20 % del costo VPS);
- porta i backup **fuori** dal server (es. rclone verso un altro storage);
- monitora lo spazio disco: i media crescono in fretta.

## 7. Checklist finale

- [ ] VPS attivo, firewall configurato
- [ ] DNS: `chat`, `media`, `turn` → IP del VPS
- [ ] `.env` con segreti generati (mai committare il `.env`!)
- [ ] coturn configurato con `external-ip`
- [ ] `docker compose --profile prod up -d --build`
- [ ] HTTPS verde su `chat.` e `media.`
- [ ] Bucket MinIO in lettura pubblica
- [ ] Test con 2 account: chat, upload, vocale, **condivisione schermo**
- [ ] Stripe collegato (se vuoi vendere i piani)
- [ ] Backup notturno in cron
