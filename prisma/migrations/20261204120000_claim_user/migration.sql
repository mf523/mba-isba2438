-- Claim.userId: track the creator of user-authored claims (PE review follow-up F3)

ALTER TABLE "Claim" ADD COLUMN "userId" TEXT;

ALTER TABLE "Claim" ADD CONSTRAINT "Claim_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Claim_userId_idx" ON "Claim"("userId");
