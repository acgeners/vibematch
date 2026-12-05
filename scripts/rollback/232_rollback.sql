-- Rollback da migration 232 (quantas reviews úteis cada avaliação leu).
-- Só tira a coluna derivada e o gatilho: o número se recalcula do `raw_response` a qualquer hora.
-- ⚠️ Rode ANTES de voltar o app para código anterior ao PR 3b (o código lê a coluna).
BEGIN;
DROP TRIGGER IF EXISTS trg_ai_evaluations_reviews_lidas ON public.ai_evaluations;
DROP FUNCTION IF EXISTS public.set_useful_reviews_read();
DROP FUNCTION IF EXISTS public.count_useful_reviews_read(jsonb);
ALTER TABLE public.ai_evaluations DROP COLUMN IF EXISTS useful_reviews_read;
COMMIT;
