-- Rollback da 233: tira os níveis dos atributos do banco e devolve o `is_adult` à expressão da 204.
--
-- 🔴 QUANDO RODAR: DEPOIS de voltar o APP para o código anterior (o que grava `s9-fantasy-b-edicao-v2`).
-- O código dos níveis lê `current_attribute_levels` e grava `adult_by_level`; com o rollback aplicado
-- primeiro, ele falha alto (relação inexistente) — o que é preferível a gravar meio a meio.
--
-- ⚠️ DESTRUTIVO para as avaliações de níveis importadas (a resposta inteira fica em `tool_input`).
-- Exporte antes: `copy (select * from attribute_level_evaluations) to …` e o mesmo para
-- `work_attribute_levels`. As notas da v32 (`category_scores`) nunca foram tocadas pela 233.

set lock_timeout = '5s';

begin;

alter table public.works alter column is_adult set expression as (
  coalesce(adult_override,
    case edition_state
      when 'mixed' then false
      when 'r18_only' then true
      when 'unknown' then true
      else adult_auto
    end)
);
comment on column public.works.is_adult is
  'COALESCE(adult_override, CASE edition_state WHEN mixed THEN false WHEN r18_only THEN true WHEN unknown THEN true ELSE adult_auto END). Governa OCULTAR conteúdo 18+. "Só 18+" é is_adult OR r19_edition (mixed aparece nos dois). adult_override é decisão no nível da OBRA INTEIRA: true esconde inclusive a versão normal de uma mixed. Mig 204.';
alter table public.works drop column if exists adult_by_level;

drop trigger if exists trg_guard_attribute_level_prompt_version on public.attribute_level_evaluations;
drop function if exists public.guard_attribute_level_prompt_version();
drop function if exists public.work_review_growth_levels(uuid[]);
drop view if exists public.current_attribute_levels;
drop table if exists public.work_attribute_levels;
drop table if exists public.attribute_level_evaluations;

update public.canonical_contract
   set scoring_contracts = array_remove(scoring_contracts, 'n15-niveis-b1-v1'), updated_at = now()
 where id = 1;
alter table public.canonical_contract drop column if exists level_prompt_versions;

commit;
