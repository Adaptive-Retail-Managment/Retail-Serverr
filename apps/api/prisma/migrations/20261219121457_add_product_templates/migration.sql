-- CreateTable
CREATE TABLE "ProductTemplate" (
    "id" UUID NOT NULL,
    "industry" "BusinessType" NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "productType" "ProductType" NOT NULL DEFAULT 'STANDARD',
    "unitCode" VARCHAR(32),
    "categoryKey" VARCHAR(120),
    "attributes" JSONB,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ProductTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductTemplate_industry_isActive_sortOrder_idx" ON "ProductTemplate"("industry", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ProductTemplate_industry_key_key" ON "ProductTemplate"("industry", "key");
