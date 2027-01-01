-- Money management follow-up: OTHER payment method + expense receipt files.

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'OTHER';

-- AlterTable
ALTER TABLE "Expense"
    ADD COLUMN IF NOT EXISTS "receiptFileKey" VARCHAR(300),
    ADD COLUMN IF NOT EXISTS "receiptFileName" VARCHAR(300),
    ADD COLUMN IF NOT EXISTS "receiptMimeType" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "receiptSize" INTEGER;
