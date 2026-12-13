ALTER TABLE "ExperienceSelectionRuleSet"
  ADD COLUMN "commissionRankWeightPercent" INTEGER,
  ADD CONSTRAINT "ExperienceSelectionRuleSet_commission_rank_weight_check"
    CHECK ("commissionRankWeightPercent" BETWEEN 0 AND 100);
