-- Rollback da 236: devolve work_card_counts à definição da 122 (SQL embutível, filtro `IS NULL OR = ANY`).
-- Mesmo contrato; só volta a varrer as tabelas inteiras quando recebe lista. O CREATE OR REPLACE
-- também apaga o `set plan_cache_mode` da 236.
begin;

CREATE OR REPLACE FUNCTION public.work_card_counts(work_ids uuid[] DEFAULT NULL)
RETURNS TABLE (work_id uuid, tag_count integer, review_count integer)
LANGUAGE sql
STABLE
AS $$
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
$$;

comment on function public.work_card_counts(uuid[]) is null;

notify pgrst, 'reload schema';

commit;
