-- ============================================================
-- 231 - Avaliação de IA entra inteira, e "Desfazer esta avaliação"
--
-- PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 3. Decidido pela curadora em 05/12/2026: a avaliação
-- deixa de esperar revisão por critério ("antiga ou nova"). Ao concluir, ela vale inteira; a trava
-- contra avaliação quebrada passa a ser DESFAZER, que volta à avaliação anterior inteira.
--
-- 1. `apply_ai_evaluation(eval, adult_content)`: grava as notas da avaliação em `category_scores`
--    como `ai_accepted`. Não toca critério com nota `manual` (as 46 que a 230 deixou de fora: o
--    formulário é o único jeito de dar nota a essas obras). Critério com correção da curadoria
--    segue a barreira da 230 (`trg_category_scores_correcao`): a correção vence.
-- 2. Gatilho `trg_apply_ai_evaluation_on_complete`: a avaliação que passa a `completed` é aplicada
--    na mesma transação. Substitui `trg_mark_work_review_pending_after_completed_ai_eval` (046), que
--    a deixava esperando revisão. Vale para todo caminho (botão, fila, "Gerar tudo", chat, scripts).
--    INSERT já `completed` (cadastro de obra) não aplica: lá quem grava as notas é o cadastro.
-- 3. `review_pending` deixa de existir na prática: `enforce_work_ai_eval_pending_reality` troca
--    `review_pending` por `done` (inclusive se um checkout antigo escrever) e `pending` com avaliação
--    concluída por `done`.
-- 4. `ai_evaluations.status` ganha `undone`, com quem/quando/por quê. `undo_ai_evaluation` desfaz a
--    avaliação EM VIGOR (a concluída mais recente): volta às notas da anterior, inteiras, e tira as
--    que só a desfeita tinha. Se a anterior é de antes da v32, Fantasia e Nobreza voltam a ser a
--    cópia do critério misto (o seed da 197). Sem anterior, a obra fica sem notas da IA (cópias
--    inclusive) e volta a `pending`.
--    Correção da curadoria e nota manual ficam. O `adult_content` da anterior vem calculado pelo
--    APP (o limite de hoje mora no código; a sugestão gravada tem o limite da época).
-- 5. Passivo: as obras em `review_pending` (9 na nuvem em 05/12/2026) recebem a avaliação que
--    esperava revisão. Decisão da curadora: aceitar as 9 no deploy.
--
-- As duas funções só rodam pela service role (EXECUTE revogado de anon/authenticated): são
-- SECURITY DEFINER e o PostgREST as exporia como RPC.
--
-- ⚠️ Ordem de deploy: esta migration sobe ANTES do código. Com o código antigo no ar, a avaliação
-- concluída já entra pelo gatilho; a revisão antiga só mostra notas que já valem.
-- Rollback: scripts/rollback/231_rollback.sql (faça cópia de `category_scores` antes).
-- ============================================================

-- ── 1. O estado "desfeita" ──────────────────────────────────────────────────────────────────
ALTER TABLE public.ai_evaluations ADD COLUMN IF NOT EXISTS undone_at timestamptz;
ALTER TABLE public.ai_evaluations ADD COLUMN IF NOT EXISTS undone_by uuid;
ALTER TABLE public.ai_evaluations ADD COLUMN IF NOT EXISTS undone_reason text;

ALTER TABLE public.ai_evaluations DROP CONSTRAINT IF EXISTS ai_eval_status_valid;
ALTER TABLE public.ai_evaluations ADD CONSTRAINT ai_eval_status_valid
  CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'undone'));

ALTER TABLE public.ai_evaluations DROP CONSTRAINT IF EXISTS ai_evaluations_desfeita_completa;
ALTER TABLE public.ai_evaluations ADD CONSTRAINT ai_evaluations_desfeita_completa
  CHECK ((status = 'undone') = (undone_at IS NOT NULL));

