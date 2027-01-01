-- Money management: expense references + extra categories, non-POS cash
-- book entries and a standalone supplier payable ledger.

-- AlterEnum
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'UTILITIES';
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'SUPPLIES';
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'SALARIES';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "reference" VARCHAR(40),
ADD COLUMN     "receiptRef" VARCHAR(120);

-- CreateEnum
CREATE TYPE "CashEntryDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "SupplierLedgerKind" AS ENUM ('OWED', 'PAYMENT');

-- CreateTable
CREATE TABLE "CashBookEntry" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "direction" "CashEntryDirection" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ETB',
    "reason" VARCHAR(60) NOT NULL,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "notes" TEXT,
    "recordedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CashBookEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierLedgerEntry" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "kind" "SupplierLedgerKind" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ETB',
    "method" "PaymentMethod",
    "occurredAt" TIMESTAMPTZ(6) NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "notes" TEXT,
    "recordedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SupplierLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Expense_businessId_reference_key" ON "Expense"("businessId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "CashBookEntry_businessId_id_key" ON "CashBookEntry"("businessId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CashBookEntry_businessId_reference_key" ON "CashBookEntry"("businessId", "reference");

-- CreateIndex
CREATE INDEX "CashBookEntry_businessId_branchId_occurredAt_idx" ON "CashBookEntry"("businessId", "branchId", "occurredAt");

-- CreateIndex
CREATE INDEX "CashBookEntry_businessId_occurredAt_idx" ON "CashBookEntry"("businessId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierLedgerEntry_businessId_id_key" ON "SupplierLedgerEntry"("businessId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierLedgerEntry_businessId_reference_key" ON "SupplierLedgerEntry"("businessId", "reference");

-- CreateIndex
CREATE INDEX "SupplierLedgerEntry_businessId_supplierId_occurredAt_idx" ON "SupplierLedgerEntry"("businessId", "supplierId", "occurredAt");

-- CreateIndex
CREATE INDEX "SupplierLedgerEntry_businessId_occurredAt_idx" ON "SupplierLedgerEntry"("businessId", "occurredAt");

-- AddForeignKey
ALTER TABLE "CashBookEntry" ADD CONSTRAINT "CashBookEntry_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashBookEntry" ADD CONSTRAINT "CashBookEntry_businessId_branchId_fkey" FOREIGN KEY ("businessId", "branchId") REFERENCES "Branch"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashBookEntry" ADD CONSTRAINT "CashBookEntry_businessId_recordedByMembershipId_fkey" FOREIGN KEY ("businessId", "recordedByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierLedgerEntry" ADD CONSTRAINT "SupplierLedgerEntry_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierLedgerEntry" ADD CONSTRAINT "SupplierLedgerEntry_businessId_supplierId_fkey" FOREIGN KEY ("businessId", "supplierId") REFERENCES "Supplier"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierLedgerEntry" ADD CONSTRAINT "SupplierLedgerEntry_businessId_recordedByMembershipId_fkey" FOREIGN KEY ("businessId", "recordedByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
