-- Registration already accepts an omitted phone number.
ALTER TABLE "User" ALTER COLUMN "phone" DROP NOT NULL;
