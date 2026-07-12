-- Allegati cifrati E2EE + ricerca full-text dei messaggi in chiaro.

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN "encrypted" BOOLEAN NOT NULL DEFAULT false;

-- Colonna generata: indicizza solo i messaggi non cifrati (il ciphertext non è ricercabile).
ALTER TABLE "Message" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', CASE WHEN "encrypted" THEN '' ELSE "content" END)) STORED;

-- CreateIndex
CREATE INDEX "Message_searchVector_idx" ON "Message" USING GIN ("searchVector");
