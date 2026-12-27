-- AlterTable
ALTER TABLE "PosTerminal" ADD COLUMN     "defaultOpeningFloat" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "CashierShift" ADD COLUMN     "closingNotes" VARCHAR(300),
ADD COLUMN     "openingSource" VARCHAR(40),
ADD COLUMN     "previousShiftId" UUID,
ADD COLUMN     "requiresReview" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reviewedAt" TIMESTAMPTZ(6),
ADD COLUMN     "reviewedByMembershipId" UUID;

-- CreateTable
CREATE TABLE "RegisterHandover" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "terminalId" UUID NOT NULL,
    "fromShiftId" UUID NOT NULL,
    "toShiftId" UUID NOT NULL,
    "fromMembershipId" UUID NOT NULL,
    "toMembershipId" UUID NOT NULL,
    "expectedCash" DECIMAL(18,2) NOT NULL,
    "actualCash" DECIMAL(18,2) NOT NULL,
    "variance" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ETB',
    "notes" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegisterHandover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RegisterHandover_businessId_id_key" ON "RegisterHandover"("businessId", "id");

-- CreateIndex
CREATE INDEX "RegisterHandover_businessId_branchId_createdAt_idx" ON "RegisterHandover"("businessId", "branchId", "createdAt");

-- CreateIndex
CREATE INDEX "RegisterHandover_businessId_terminalId_createdAt_idx" ON "RegisterHandover"("businessId", "terminalId", "createdAt");

-- AddForeignKey
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_businessId_reviewedByMembershipId_fkey" FOREIGN KEY ("businessId", "reviewedByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_businessId_previousShiftId_fkey" FOREIGN KEY ("businessId", "previousShiftId") REFERENCES "CashierShift"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_branchId_fkey" FOREIGN KEY ("businessId", "branchId") REFERENCES "Branch"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_branchId_terminalId_fkey" FOREIGN KEY ("businessId", "branchId", "terminalId") REFERENCES "PosTerminal"("businessId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_fromShiftId_fkey" FOREIGN KEY ("businessId", "fromShiftId") REFERENCES "CashierShift"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_toShiftId_fkey" FOREIGN KEY ("businessId", "toShiftId") REFERENCES "CashierShift"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_fromMembershipId_fkey" FOREIGN KEY ("businessId", "fromMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterHandover" ADD CONSTRAINT "RegisterHandover_businessId_toMembershipId_fkey" FOREIGN KEY ("businessId", "toMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Partial unique indexes: at most one OPEN/CLOSING session per register
-- (terminal) and per cashier within a branch. Enforced at the database
-- level so concurrent open attempts cannot create duplicates.
CREATE UNIQUE INDEX "CashierShift_one_open_per_terminal"
    ON "CashierShift"("businessId", "branchId", "terminalId")
    WHERE "status" IN ('OPEN', 'CLOSING');

CREATE UNIQUE INDEX "CashierShift_one_open_per_cashier"
    ON "CashierShift"("businessId", "branchId", "cashierMembershipId")
    WHERE "status" IN ('OPEN', 'CLOSING');
