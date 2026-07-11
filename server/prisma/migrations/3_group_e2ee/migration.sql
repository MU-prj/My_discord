-- E2EE di gruppo: chiavi di canale impacchettate per membro.

-- CreateTable
CREATE TABLE "ChannelKey" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "wrappedById" TEXT NOT NULL,
    "wrappedKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChannelKey_channelId_userId_key" ON "ChannelKey"("channelId", "userId");
CREATE INDEX "ChannelKey_userId_idx" ON "ChannelKey"("userId");

-- AddForeignKey
ALTER TABLE "ChannelKey" ADD CONSTRAINT "ChannelKey_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelKey" ADD CONSTRAINT "ChannelKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelKey" ADD CONSTRAINT "ChannelKey_wrappedById_fkey" FOREIGN KEY ("wrappedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
