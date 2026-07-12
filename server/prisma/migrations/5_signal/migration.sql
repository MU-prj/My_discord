-- Protocollo Signal: identità pubbliche e pre-key monouso per il forward secrecy.

-- CreateTable
CREATE TABLE "SignalIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "registrationId" INTEGER NOT NULL,
    "identityKey" TEXT NOT NULL,
    "signedPreKeyId" INTEGER NOT NULL,
    "signedPreKey" TEXT NOT NULL,
    "signedPreKeySig" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignalIdentity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SignalIdentity_userId_key" ON "SignalIdentity"("userId");

ALTER TABLE "SignalIdentity" ADD CONSTRAINT "SignalIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "SignalPreKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "keyId" INTEGER NOT NULL,
    "pubKey" TEXT NOT NULL,

    CONSTRAINT "SignalPreKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SignalPreKey_userId_keyId_key" ON "SignalPreKey"("userId", "keyId");

ALTER TABLE "SignalPreKey" ADD CONSTRAINT "SignalPreKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
