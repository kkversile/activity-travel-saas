ALTER TABLE "ExperienceSelectionRuleSet" ADD COLUMN "pendingReviewId" TEXT;

CREATE UNIQUE INDEX "ExperienceSelectionRuleSet_pendingReviewId_key" ON "ExperienceSelectionRuleSet"("pendingReviewId");
