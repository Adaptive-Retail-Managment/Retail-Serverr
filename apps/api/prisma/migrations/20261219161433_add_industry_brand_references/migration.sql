-- CreateTable
CREATE TABLE "IndustryBrandReference" (
    "id" UUID NOT NULL,
    "industry" "BusinessType" NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "normalizedName" VARCHAR(160) NOT NULL,
    "countryOfOrigin" VARCHAR(80),
    "categoryKey" VARCHAR(120),
    "isPopular" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "IndustryBrandReference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IndustryBrandReference_industry_isActive_isPopular_name_idx" ON "IndustryBrandReference"("industry", "isActive", "isPopular", "name");

-- CreateIndex
CREATE UNIQUE INDEX "IndustryBrandReference_industry_key_key" ON "IndustryBrandReference"("industry", "key");

-- CreateIndex
CREATE UNIQUE INDEX "IndustryBrandReference_industry_normalizedName_key" ON "IndustryBrandReference"("industry", "normalizedName");
