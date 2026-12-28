-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('RENT', 'ELECTRICITY', 'WATER', 'INTERNET', 'TRANSPORTATION', 'MARKETING', 'PACKAGING', 'MAINTENANCE', 'OFFICE_SUPPLIES', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('ACTIVE', 'VOIDED');

-- CreateEnum
CREATE TYPE "SalaryPeriodType" AS ENUM ('MONTHLY', 'DAILY');

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "salaryAmount" DECIMAL(18,2),
ADD COLUMN     "salaryType" "SalaryPeriodType";

-- AlterTable
ALTER TABLE "StockBalance" ADD COLUMN     "averageUnitCost" DECIMAL(18,4);

-- AlterTable
ALTER TABLE "SupplierPayment" ADD COLUMN     "purchaseOrderId" UUID;

-- CreateTable
CREATE TABLE "Expense" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "branchId" UUID,
    "title" VARCHAR(200) NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ETB',
    "expenseDate" DATE NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'CASH',
    "description" TEXT,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'ACTIVE',
    "recordedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryRecord" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "periodType" "SalaryPeriodType" NOT NULL,
    "periodKey" VARCHAR(20) NOT NULL,
    "amountDue" DECIMAL(18,2) NOT NULL,
    "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ETB',
    "createdByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SalaryRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryPayment" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "salaryRecordId" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "paidAt" TIMESTAMPTZ(6) NOT NULL,
    "method" "PaymentMethod" NOT NULL DEFAULT 'CASH',
    "reference" VARCHAR(120),
    "notes" TEXT,
    "recordedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Expense_businessId_expenseDate_idx" ON "Expense"("businessId", "expenseDate");

-- CreateIndex
CREATE INDEX "Expense_businessId_branchId_expenseDate_idx" ON "Expense"("businessId", "branchId", "expenseDate");

-- CreateIndex
CREATE INDEX "Expense_businessId_category_idx" ON "Expense"("businessId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "Expense_businessId_id_key" ON "Expense"("businessId", "id");

-- CreateIndex
CREATE INDEX "SalaryRecord_businessId_periodKey_idx" ON "SalaryRecord"("businessId", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryRecord_businessId_employeeId_periodKey_key" ON "SalaryRecord"("businessId", "employeeId", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryRecord_businessId_id_key" ON "SalaryRecord"("businessId", "id");

-- CreateIndex
CREATE INDEX "SalaryPayment_businessId_salaryRecordId_idx" ON "SalaryPayment"("businessId", "salaryRecordId");

-- CreateIndex
CREATE INDEX "SalaryPayment_businessId_paidAt_idx" ON "SalaryPayment"("businessId", "paidAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryPayment_businessId_id_key" ON "SalaryPayment"("businessId", "id");

-- CreateIndex
CREATE INDEX "SupplierPayment_businessId_purchaseOrderId_idx" ON "SupplierPayment"("businessId", "purchaseOrderId");

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_businessId_purchaseOrderId_fkey" FOREIGN KEY ("businessId", "purchaseOrderId") REFERENCES "PurchaseOrder"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_businessId_branchId_fkey" FOREIGN KEY ("businessId", "branchId") REFERENCES "Branch"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_businessId_recordedByMembershipId_fkey" FOREIGN KEY ("businessId", "recordedByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryRecord" ADD CONSTRAINT "SalaryRecord_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryRecord" ADD CONSTRAINT "SalaryRecord_businessId_employeeId_fkey" FOREIGN KEY ("businessId", "employeeId") REFERENCES "Employee"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryRecord" ADD CONSTRAINT "SalaryRecord_businessId_createdByMembershipId_fkey" FOREIGN KEY ("businessId", "createdByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_businessId_salaryRecordId_fkey" FOREIGN KEY ("businessId", "salaryRecordId") REFERENCES "SalaryRecord"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_businessId_recordedByMembershipId_fkey" FOREIGN KEY ("businessId", "recordedByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
