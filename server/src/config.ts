import dotenv from "dotenv";
dotenv.config();

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Variabile d'ambiente mancante: ${name}`);
  return v;
}

export const config = {
  port: parseInt(process.env.PORT ?? "4000", 10),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
  jwt: {
    accessSecret: required("JWT_ACCESS_SECRET", "dev-access-secret-change-me"),
    refreshSecret: required("JWT_REFRESH_SECRET", "dev-refresh-secret-change-me"),
    accessTtl: "15m" as const,
    refreshTtlDays: 30,
  },
  s3: {
    endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
    publicUrl: process.env.S3_PUBLIC_URL ?? "http://localhost:9000",
    region: process.env.S3_REGION ?? "us-east-1",
    bucket: process.env.S3_BUCKET ?? "nebula-media",
    accessKey: process.env.S3_ACCESS_KEY ?? "nebula",
    secretKey: process.env.S3_SECRET_KEY ?? "nebula-secret",
  },
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY ?? "",
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
    pricePlus: process.env.STRIPE_PRICE_PLUS ?? "",
    pricePro: process.env.STRIPE_PRICE_PRO ?? "",
  },
  turn: {
    url: process.env.TURN_URL ?? "",
    username: process.env.TURN_USERNAME ?? "",
    password: process.env.TURN_PASSWORD ?? "",
  },
  livekit: {
    // Se configurato, la voce usa l'SFU LiveKit invece della mesh P2P
    url: process.env.LIVEKIT_URL ?? "",
    apiKey: process.env.LIVEKIT_API_KEY ?? "",
    apiSecret: process.env.LIVEKIT_API_SECRET ?? "",
  },
  federation: {
    // Abilita la federazione tra istanze Nebula. `domain` è il dominio pubblico
    // di QUESTA istanza (quello negli handle username@domain).
    enabled: process.env.FEDERATION_ENABLED === "true",
    domain: process.env.INSTANCE_DOMAIN ?? "localhost",
    // https in produzione; http consentito solo per i test locali
    scheme: process.env.FEDERATION_SCHEME ?? "https",
  },
  maxUploadBytes: parseInt(process.env.MAX_UPLOAD_BYTES ?? String(100 * 1024 * 1024), 10),
};

// Piani cloud: quota storage in byte e prezzo (EUR/mese).
// Prezzi calcolati sui costi reali di storage/VPS/dominio con margine:
// vedi docs/PIANI.md per il modello economico completo.
export const PLANS = {
  FREE: { name: "Cadetto", quotaBytes: 1n * 1024n * 1024n * 1024n, priceEur: 0 },
  PLUS: { name: "Astronauta", quotaBytes: 50n * 1024n * 1024n * 1024n, priceEur: 2.99 },
  PRO: { name: "Comandante", quotaBytes: 250n * 1024n * 1024n * 1024n, priceEur: 6.99 },
} as const;

export type PlanKey = keyof typeof PLANS;
