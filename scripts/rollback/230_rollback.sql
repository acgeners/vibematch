-- Rollback da migration 230 (correção de nota pela curadoria).
--
-- 🔴 Perde os MOTIVOS e o histórico de correções. Faça cópia antes:
--   \copy (select * from public.criterion_corrections) to 'criterion_corrections-<data>.csv' csv header
-- As notas ficam com o valor corrigido e voltam a `ai_edited` (o crédito "Ajustada por você" da
-- página continua aparecendo). Correções já retiradas não deixam rastro na nota.
BEGIN;
DROP TRIGGER IF EXISTS trg_criterion_corrections_aplica ON public.criterion_corrections;
DROP TRIGGER IF EXISTS trg_criterion_corrections_imutavel ON public.criterion_corrections;
DROP TRIGGER IF EXISTS trg_category_scores_correcao ON public.category_scores;

UPDATE public.category_scores SET source = 'ai_edited' WHERE source = 'curator_corrected';

ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_source_valid;
ALTER TABLE public.category_scores ADD CONSTRAINT category_scores_source_valid
  CHECK (source = ANY (ARRAY[
    'manual'::text, 'imported'::text, 'ai_accepted'::text, 'ai_edited'::text,
    'ai_calibrated'::text, 'legacy_split_copy'::text
  ]));

DROP FUNCTION IF EXISTS public.apply_criterion_correction();
DROP FUNCTION IF EXISTS public.guard_criterion_correction_update();
DROP FUNCTION IF EXISTS public.enforce_criterion_correction();
DROP TABLE IF EXISTS public.criterion_corrections;
COMMIT;