COMMENT ON COLUMN public.ai_evaluations.undone_at IS
  'Quando a curadoria desfez esta avaliação (status undone). As notas voltaram às da avaliação anterior.';
COMMENT ON COLUMN public.ai_evaluations.undone_reason IS
  'Por que foi desfeita (opcional): fonte fora do ar, reviews de outra obra… Serve para medir a IA.';

-- ── 2. Aplicar uma avaliação ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.apply_ai_evaluation(p_eval uuid, p_adult_content numeric DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_work   uuid;
  v_status text;
  v_count  integer;
BEGIN
  SELECT work_id, status INTO v_work, v_status FROM public.ai_evaluations WHERE id = p_eval FOR UPDATE;
  IF v_work IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('apply_ai_evaluation: avaliação %s não existe', p_eval);
  END IF;
  IF v_status <> 'completed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('apply_ai_evaluation: só avaliação concluída se aplica (%s está %s)', p_eval, v_status);
  END IF;

  -- A auditoria aposentada deixou notas `ai_calibrated`; a avaliação nova as sobrescreve, e o
  -- histórico dela passa a dizer isso (era o `markCalibrationOverwritten` do app).
  UPDATE public.score_calibration_suggestions s
     SET status = 'superseded', reviewed_at = now()
   WHERE s.work_id = v_work
     AND s.status IN ('auto_applied', 'accepted', 'edited')
     AND s.criterion_slug IN (
       SELECT cs.criterion_slug
         FROM public.category_scores cs
         JOIN public.ai_evaluation_scores es
           ON es.ai_evaluation_id = p_eval AND es.criterion_slug = cs.criterion_slug
        WHERE cs.work_id = v_work AND cs.source = 'ai_calibrated' AND es.suggested_score IS NOT NULL);

  -- Nota manual não é sobrescrita (o WHERE do DO UPDATE repete a regra contra corrida).
  -- Correção ativa: a barreira da 230 troca valor e origem.
  INSERT INTO public.category_scores (work_id, criterion_slug, score, source, ai_evaluation_id)
  SELECT v_work, es.criterion_slug,
         CASE WHEN es.criterion_slug = 'adult_content' AND p_adult_content IS NOT NULL
              THEN p_adult_content ELSE es.suggested_score END,
         'ai_accepted', p_eval
    FROM public.ai_evaluation_scores es
   WHERE es.ai_evaluation_id = p_eval
     AND es.suggested_score IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.category_scores m
                      WHERE m.work_id = v_work AND m.criterion_slug = es.criterion_slug AND m.source = 'manual')
  ON CONFLICT (work_id, criterion_slug) DO UPDATE
     SET score = EXCLUDED.score, source = EXCLUDED.source, ai_evaluation_id = EXCLUDED.ai_evaluation_id
   WHERE public.category_scores.source <> 'manual';
  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE public.ai_evaluation_scores es
     SET accepted_score = CASE WHEN es.criterion_slug = 'adult_content' AND p_adult_content IS NOT NULL
                               THEN p_adult_content ELSE es.suggested_score END,
         was_accepted = true,
         was_edited = false
   WHERE es.ai_evaluation_id = p_eval
     AND es.suggested_score IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.category_scores m
                      WHERE m.work_id = v_work AND m.criterion_slug = es.criterion_slug AND m.source = 'manual');

  UPDATE public.works SET ai_eval_status = 'done' WHERE id = v_work AND ai_eval_status <> 'done';
  RETURN v_count;
END $$;

COMMENT ON FUNCTION public.apply_ai_evaluation(uuid, numeric) IS
  'Grava as notas da avaliação concluída em category_scores (ai_accepted), sem tocar nota manual; correção ativa vence pela barreira da 230. p_adult_content substitui a sugestão de adult_content (desfazer: limite de hoje, calculado pelo app).';

