-- ============================================================
-- 232 - Quantas reviews úteis cada avaliação de IA leu
--
-- PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 3b. A avaliação entra inteira desde a 231, e a trava é
-- desfazer. Para a curadoria saber QUANDO olhar, dois dos três sinais informativos dependem de
-- quantas reviews úteis a avaliação leu: "leu menos de 4" e "leu bem menos que a anterior".
--
-- O número existe dentro de `raw_response.evaluationContext.sourcedReviews`, mas ler o
-- `raw_response` de toda avaliação a cada carga da fila custaria o texto de todas as reviews em
-- tráfego. Então ele vira coluna, gravada por gatilho sempre que o `raw_response` é gravado.
--
-- "Útil" = texto com 40+ caracteres depois do trim: a mesma régua de `isUsefulReviewText`
-- (`MIN_USEFUL_REVIEW_LENGTH`, lib/reviews/useful-review.ts). Um teste confere que os dois 40 batem.
-- Sem `evaluationContext` gravado (avaliação antiga ou `raw_response` descartado), fica NULL: não
-- sabemos, e o sinal não acende.
--
-- O preenchimento das avaliações antigas desliga o `trg_ai_evaluations_updated_at` durante o
-- UPDATE: sem isso, as ~2.800 avaliações ganhariam `updated_at` de hoje.
-- Idempotente. Rollback: scripts/rollback/232_rollback.sql.
-- ============================================================

ALTER TABLE public.ai_evaluations ADD COLUMN IF NOT EXISTS useful_reviews_read integer;

COMMENT ON COLUMN public.ai_evaluations.useful_reviews_read IS
  'Reviews úteis (40+ caracteres) que entraram no prompt desta avaliação. NULL = o contexto não foi gravado. Gatilho trg_ai_evaluations_reviews_lidas (migration 232).';

CREATE OR REPLACE FUNCTION public.count_useful_reviews_read(p_raw jsonb)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_raw IS NULL OR jsonb_typeof(p_raw -> 'evaluationContext') IS DISTINCT FROM 'object' THEN NULL
    WHEN jsonb_typeof(p_raw -> 'evaluationContext' -> 'sourcedReviews') IS DISTINCT FROM 'array' THEN 0
    ELSE (SELECT count(*)::integer
            FROM jsonb_array_elements(p_raw -> 'evaluationContext' -> 'sourcedReviews') r
           WHERE length(btrim(coalesce(r ->> 'text', ''))) >= 40)
  END
$$;

CREATE OR REPLACE FUNCTION public.set_useful_reviews_read()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.useful_reviews_read := public.count_useful_reviews_read(NEW.raw_response);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_ai_evaluations_reviews_lidas ON public.ai_evaluations;
CREATE TRIGGER trg_ai_evaluations_reviews_lidas
  BEFORE INSERT OR UPDATE OF raw_response ON public.ai_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.set_useful_reviews_read();

-- Preenchimento das avaliações já gravadas, sem mexer no `updated_at` delas.
ALTER TABLE public.ai_evaluations DISABLE TRIGGER trg_ai_evaluations_updated_at;
UPDATE public.ai_evaluations
   SET useful_reviews_read = public.count_useful_reviews_read(raw_response)
 WHERE useful_reviews_read IS DISTINCT FROM public.count_useful_reviews_read(raw_response);
ALTER TABLE public.ai_evaluations ENABLE TRIGGER trg_ai_evaluations_updated_at;

-- Conferência: toda avaliação com contexto tem a contagem, e nenhuma sem contexto inventa uma.
DO $$
DECLARE
  sem_contagem int;
  inventada int;
BEGIN
  SELECT count(*) INTO sem_contagem FROM public.ai_evaluations
   WHERE jsonb_typeof(raw_response -> 'evaluationContext') = 'object' AND useful_reviews_read IS NULL;
  SELECT count(*) INTO inventada FROM public.ai_evaluations
   WHERE jsonb_typeof(raw_response -> 'evaluationContext') IS DISTINCT FROM 'object' AND useful_reviews_read IS NOT NULL;
  IF sem_contagem > 0 OR inventada > 0 THEN
    RAISE EXCEPTION 'migration 232: % avaliação(ões) com contexto sem contagem, % sem contexto com contagem',
      sem_contagem, inventada;
  END IF;
END $$;
