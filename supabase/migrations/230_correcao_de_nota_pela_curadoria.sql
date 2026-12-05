-- ============================================================
-- 230 - Correção de nota da IA pela curadoria
--
-- PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 1. Até aqui a curadoria não tinha como dizer "a IA
-- errou neste critério, o certo é X": a revisão só deixava ficar com a nota anterior, e isso
-- misturava avaliações na mesma obra sem registrar por quê.
--
-- 1. `criterion_corrections`: uma correção por (obra, critério) ativa, com MOTIVO obrigatório,
--    a avaliação em vigor e a sugestão da IA no momento. Nunca se apaga: retira-se. O histórico
--    é o registro dos erros da IA que a revisão do prompt usa.
-- 2. `category_scores.source` ganha `curator_corrected` (lista fechada desde a 048; a última
--    versão era a da 197).
-- 3. Barreira no banco (`trg_category_scores_correcao`): TODA escrita em `category_scores`
--    respeita a correção ativa. Aceitar avaliação, "Gerar tudo", formulário, scripts: quem
--    escrever outra nota naquele critério tem o valor trocado pelo da correção. É o banco, e não
--    cada escritor, porque escritor que esquece é o modo de falha desta base. E `curator_corrected`
--    sem correção ativa é recusado: a origem nunca afirma uma correção que não existe.
-- 4. A correção reflete na nota (`trg_criterion_corrections_aplica`): criar grava a nota; retirar
--    devolve a nota que o APP calculou (`retired_to_score`). O banco não calcula esse valor porque a
--    sugestão gravada em `ai_evaluation_scores` já passou pelo limite de `adult_content` que valia
--    na AVALIAÇÃO, e o limite muda depois (tag reclassificada); o limite de hoje mora no código.
--    (Corrigido em 05/12: a 1ª versão deste comentário dizia "antes do limite", e estava errada.)
-- 5. Passivo: as notas `ai_edited` (76 na nuvem em 05/12/2026, todas diferentes da sugestão da
--    IA, todas com avaliação) viram correções ativas de origem `revisao_antiga`. As `manual`
--    (46 em obras sem avaliação em vigor) ficam como estão: não há nota da IA a corrigir, e o
--    formulário é o único jeito de dar nota a essas obras.
--
-- Idempotente: IF NOT EXISTS, CREATE OR REPLACE, e o passivo só pega `ai_edited` que restar.
-- ⚠️ Ordem de deploy: o código que conhece `curator_corrected` (mesmo PR) sobe ANTES desta
-- migration. Com o código antigo, as 76 perdem o crédito "Ajustada por você" na página.
--
-- Rollback: scripts/rollback/230_rollback.sql (as notas ficam com o valor corrigido e voltam a
-- `ai_edited`; os motivos e o histórico se perdem: faça cópia antes).
-- ============================================================