-- ── 3. Ao concluir, aplica ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.apply_ai_evaluation_on_complete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    PERFORM public.apply_ai_evaluation(NEW.id);
    -- Avaliação fresca: em dia com as reviews de agora (migration 120). Só aqui, não no desfazer.
    UPDATE public.works SET ai_eval_reviews_stale = false WHERE id = NEW.work_id AND ai_eval_reviews_stale;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_mark_work_review_pending_after_completed_ai_eval ON public.ai_evaluations;
DROP FUNCTION IF EXISTS public.mark_work_review_pending_after_completed_ai_eval();

DROP TRIGGER IF EXISTS trg_apply_ai_evaluation_on_complete ON public.ai_evaluations;
CREATE TRIGGER trg_apply_ai_evaluation_on_complete
  AFTER UPDATE OF status ON public.ai_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.apply_ai_evaluation_on_complete();

-- ── 4. `review_pending` não volta ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_work_ai_eval_pending_reality()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Não existe mais revisão esperando: a avaliação concluída já vale. Um checkout antigo que
  -- escreva `review_pending` cai aqui.
  IF NEW.ai_eval_status = 'review_pending' THEN
    NEW.ai_eval_status := 'done';
  END IF;

  IF NEW.ai_eval_status = 'pending'
     AND EXISTS (SELECT 1 FROM public.ai_evaluations ae WHERE ae.work_id = NEW.id AND ae.status = 'completed')
  THEN
    NEW.ai_eval_status := 'done';
  END IF;

  RETURN NEW;
END;
$$;

