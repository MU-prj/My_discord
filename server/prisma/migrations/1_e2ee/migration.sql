-- Cifratura end-to-end delle DM: chiave pubblica per utente e flag sul messaggio.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "publicKey" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "encrypted" BOOLEAN NOT NULL DEFAULT false;
