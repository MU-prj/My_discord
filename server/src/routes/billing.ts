import { Router, raw } from "express";
import Stripe from "stripe";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { config, PLANS } from "../config";

/**
 * Billing con Stripe (abbonamenti mensili per lo spazio cloud).
 * Se STRIPE_SECRET_KEY non è configurata, le rotte di checkout rispondono 503
 * ma il resto dell'app funziona normalmente (piano FREE).
 */
const stripe = config.stripe.secretKey ? new Stripe(config.stripe.secretKey) : null;

const PLAN_TO_PRICE: Record<string, string> = {
  PLUS: config.stripe.pricePlus,
  PRO: config.stripe.pricePro,
};

export const billingRouter = Router();

// Listino pubblico dei piani
billingRouter.get("/plans", (_req, res) => {
  res.json({
    plans: Object.entries(PLANS).map(([key, p]) => ({
      key,
      name: p.name,
      quotaBytes: p.quotaBytes.toString(),
      priceEur: p.priceEur,
    })),
  });
});

billingRouter.post("/checkout", requireAuth, async (req, res) => {
  if (!stripe) {
    res.status(503).json({ error: "Billing non configurato (STRIPE_SECRET_KEY mancante)" });
    return;
  }
  const plan = String(req.body?.plan ?? "");
  const priceId = PLAN_TO_PRICE[plan];
  if (!priceId) {
    res.status(400).json({ error: "Piano non valido" });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
  if (!user) {
    res.status(401).json({ error: "Utente non trovato" });
    return;
  }
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    customer_email: user.email,
    client_reference_id: user.id,
    metadata: { userId: user.id, plan },
    success_url: `${config.webOrigin}/app?billing=success`,
    cancel_url: `${config.webOrigin}/app?billing=cancelled`,
  });
  res.json({ url: session.url });
});

/**
 * Webhook Stripe: da montare PRIMA di express.json() perché richiede il body raw.
 * Configura l'endpoint su https://tuodominio.tld/api/billing/webhook
 */
export const billingWebhook = Router();
billingWebhook.post("/webhook", raw({ type: "application/json" }), async (req, res) => {
  if (!stripe || !config.stripe.webhookSecret) {
    res.status(503).send("Billing non configurato");
    return;
  }
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      String(req.headers["stripe-signature"]),
      config.stripe.webhookSecret
    );
  } catch {
    res.status(400).send("Firma webhook non valida");
    return;
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const userId = session.metadata?.userId;
    const plan = session.metadata?.plan as "PLUS" | "PRO" | undefined;
    if (userId && plan) {
      await prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { plan } }),
        prisma.subscription.upsert({
          where: { userId },
          update: {
            plan,
            status: "active",
            stripeCustomerId: String(session.customer ?? ""),
            stripeSubscriptionId: String(session.subscription ?? ""),
          },
          create: {
            userId,
            plan,
            status: "active",
            stripeCustomerId: String(session.customer ?? ""),
            stripeSubscriptionId: String(session.subscription ?? ""),
          },
        }),
      ]);
    }
  }

  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object;
    const record = await prisma.subscription.findUnique({
      where: { stripeSubscriptionId: sub.id },
    });
    if (record) {
      await prisma.$transaction([
        prisma.user.update({ where: { id: record.userId }, data: { plan: "FREE" } }),
        prisma.subscription.update({
          where: { id: record.id },
          data: { status: "cancelled" },
        }),
      ]);
    }
  }

  res.json({ received: true });
});
