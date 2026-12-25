-- P7A: link a User to a platform-level Role (businessId IS NULL system role,
-- e.g. PLATFORM_OWNER). Nullable and additive: existing users are unaffected.
ALTER TABLE "User" ADD COLUMN "platformRoleId" UUID;
ALTER TABLE "User" ADD COLUMN "platformRoleGrantedAt" TIMESTAMPTZ(6);
ALTER TABLE "User" ADD COLUMN "platformRoleGrantedById" UUID;

ALTER TABLE "User" ADD CONSTRAINT "User_platformRoleId_fkey"
  FOREIGN KEY ("platformRoleId") REFERENCES "Role"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_platformRoleGrantedById_fkey"
  FOREIGN KEY ("platformRoleGrantedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "User_platformRoleId_idx" ON "User"("platformRoleId");
