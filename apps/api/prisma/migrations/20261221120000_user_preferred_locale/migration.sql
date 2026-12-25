-- P10: per-user UI language preference (six supported locales).
ALTER TABLE "User" ADD COLUMN "preferredLocale" VARCHAR(10) NOT NULL DEFAULT 'en';
