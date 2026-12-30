-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "categoryKey" VARCHAR(120);

-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "brandKey" VARCHAR(80);

-- CreateTable
CREATE TABLE "IndustryCategory" (
    "id" UUID NOT NULL,
    "industry" "BusinessType" NOT NULL,
    "key" VARCHAR(120) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "parentKey" VARCHAR(120),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "IndustryCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IndustryCategory_industry_parentKey_sortOrder_idx" ON "IndustryCategory"("industry", "parentKey", "sortOrder");

-- CreateIndex
CREATE INDEX "IndustryCategory_industry_isActive_idx" ON "IndustryCategory"("industry", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "IndustryCategory_industry_key_key" ON "IndustryCategory"("industry", "key");

-- CreateIndex
CREATE INDEX "Category_businessId_categoryKey_idx" ON "Category"("businessId", "categoryKey");

-- CreateIndex
CREATE INDEX "Brand_businessId_brandKey_idx" ON "Brand"("businessId", "brandKey");
