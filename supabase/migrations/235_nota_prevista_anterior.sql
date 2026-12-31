-- ============================================================
-- 235 — A Nota Prevista ANTERIOR à troca para os níveis, congelada (temporária)
--
-- Decisão da curadora (31/12/2026): no Ranking, a obra que ainda não tem a avaliação nova dos atributos
-- volta para a lista ordenada com a Nota Prevista que tinha antes da troca — a do modelo antigo (as notas
-- da v32), marcada como anterior. É o número pelo qual ela escolhe o que avaliar primeiro.
--
-- A tabela é uma FOTO: carregada uma vez do backup completo de 31/12/2026 00:41 UTC (o último calculado
-- pelo modelo antigo) por `scripts/carregar-prevista-anterior.ts`. Nada a recalcula; o app só a lê para
-- obra SEM avaliação em níveis. Quando todas estiverem avaliadas, a tabela sai (migration própria).
--
-- Uma linha por (pessoa, obra): a do dono veio de `calculated_scores`, as das demais contas de
-- `user_calculated_scores`. `expected_by_edition` + `scoring_contract` permitem escolher a previsão da
-- edição de contexto nas obras mixed, pela mesma régua das colunas vivas (`predictionForEdition`).
--
-- Leitura pelo servidor (service role, com `user_id` explícito). A política abaixo só deixa a sessão ver
-- as próprias linhas; ninguém grava por sessão.
-- ============================================================

begin;

create table if not exists public.pre_levels_expected (
  user_id uuid not null,
  work_id uuid not null references public.works(id) on delete cascade,
  expected_score numeric not null,
  expected_edition text,
  expected_by_edition jsonb,
  scoring_contract text,
  captured_at timestamptz not null,
  primary key (user_id, work_id)
);

comment on table public.pre_levels_expected is
  'Nota Prevista anterior à troca para os níveis (foto do backup de 31/12/2026). Temporária: o Ranking a usa só em obra sem avaliação em níveis.';

alter table public.pre_levels_expected enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='pre_levels_expected' and policyname='ple_own_select') then
    create policy ple_own_select on public.pre_levels_expected
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
end $$;

commit;