-- ── 1. A tabela ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.criterion_corrections (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_id            uuid NOT NULL REFERENCES public.works(id) ON DELETE CASCADE,
  criterion_slug     text NOT NULL REFERENCES public.criteria(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
  score              numeric NOT NULL,
  reason             text NOT NULL,
  origin             text NOT NULL DEFAULT 'curadoria',
  ai_evaluation_id   uuid REFERENCES public.ai_evaluations(id) ON DELETE SET NULL,
  ai_suggested_score numeric,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  retired_at         timestamptz,
  retired_by         uuid,
  retired_reason     text,
  retired_to_score   numeric,
  CONSTRAINT criterion_corrections_nota_na_grade
    CHECK (score >= 0 AND score <= 10 AND score * 2 = round(score * 2)),
  CONSTRAINT criterion_corrections_motivo_e_frase
    CHECK (length(btrim(reason)) >= 10),
  CONSTRAINT criterion_corrections_origem_valida
    CHECK (origin IN ('curadoria', 'revisao_antiga')),
  CONSTRAINT criterion_corrections_retirada_completa
    CHECK (
      (retired_at IS NULL AND retired_by IS NULL AND retired_reason IS NULL AND retired_to_score IS NULL)
      OR (retired_at IS NOT NULL AND retired_to_score IS NOT NULL)
    ),
  CONSTRAINT criterion_corrections_volta_na_grade
    CHECK (retired_to_score IS NULL
      OR (retired_to_score >= 0 AND retired_to_score <= 10 AND retired_to_score * 2 = round(retired_to_score * 2)))
);

CREATE UNIQUE INDEX IF NOT EXISTS criterion_corrections_uma_ativa
  ON public.criterion_corrections (work_id, criterion_slug)
  WHERE retired_at IS NULL;

-- Catálogo: só a service role lê e escreve (sem política, como `category_scores`).
ALTER TABLE public.criterion_corrections ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.criterion_corrections IS
  'Correção de nota da IA pela curadoria (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md). Uma ativa por (obra, critério); nunca se apaga, retira-se. A ativa vence toda escrita em category_scores (trg_category_scores_correcao).';
COMMENT ON COLUMN public.criterion_corrections.reason IS
  'Fato sobre a obra que a IA leu errado, nunca gosto (gosto vai pela avaliação pós-leitura).';
COMMENT ON COLUMN public.criterion_corrections.origin IS
  'curadoria: corrigida pela tela, com motivo. revisao_antiga: nota mantida na revisão antiga (ai_edited), migrada pela 230 sem motivo próprio.';
COMMENT ON COLUMN public.criterion_corrections.ai_suggested_score IS
  'O que a IA sugeriu na avaliação em vigor quando a correção foi feita (já com o limite de adult_content daquela avaliação).';
COMMENT ON COLUMN public.criterion_corrections.retired_to_score IS
  'A nota que volta a valer ao retirar: a da IA depois dos limites, calculada pelo app.';

-- ── 2. A origem nova na lista fechada ───────────────────────────────────────────────────────
ALTER TABLE public.category_scores DROP CONSTRAINT IF EXISTS category_scores_source_valid;
ALTER TABLE public.category_scores ADD CONSTRAINT category_scores_source_valid
  CHECK (source = ANY (ARRAY[
    'manual'::text, 'imported'::text, 'ai_accepted'::text, 'ai_edited'::text,
    'ai_calibrated'::text, 'legacy_split_copy'::text, 'curator_corrected'::text
  ]));

-- ── 3. A barreira: a correção ativa vence toda escrita em category_scores ───────────────────
-- SECURITY DEFINER: a função tem de ENXERGAR a correção mesmo se um dia um cliente com RLS
-- escrever aqui; sem isso a proteção falharia calada.
CREATE OR REPLACE FUNCTION public.enforce_criterion_correction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  corrigida numeric;
BEGIN
  SELECT c.score INTO corrigida
    FROM public.criterion_corrections c
   WHERE c.work_id = NEW.work_id
     AND c.criterion_slug = NEW.criterion_slug
     AND c.retired_at IS NULL;

  IF FOUND THEN
    NEW.score := corrigida;
    NEW.source := 'curator_corrected';
    RETURN NEW;
  END IF;

  IF NEW.source = 'curator_corrected' THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = format(
        'category_scores: origem curator_corrected sem correção ativa (obra %s, critério %s). Crie a correção em criterion_corrections.',
        NEW.work_id, NEW.criterion_slug);
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_category_scores_correcao ON public.category_scores;
CREATE TRIGGER trg_category_scores_correcao
  BEFORE INSERT OR UPDATE ON public.category_scores
  FOR EACH ROW EXECUTE FUNCTION public.enforce_criterion_correction();

-- ── 4. A correção é imutável, exceto a retirada (uma vez) ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_criterion_correction_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- O ON DELETE SET NULL de quando a avaliação é apagada (ex.: junto com a obra) passa sempre,
  -- inclusive em correção retirada: sem isto, apagar a obra ou a avaliação falharia aqui.
  IF OLD.ai_evaluation_id IS NOT NULL AND NEW.ai_evaluation_id IS NULL
     AND ROW(NEW.work_id, NEW.criterion_slug, NEW.score, NEW.reason, NEW.origin, NEW.ai_suggested_score,
             NEW.created_by, NEW.created_at, NEW.retired_at, NEW.retired_by, NEW.retired_reason, NEW.retired_to_score)
         IS NOT DISTINCT FROM
         ROW(OLD.work_id, OLD.criterion_slug, OLD.score, OLD.reason, OLD.origin, OLD.ai_suggested_score,
             OLD.created_by, OLD.created_at, OLD.retired_at, OLD.retired_by, OLD.retired_reason, OLD.retired_to_score)
  THEN
    RETURN NEW;
  END IF;
  IF OLD.retired_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'criterion_corrections: correção retirada não muda. Para corrigir de novo, crie outra.';
  END IF;
  IF NEW.work_id IS DISTINCT FROM OLD.work_id
     OR NEW.criterion_slug IS DISTINCT FROM OLD.criterion_slug
     OR NEW.score IS DISTINCT FROM OLD.score
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.ai_evaluation_id IS DISTINCT FROM OLD.ai_evaluation_id
     OR NEW.ai_suggested_score IS DISTINCT FROM OLD.ai_suggested_score
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'criterion_corrections: só a retirada muda uma correção. Para outro valor ou motivo, retire e crie outra.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_criterion_corrections_imutavel ON public.criterion_corrections;
CREATE TRIGGER trg_criterion_corrections_imutavel
  BEFORE UPDATE ON public.criterion_corrections
  FOR EACH ROW EXECUTE FUNCTION public.guard_criterion_correction_update();

-- ── 5. Criar grava a nota; retirar devolve a nota calculada pelo app ────────────────────────
CREATE OR REPLACE FUNCTION public.apply_criterion_correction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.retired_at IS NULL THEN
      -- O valor sai da correção pela barreira (seção 3); o upsert só garante que a linha exista.
      INSERT INTO public.category_scores (work_id, criterion_slug, score, source, ai_evaluation_id)
      VALUES (NEW.work_id, NEW.criterion_slug, NEW.score, 'curator_corrected', NEW.ai_evaluation_id)
      ON CONFLICT (work_id, criterion_slug)
        DO UPDATE SET score = EXCLUDED.score, source = EXCLUDED.source;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL THEN
    UPDATE public.category_scores
       SET score = NEW.retired_to_score, source = 'ai_accepted'
     WHERE work_id = NEW.work_id AND criterion_slug = NEW.criterion_slug;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_criterion_corrections_aplica ON public.criterion_corrections;
CREATE TRIGGER trg_criterion_corrections_aplica
  AFTER INSERT OR UPDATE ON public.criterion_corrections
  FOR EACH ROW EXECUTE FUNCTION public.apply_criterion_correction();

-- ── 6. Passivo: as notas mantidas na revisão antiga viram correções ─────────────────────────
-- `created_at` = quando a nota foi gravada (o AFTER trigger só roda no fim do comando, depois de
-- o SELECT ter lido o `updated_at` original).
INSERT INTO public.criterion_corrections
  (work_id, criterion_slug, score, reason, origin, ai_evaluation_id, ai_suggested_score, created_at)
SELECT cs.work_id, cs.criterion_slug, cs.score,
       'Nota mantida na revisão antiga, antes de o motivo ser obrigatório.',
       'revisao_antiga', cs.ai_evaluation_id, aes.suggested_score, cs.updated_at
  FROM public.category_scores cs
  LEFT JOIN public.ai_evaluation_scores aes
    ON aes.ai_evaluation_id = cs.ai_evaluation_id AND aes.criterion_slug = cs.criterion_slug
 WHERE cs.source = 'ai_edited'
   AND NOT EXISTS (
     SELECT 1 FROM public.criterion_corrections c
      WHERE c.work_id = cs.work_id AND c.criterion_slug = cs.criterion_slug AND c.retired_at IS NULL
   );

-- ── 7. Conferência: nota e correção nunca discordam ─────────────────────────────────────────
DO $$
DECLARE
  sem_correcao int;
  valor_diferente int;
  editada_restante int;
BEGIN
  SELECT count(*) INTO sem_correcao
    FROM public.category_scores cs
   WHERE cs.source = 'curator_corrected'
     AND NOT EXISTS (SELECT 1 FROM public.criterion_corrections c
                      WHERE c.work_id = cs.work_id AND c.criterion_slug = cs.criterion_slug
                        AND c.retired_at IS NULL);
  SELECT count(*) INTO valor_diferente
    FROM public.criterion_corrections c
    JOIN public.category_scores cs ON cs.work_id = c.work_id AND cs.criterion_slug = c.criterion_slug
   WHERE c.retired_at IS NULL AND (cs.score <> c.score OR cs.source <> 'curator_corrected');
  SELECT count(*) INTO editada_restante FROM public.category_scores WHERE source = 'ai_edited';

  IF sem_correcao > 0 OR valor_diferente > 0 OR editada_restante > 0 THEN
    RAISE EXCEPTION 'migration 230: nota e correção discordam (sem correção %, valor diferente %, ai_edited restante %)',
      sem_correcao, valor_diferente, editada_restante;
  END IF;
END $$;
