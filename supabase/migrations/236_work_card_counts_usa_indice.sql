-- ============================================================
-- 236 — work_card_counts deixa de varrer as tabelas inteiras quando recebe uma lista de obras
--
-- A 122 é SQL e filtra com `work_ids IS NULL OR work_id = ANY (work_ids)`. Função SQL é embutida na
-- consulta do PostgREST, onde `work_ids` chega de um JSON: o planejador não sabe se ele é nulo, não
-- usa o índice por obra e lê `work_reviews` (70 mil linhas) e `work_tags` (53 mil) inteiras, até para
-- UMA obra. Com lista grande fica pior: cada linha lida é comparada com cada id, um por um.
--
-- A consulta abaixo é a da 122, sem mudar uma palavra. Muda só quem a planeja: em plpgsql com
-- `force_custom_plan`, cada chamada é planejada com `work_ids` já conhecido, e o planejador descarta
-- o `IS NULL OR` e usa o índice. Sem o `force_custom_plan`, o plano genérico em cache volta a ter o
-- valor desconhecido, que é exatamente a varredura completa de hoje.
--
-- Medido na nuvem em 01/01/2027, na forma em que o PostgREST chama, com o banco calmo (~9 ms de rede
-- incluídos; mediana de 3): 1 obra ~36 → ~12 ms · 500 obras ~290 → ~34 ms · 1.100 obras ~440 → ~58 ms
-- · catálogo inteiro (NULL) ~44 → ~44 ms. Resultado idêntico ao da 122 nos quatro casos (EXCEPT nos
-- dois sentidos = 0 linhas). A página de toda obra chama com 1 id; as filas de /curation/works e
-- /my-ai-scores, com centenas.
--
-- Contrato inalterado: mesmos argumentos, mesmas colunas, STABLE, mesma régua de review útil
-- (= MIN_USEFUL_REVIEW_LENGTH, lib/reviews/useful-review.ts). Rollback: scripts/rollback/236_rollback.sql.
-- ============================================================

begin;

create or replace function public.work_card_counts(work_ids uuid[] default null)
returns table (work_id uuid, tag_count integer, review_count integer)
language plpgsql
stable
set plan_cache_mode = force_custom_plan
as $$
begin
  return query
  WITH base AS (
    SELECT id FROM works
    WHERE (work_ids IS NULL OR id = ANY (work_ids))
  ),
  t AS (
    SELECT wt.work_id, count(*) AS cnt
    FROM work_tags wt
    WHERE (work_ids IS NULL OR wt.work_id = ANY (work_ids))
    GROUP BY wt.work_id
  ),
  r AS (
    SELECT wr.work_id, count(*) AS cnt
    FROM work_reviews wr
    WHERE wr.text_length >= 40
      AND (work_ids IS NULL OR wr.work_id = ANY (work_ids))
    GROUP BY wr.work_id
  ),
  m AS (
    SELECT wm.work_id, count(*) AS cnt
    FROM work_external_reviews_manual wm
    WHERE char_length(btrim(wm.text)) >= 40
      AND (work_ids IS NULL OR wm.work_id = ANY (work_ids))
    GROUP BY wm.work_id
  )
  SELECT
    b.id AS work_id,
    COALESCE(t.cnt, 0)::int AS tag_count,
    (COALESCE(r.cnt, 0) + COALESCE(m.cnt, 0))::int AS review_count
  FROM base b
  LEFT JOIN t ON t.work_id = b.id
  LEFT JOIN r ON r.work_id = b.id
  LEFT JOIN m ON m.work_id = b.id;
end;
$$;

comment on function public.work_card_counts(uuid[]) is
  'Tags e reviews úteis (>= 40 caracteres) por obra. NULL = todas. plpgsql + force_custom_plan para a lista usar o índice por obra (migration 236).';

notify pgrst, 'reload schema';

commit;
