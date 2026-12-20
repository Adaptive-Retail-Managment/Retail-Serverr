-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "productTypeKey" VARCHAR(80);

-- AlterTable
ALTER TABLE "ProductTemplate" ADD COLUMN     "typeKey" VARCHAR(80);

-- CreateTable
CREATE TABLE "IndustryProductType" (
    "id" UUID NOT NULL,
    "industry" "BusinessType" NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "IndustryProductType_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IndustryProductType_industry_isActive_sortOrder_idx" ON "IndustryProductType"("industry", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "IndustryProductType_industry_key_key" ON "IndustryProductType"("industry", "key");