-- ── 5. Desfazer a avaliação em vigor ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.undo_ai_evaluation(
  p_eval uuid, p_by uuid, p_reason text DEFAULT NULL, p_adult_content numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_work    uuid;
  v_status  text;
  v_created timestamptz;
  v_prev    uuid;
  v_removed integer := 0;
BEGIN
  SELECT work_id, status, created_at INTO v_work, v_status, v_created
    FROM public.ai_evaluations WHERE id = p_eval FOR UPDATE;
  IF v_work IS NULL OR v_status <> 'completed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'undo_ai_evaluation: só uma avaliação concluída pode ser desfeita.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ai_evaluations ae
              WHERE ae.work_id = v_work AND ae.status = 'completed' AND ae.id <> p_eval
                AND (ae.created_at, ae.id) > (v_created, p_eval)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'undo_ai_evaluation: só a avaliação em vigor (a concluída mais recente) pode ser desfeita.';
  END IF;

  UPDATE public.ai_evaluations
     SET status = 'undone', undone_at = now(), undone_by = p_by,
         undone_reason = nullif(btrim(p_reason), '')
   WHERE id = p_eval;

  SELECT ae.id INTO v_prev
    FROM public.ai_evaluations ae
   WHERE ae.work_id = v_work AND ae.status = 'completed'
   ORDER BY ae.created_at DESC, ae.id DESC
   LIMIT 1;

  IF v_prev IS NOT NULL THEN
    PERFORM public.apply_ai_evaluation(v_prev, p_adult_content);
  END IF;

  -- O que só a desfeita deu (critério que a anterior não tinha, ou obra sem anterior) sai.
  -- Correção (curator_corrected) e nota manual ficam.
  DELETE FROM public.category_scores
   WHERE work_id = v_work AND ai_evaluation_id = p_eval AND source = 'ai_accepted';
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  IF v_prev IS NULL THEN
    -- Sem avaliação nenhuma, a cópia de Fantasia/Nobreza (197) também não tem de onde vir.
    DELETE FROM public.category_scores WHERE work_id = v_work AND source = 'legacy_split_copy';
    UPDATE public.works SET ai_eval_status = 'pending' WHERE id = v_work;
  ELSE
    -- A anterior pode ser de antes da v32 (só o critério misto `fantasy_nobility`): Fantasia e
    -- Nobreza voltam a ser a cópia dele, como eram antes da desfeita (o seed da 197).
    INSERT INTO public.category_scores (work_id, criterion_slug, score, source, ai_evaluation_id)
    SELECT v_work, s.slug, fn.score, 'legacy_split_copy', NULL
      FROM (VALUES ('fantasy'), ('nobility')) AS s(slug)
      JOIN public.category_scores fn ON fn.work_id = v_work AND fn.criterion_slug = 'fantasy_nobility'
     WHERE NOT EXISTS (SELECT 1 FROM public.category_scores x
                        WHERE x.work_id = v_work AND x.criterion_slug = s.slug)
    ON CONFLICT (work_id, criterion_slug) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('work_id', v_work, 'restored_evaluation_id', v_prev, 'removed', v_removed);
END $$;

COMMENT ON FUNCTION public.undo_ai_evaluation(uuid, uuid, text, numeric) IS
  'Desfaz a avaliação em vigor: status undone, volta às notas da anterior (adult_content calculado pelo app), tira as que só ela deu. Sem anterior, a obra volta a pending sem notas da IA. Correção e nota manual ficam.';

REVOKE ALL ON FUNCTION public.apply_ai_evaluation(uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.undo_ai_evaluation(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_ai_evaluation(uuid, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.undo_ai_evaluation(uuid, uuid, text, numeric) TO service_role;

-- ── 6. Passivo: as avaliações que esperavam revisão entram ──────────────────────────────────
CREATE TEMP TABLE passivo_231 ON COMMIT DROP AS
SELECT w.id AS work_id,
       (SELECT ae.id FROM public.ai_evaluations ae
         WHERE ae.work_id = w.id AND ae.status = 'completed'
         ORDER BY ae.created_at DESC, ae.id DESC LIMIT 1) AS eval_id
  FROM public.works w
 WHERE w.ai_eval_status = 'review_pending';

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM passivo_231 LOOP
    IF r.eval_id IS NOT NULL THEN
      PERFORM public.apply_ai_evaluation(r.eval_id);
      -- As notas mudaram: o Veredito calculado sobre as antigas fica desatualizado (o que o app
      -- faz com markWorkAlignmentStale).
      UPDATE public.calculated_scores SET alignment_stale = true
       WHERE work_id = r.work_id AND alignment_score IS NOT NULL;
      UPDATE public.user_calculated_scores SET alignment_stale = true
       WHERE work_id = r.work_id AND alignment_score IS NOT NULL;
    ELSE
      UPDATE public.works SET ai_eval_status = 'pending' WHERE id = r.work_id;
    END IF;
  END LOOP;
END $$;

-- As notas do passivo mudaram: o recálculo fica pendente (mesma RPC do markRecalcPending).
SELECT public.touch_recalc_pending();

-- ── 7. Conferência ──────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  esperando int;
  nao_aplicada int;
BEGIN
  SELECT count(*) INTO esperando FROM public.works WHERE ai_eval_status = 'review_pending';
  -- Em cada obra do passivo, todo critério que a avaliação deu (e que não é manual nem corrigido)
  -- ficou com a nota dela.
  SELECT count(*) INTO nao_aplicada
    FROM passivo_231 p
    JOIN public.ai_evaluation_scores es ON es.ai_evaluation_id = p.eval_id AND es.suggested_score IS NOT NULL
    LEFT JOIN public.category_scores cs ON cs.work_id = p.work_id AND cs.criterion_slug = es.criterion_slug
   WHERE (cs.work_id IS NULL OR cs.source NOT IN ('manual', 'curator_corrected'))
     AND (cs.ai_evaluation_id IS DISTINCT FROM p.eval_id
          OR cs.score IS DISTINCT FROM es.suggested_score
          OR cs.source IS DISTINCT FROM 'ai_accepted');
  IF esperando > 0 OR nao_aplicada > 0 THEN
    RAISE EXCEPTION 'migration 231: % obra(s) ainda em review_pending, % nota(s) do passivo não aplicada(s)',
      esperando, nao_aplicada;
  END IF;
END $$;
