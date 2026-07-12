import http from "http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { config } from "./config";
import { ensureBucket } from "./lib/s3";
import { authRouter } from "./routes/auth";
import { usersRouter } from "./routes/users";
import { guildsRouter } from "./routes/guilds";
import { channelsRouter } from "./routes/channels";
import { messagesRouter } from "./routes/messages";
import { uploadsRouter } from "./routes/uploads";
import { billingRouter, billingWebhook } from "./routes/billing";
import { voiceRouter } from "./routes/voice";
import { signalRouter } from "./routes/signal";
import { federationRouter, wellKnownRouter } from "./routes/federation";
import { loadInstanceKeys } from "./federation/identity";
import { setupGateway } from "./sockets";

async function main(): Promise<void> {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: config.webOrigin, credentials: true },
    maxHttpBufferSize: 1e6,
  });

  app.use(cors({ origin: config.webOrigin, credentials: true }));

  // Il webhook Stripe richiede il body raw → montato prima del parser JSON
  app.use("/api/billing", billingWebhook);

  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => res.json({ ok: true, name: "nebula" }));
  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/guilds", guildsRouter);
  app.use("/api/channels", channelsRouter);
  app.use("/api/channels", messagesRouter(io));
  app.use("/api/uploads", uploadsRouter);
  app.use("/api/billing", billingRouter);
  app.use("/api/voice", voiceRouter);
  app.use("/api/signal", signalRouter);
  app.use("/api/federation", federationRouter(io));
  if (config.federation.enabled) {
    app.use("/.well-known", wellKnownRouter);
    loadInstanceKeys(); // carica/genera l'identità di federazione all'avvio
    console.log(`🌐 Federazione abilitata per ${config.federation.domain}`);
  }

  // Gestione errori uniforme
  app.use(
    (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      console.error(err);
      res.status(500).json({ error: "Errore interno del server" });
    }
  );

  setupGateway(io);

  try {
    await ensureBucket();
  } catch (e) {
    console.warn("⚠️  Storage S3/MinIO non raggiungibile all'avvio:", (e as Error).message);
  }

  server.listen(config.port, () => {
    console.log(`🚀 Nebula in orbita su http://localhost:${config.port}`);
  });
}

main().catch((e) => {
  console.error("Avvio fallito:", e);
  process.exit(1);
});
