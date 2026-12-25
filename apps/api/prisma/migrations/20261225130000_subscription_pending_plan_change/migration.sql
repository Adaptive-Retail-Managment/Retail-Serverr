-- Scheduled plan downgrade: at most one pending plan change per
-- subscription, applied by the lifecycle sweeper at the end of the current
-- paid period. Additive and nullable — no existing rows are affected.
ALTER TABLE "Subscription" ADD COLUMN "pendingPlanId" UUID;
ALTER TABLE "Subscription" ADD COLUMN "pendingPlanEffectiveAt" TIMESTAMPTZ(6);

ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_pendingPlanId_fkey"
  FOREIGN KEY ("pendingPlanId") REFERENCES "Plan"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Subscription_pendingPlanEffectiveAt_idx" ON "Subscription"("pendingPlanEffectiveAt");
