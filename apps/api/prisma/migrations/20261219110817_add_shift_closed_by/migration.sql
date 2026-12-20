-- AlterTable
ALTER TABLE "CashierShift" ADD COLUMN     "closedByMembershipId" UUID;

-- AddForeignKey
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_businessId_closedByMembershipId_fkey" FOREIGN KEY ("businessId", "closedByMembershipId") REFERENCES "Membership"("businessId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
