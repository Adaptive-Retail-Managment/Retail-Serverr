-- Multi-business discount audit trail: stores the server-computed price
-- breakdown (list amount, discount percent/amount, eligible portfolio size)
-- for each payment attempt. Nullable and additive — existing rows and the
-- charged `amount` semantics are unchanged.
ALTER TABLE "PaymentAttempt" ADD COLUMN "pricingBreakdown" JSONB;
