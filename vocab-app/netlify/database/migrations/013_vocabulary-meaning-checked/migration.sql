-- 1 once a word's Arabic meanings (general + in the learner's sentence) were checked by the careful meaning check:
-- it is never checked again.
ALTER TABLE vocabulary ADD COLUMN IF NOT EXISTS meaning_checked INTEGER NOT NULL DEFAULT 0;
