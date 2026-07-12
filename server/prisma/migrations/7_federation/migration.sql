-- Federazione tra istanze Nebula: istanze remote, utenti remoti in cache,
-- amicizie e messaggi federati (ciphertext opaco).

-- CreateEnum
CREATE TYPE "FederatedState" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

-- CreateTable
CREATE TABLE "FederatedInstance" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "softwareName" TEXT,
    "version" TEXT,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FederatedInstance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FederatedInstance_domain_key" ON "FederatedInstance"("domain");

-- CreateTable
CREATE TABLE "RemoteUser" (
    "id" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "e2eePublicKey" TEXT,
    "signalIdentityKey" TEXT,
    "instanceId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RemoteUser_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RemoteUser_handle_key" ON "RemoteUser"("handle");
CREATE INDEX "RemoteUser_domain_idx" ON "RemoteUser"("domain");

ALTER TABLE "RemoteUser" ADD CONSTRAINT "RemoteUser_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "FederatedInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "FederatedFriendship" (
    "id" TEXT NOT NULL,
    "localUserId" TEXT NOT NULL,
    "remoteHandle" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "state" "FederatedState" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FederatedFriendship_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FederatedFriendship_localUserId_remoteHandle_key" ON "FederatedFriendship"("localUserId", "remoteHandle");
CREATE INDEX "FederatedFriendship_remoteHandle_idx" ON "FederatedFriendship"("remoteHandle");

ALTER TABLE "FederatedFriendship" ADD CONSTRAINT "FederatedFriendship_localUserId_fkey" FOREIGN KEY ("localUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "FederatedMessage" (
    "id" TEXT NOT NULL,
    "localUserId" TEXT NOT NULL,
    "remoteHandle" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "encrypted" BOOLEAN NOT NULL DEFAULT true,
    "remoteMsgId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FederatedMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FederatedMessage_localUserId_remoteHandle_createdAt_idx" ON "FederatedMessage"("localUserId", "remoteHandle", "createdAt");
CREATE UNIQUE INDEX "FederatedMessage_remoteMsgId_localUserId_key" ON "FederatedMessage"("remoteMsgId", "localUserId");

ALTER TABLE "FederatedMessage" ADD CONSTRAINT "FederatedMessage_localUserId_fkey" FOREIGN KEY ("localUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
