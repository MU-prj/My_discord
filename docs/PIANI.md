# 💶 Piani cloud: modello economico

Prezzi calcolati sui **costi reali** dell'infrastruttura (luglio 2026), con
margine, in funzione del numero di iscritti. I valori in `server/src/config.ts`
riflettono questa tabella.

## Costi dell'infrastruttura

| Voce | Costo | Note |
|---|---|---|
| VPS (Hetzner CX22, 2 vCPU / 4 GB) | ~4,50 €/mese | Regge decine di utenti attivi |
| Dominio | ~12 €/anno → 1 €/mese | |
| Snapshot/backup del provider | ~1 €/mese | ~20 % del costo VPS |
| **Storage per i media** (la voce che scala): | | |
| — Hetzner **Object Storage** (S3-compatibile) | 4,99 €/mese per 1 TB inclusi | ≈ **0,005 €/GB/mese**; extra ~0,0067 €/TB-ora |
| — Hetzner Storage Box (1 TB) | ~3,80 €/mese | ≈ 0,0037 €/GB/mese, ma non parla S3 nativo |
| — Volume block storage | ~0,057 €/GB/mese | **10× più caro**: da evitare per i media |

**Costi fissi totali: ~6,50 €/mese** (VPS + dominio + backup).
**Costo marginale dello storage: ~0,005 €/GB/mese** usando Object Storage
(S3-compatibile: si collega al posto di MinIO cambiando quattro variabili
d'ambiente, il codice non cambia).

## Piani e margini

| Piano | Quota | Prezzo | Costo storage pieno | Margine lordo |
|---|---|---|---|---|
| 🌑 Cadetto | 1 GB | Gratis | ~0,005 € | — (acquisizione) |
| 🌕 Astronauta | 50 GB | **2,99 €/mese** | ~0,25 € | ~2,74 € (92 %) |
| ☀️ Comandante | 250 GB | **6,99 €/mese** | ~1,25 € | ~5,74 € (82 %) |

Il costo è calcolato a quota **piena**; nella pratica gli utenti usano in
media il 20-30 % dello spazio, quindi il margine reale è più alto.
Le commissioni Stripe (~1,5 % + 0,25 €) incidono per ~0,29 € su Astronauta
e ~0,35 € su Comandante: già considerate nei margini qui sopra come
arrotondamento prudenziale.

## Punto di pareggio

Con ~6,50 €/mese di costi fissi:

- **3 abbonati Astronauta** (≈ 8,10 € netti) oppure
- **1 abbonato Comandante + 1 Astronauta** (≈ 9,00 € netti)

coprono l'intera infrastruttura. Ogni abbonato successivo è quasi tutto
margine. Per un gruppo di amici (5-30 persone) bastano una manciata di
abbonamenti per andare in attivo; in alternativa si può dividere il costo
fisso e tenere tutti su Cadetto.

## Quando crescere

| Iscritti | Infrastruttura | Costi fissi |
|---|---|---|
| ≤ 30 | CX22 + Object Storage | ~6,5 €/mese |
| 30–200 | CX32 (8 GB) + LiveKit sullo stesso host | ~10 €/mese |
| 200+ | VPS dedicato per LiveKit + CDN sui media | ~20-25 €/mese |

Fonti: [Hetzner Object Storage](https://www.hetzner.com/pressroom/object-storage/),
[Hetzner Storage Box](https://www.hetzner.com/storage/storage-box/),
[listino cloud Hetzner (lug 2026)](https://costgoat.com/pricing/hetzner),
[adeguamento prezzi Hetzner giu 2026](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/).
