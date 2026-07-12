-- Forward secrecy per i gruppi: mailbox one-shot delle sender key.

-- CreateTable
CREATE TABLE "SenderKeyDelivery" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SenderKeyDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SenderKeyDelivery_channelId_fromId_toId_key" ON "SenderKeyDelivery"("channelId", "fromId", "toId");
CREATE INDEX "SenderKeyDelivery_toId_channelId_idx" ON "SenderKeyDelivery"("toId", "channelId");
