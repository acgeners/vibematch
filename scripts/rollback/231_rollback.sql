-- Rollback da migration 231 (avaliação entra inteira + desfazer).
--
-- Devolve o fluxo de revisão: avaliação concluída volta a deixar a obra em `review_pending`.
-- 🔴 NÃO devolve as notas: o que o aceite automático e os "desfazer" gravaram em `category_scores`
-- fica. Faça cópia antes de rodar:
--   \copy (select * from public.category_scores) to 'category_scores-<data>.csv' csv header
-- Avaliações desfeitas voltam a `completed` e perdem quem/quando/por quê (cópia de
-- `ai_evaluations` onde status = 'undone' antes, se o motivo importar).
-- ⚠️ Rode ANTES de voltar o app para código anterior ao PR 3 — o código novo não revisa nada e
-- depende do gatilho para aplicar a avaliação.
BEGIN;
DROP TRIGGER IF EXISTS trg_apply_ai_evaluation_on_complete ON public.ai_evaluations;
DROP FUNCTION IF EXISTS public.apply_ai_evaluation_on_complete();
DROP FUNCTION IF EXISTS public.undo_ai_evaluation(uuid, uuid, text, numeric);
DROP FUNCTION IF EXISTS public.apply_ai_evaluation(uuid, numeric);

-- ⚠️ A desfeita volta a `completed` e, por ser a mais recente, volta a ser a "última avaliação"
-- que a página mostra, embora as notas sejam as da anterior. Confira as obras afetadas depois.
UPDATE public.ai_evaluations SET status = 'completed', undone_at = NULL WHERE status = 'undone';
ALTER TABLE public.ai_evaluations DROP CONSTRAINT IF EXISTS ai_evaluations_desfeita_completa;
ALTER TABLE public.ai_evaluations DROP CONSTRAINT IF EXISTS ai_eval_status_valid;
ALTER TABLE public.ai_evaluations ADD CONSTRAINT ai_eval_status_valid
  CHECK (status IN ('pending', 'processing', 'completed', 'failed'));
ALTER TABLE public.ai_evaluations DROP COLUMN IF EXISTS undone_reason;
ALTER TABLE public.ai_evaluations DROP COLUMN IF EXISTS undone_by;
ALTER TABLE public.ai_evaluations DROP COLUMN IF EXISTS undone_at;

-- As duas funções da 046, como eram.
CREATE OR REPLACE FUNCTION public.enforce_work_ai_eval_pending_reality()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.ai_eval_status = 'pending'
     AND EXISTS (SELECT 1 FROM ai_evaluations ae WHERE ae.work_id = NEW.id AND ae.status = 'completed')
  THEN
    NEW.ai_eval_status := 'review_pending';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_work_review_pending_after_completed_ai_eval()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'completed' THEN
    UPDATE works SET ai_eval_status = 'review_pending'
     WHERE id = NEW.work_id AND ai_eval_status <> 'review_pending';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mark_work_review_pending_after_completed_ai_eval ON public.ai_evaluations;
CREATE TRIGGER trg_mark_work_review_pending_after_completed_ai_eval
  AFTER INSERT OR UPDATE OF status ON public.ai_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.mark_work_review_pending_after_completed_ai_eval();
COMMIT;
