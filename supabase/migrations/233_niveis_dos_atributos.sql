-- 233 — Os 15 atributos em NÍVEIS (configuração B: Opus 5.5, effort medium, prompt `niveis-b1`).
--
-- O QUE FAZ (decisão da curadora, 30/12/2026, alternativa B da avaliação de transição):
--   1. Tabela `attribute_level_evaluations`: UMA linha por avaliação de níveis, com a procedência
--      inteira (configuração, hashes do sistema e da ferramenta, hash da mensagem enviada, DATA E
--      ORIGEM DA EVIDÊNCIA, data da avaliação, lote, custo) e a resposta intacta (`tool_input`).
--      `is_current` aponta a avaliação em vigor de cada obra (no máximo uma, sempre válida).
--   2. Tabela `work_attribute_levels`: os níveis interpretados de cada avaliação, um por atributo, e
--      mais um para o Conteúdo Adulto da versão normal das obras com duas versões (`edition = 'normal'`).
--   3. View `current_attribute_levels`: só os níveis da avaliação em vigor (o que o app lê).
--   4. Contrato: `canonical_contract.level_prompt_versions` (versões de prompt de níveis aceitas) e o
--      contrato de cálculo novo `n15-niveis-b1-v1` ao lado do atual (janela deploy × recálculo).
--   5. Regra 18+ da versão única (`troca/REGRA-CONTEUDO-ADULTO.md`, 27/12/2026): coluna
--      `works.adult_by_level` (o nível de Conteúdo Adulto é explícito) somada ao `is_adult` gerado.
--      O nível nunca libera nada sozinho: só SOMA ao que já esconde; `adult_override` continua vencendo.
--
-- O QUE NÃO FAZ, de propósito:
--   · não toca `category_scores`, `ai_evaluations` nem `work_edition_scores` (as notas da v32 ficam
--     guardadas, sem uso no cálculo, para voltar atrás);
--   · não preenche nível nenhum: obra sem avaliação válida fica SEM linha (= "avaliação pendente");
--   · não liga `enforce`.
--
-- REVERTER: `scripts/rollback/233_rollback.sql`.

begin;

-- ── 1. avaliações ──────────────────────────────────────────────────────────────────────────────
create table if not exists public.attribute_level_evaluations (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.works(id) on delete cascade,
  status text not null check (status in ('valid', 'invalid')),
  -- `valida` | `valida_convencao_arte` | `invalida` (as mesmas palavras do executor dos testes)
  situation text not null check (situation in ('valida', 'valida_convencao_arte', 'invalida')),
  is_current boolean not null default false,
  config_id text not null,
  prompt_version text not null,
  model text not null,
  effort text not null,
  system_sha256 text not null,
  tool_sha256 text not null,
  message_sha256 text,
  evidence_sha256 text,
  cover_sha256 text,
  -- a ENTRADA tinha o bloco "VERSÕES DESTA OBRA" (obra com duas versões no momento da avaliação)
  two_versions boolean not null,
  -- quando a evidência foi tirada (não quando a avaliação rodou): é a régua do "reviews novas desde a avaliação"
  evidence_as_of timestamptz not null,
  evidence_source text not null,
  -- marca de revisão da evidência (ex.: 'pode_estar_comprometida', 'conteudo_adulto_sem_classificacao')
  evidence_flags text[] not null default '{}',
  evaluated_at timestamptz not null,
  -- de onde veio `evaluated_at`: o lote concluído ou, sem esse registro, o envio do lote
  evaluated_at_source text not null check (evaluated_at_source in ('lote_concluido', 'lote_enviado', 'chamada')),
  origin_run text not null,
  batch_id text,
  custom_id text,
  problems jsonb not null default '[]'::jsonb,
  summary text,
  tool_input jsonb,
  cost_usd numeric(10, 4),
  imported_at timestamptz not null default now(),
  import_manifest_sha256 text,
  constraint attribute_level_evaluations_corrente_valida check (not is_current or status = 'valid'),
  constraint attribute_level_evaluations_valida_tem_resposta check (status <> 'valid' or tool_input is not null)
);

create unique index if not exists attribute_level_evaluations_uma_corrente
  on public.attribute_level_evaluations (work_id) where is_current;
create unique index if not exists attribute_level_evaluations_lote_pedido
  on public.attribute_level_evaluations (origin_run, custom_id) where custom_id is not null;
create index if not exists attribute_level_evaluations_work on public.attribute_level_evaluations (work_id);

comment on table public.attribute_level_evaluations is
  'Avaliações dos 15 atributos em níveis (mig 233). Uma por pedido; is_current = a que vale para a obra. Sem linha corrente = avaliação pendente (nunca preenchida com a v32).';
comment on column public.attribute_level_evaluations.evidence_as_of is
  'Quando a evidência (reviews, sinopses, tags) foi tirada. Reviews gravadas depois desta data não foram lidas pela avaliação.';

-- ── 2. níveis ──────────────────────────────────────────────────────────────────────────────────
create table if not exists public.work_attribute_levels (
  evaluation_id uuid not null references public.attribute_level_evaluations(id) on delete cascade,
  work_id uuid not null references public.works(id) on delete cascade,
  attribute text not null,
  edition text not null default 'obra' check (edition in ('obra', 'normal')),
  level text not null,
  -- posição do nível na tabela da ferramenta (0 = o primeiro); nas categorias, só a ordem do enum
  level_index smallint not null check (level_index >= 0),
  ordered boolean not null,
  low_confidence boolean not null,
  justification text not null,
  origin text not null check (origin in ('ia', 'listas', 'ia_sem_lista')),
  ai_level text not null,
  extras jsonb not null default '{}'::jsonb,
  primary key (evaluation_id, attribute, edition),
  constraint work_attribute_levels_normal_so_adulto check (edition = 'obra' or attribute = 'conteudo_adulto')
);
create index if not exists work_attribute_levels_work on public.work_attribute_levels (work_id, attribute);

comment on table public.work_attribute_levels is
  'Níveis interpretados de cada avaliação (mig 233). Em obra com duas versões, conteudo_adulto/obra = versão adulta e conteudo_adulto/normal = versão normal.';

create or replace view public.current_attribute_levels as
  select l.work_id, l.attribute, l.edition, l.level, l.level_index, l.ordered, l.low_confidence,
         l.justification, l.origin, l.ai_level, l.extras, l.evaluation_id
    from public.work_attribute_levels l
    join public.attribute_level_evaluations e on e.id = l.evaluation_id
   where e.is_current;

-- A view não pode virar porta para o anônimo: o dono dela (postgres) ignora o RLS das tabelas de baixo, e o Supabase dá
-- a `anon`/`authenticated` todos os privilégios em objeto novo do `public`. Mesma régua de `latest_ai_evaluation_per_work`
-- (088: security_invoker) e de `works_owner` (152: revoke): roda com os privilégios de quem consulta, e a API pública
-- não a recebe. O app lê pela service role, que não é afetada.
alter view public.current_attribute_levels set (security_invoker = on);
revoke all on public.current_attribute_levels from anon, authenticated;

alter table public.attribute_level_evaluations enable row level security;
alter table public.work_attribute_levels enable row level security;
-- Catálogo: só a service role lê e escreve (nenhuma policy), como category_scores.

-- ── 3. contrato ────────────────────────────────────────────────────────────────────────────────
alter table public.canonical_contract
  add column if not exists level_prompt_versions text[] not null default array['niveis-b1'];

update public.canonical_contract
   set scoring_contracts = array(select distinct unnest(scoring_contracts || array['n15-niveis-b1-v1']) order by 1),
       updated_at = now()
 where id = 1
   and not ('n15-niveis-b1-v1' = any (scoring_contracts));

create or replace function public.guard_attribute_level_prompt_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
begin
  if tg_op = 'UPDATE' and new.prompt_version is not distinct from old.prompt_version then
    return new;
  end if;
  select enforce, level_prompt_versions into c from public.canonical_contract where id = 1;
  if not found or not c.enforce or new.prompt_version = any (c.level_prompt_versions) then
    return new;
  end if;
  raise exception using
    errcode = 'P0001',
    message = format('avaliação de níveis RECUSADA pelo contrato canônico: prompt_version %s não está entre as permitidas (%s).',
      new.prompt_version, array_to_string(c.level_prompt_versions, ', ')),
    hint = 'O checkout que gravou isto não roda o avaliador canônico (ver migration 233).';
end;
$$;

drop trigger if exists trg_guard_attribute_level_prompt_version on public.attribute_level_evaluations;
create trigger trg_guard_attribute_level_prompt_version
  before insert or update on public.attribute_level_evaluations
  for each row execute function public.guard_attribute_level_prompt_version();

-- ── 4. regra 18+ pelo nível ────────────────────────────────────────────────────────────────────
-- Quem grava: o app (`lib/attributes/adult-by-level.ts`), a partir da avaliação em vigor. Obra sem
-- avaliação fica `false`, e o gate dela segue exatamente o de hoje.
alter table public.works add column if not exists adult_by_level boolean not null default false;
comment on column public.works.adult_by_level is
  'Mig 233: o nível de Conteúdo Adulto da avaliação em vigor é explícito ("O ato, pouco" ou acima). Obra de uma versão: o nível da obra; obra mixed: o da versão NORMAL. Só soma ao is_adult; nunca libera.';

alter table public.works alter column is_adult set expression as (
  coalesce(adult_override,
    case edition_state
      when 'mixed' then adult_by_level
      when 'r18_only' then true
      when 'unknown' then true
      else (adult_auto or adult_by_level)
    end)
);

comment on column public.works.is_adult is
  'COALESCE(adult_override, CASE edition_state WHEN mixed THEN adult_by_level WHEN r18_only THEN true WHEN unknown THEN true ELSE adult_auto OR adult_by_level END). Governa OCULTAR conteúdo 18+. "Só 18+" é is_adult OR r19_edition. adult_override é decisão no nível da OBRA INTEIRA. Migs 204 e 233.';

-- ── 6. "+N reviews desde a avaliação" na régua dos níveis ───────────────────────────────────────
-- Irmã de `work_review_growth` (mig 220), com a MESMA régua de review útil do 💬 (`work_card_counts`): conta
-- as reviews úteis criadas DEPOIS da data da EVIDÊNCIA da avaliação em vigor (`evidence_as_of`) — não da
-- data da chamada: a avaliação leu a evidência daquele momento, e o que entrou depois é o que ela não viu.
-- ⚠️ Por isso a importação das reviews coletadas para a avaliação grava `created_at` = data da coleta:
-- com a data da importação, a própria evidência contaria como "nova".
create or replace function public.work_review_growth_levels(work_ids uuid[])
returns table (work_id uuid, evidence_as_of timestamptz, new_useful integer)
language sql
stable
as $$
  with ev as (
    select e.work_id, e.evidence_as_of as at
    from attribute_level_evaluations e
    where e.is_current and e.status = 'valid'
      and e.work_id = any (work_ids)
  ),
  r as (
    select wr.work_id, count(*) as cnt
    from work_reviews wr
    join ev on ev.work_id = wr.work_id
    where wr.text_length >= 40
      and wr.created_at > ev.at
    group by wr.work_id
  ),
  m as (
    select wm.work_id, count(*) as cnt
    from work_external_reviews_manual wm
    join ev on ev.work_id = wm.work_id
    where char_length(btrim(wm.text)) >= 40
      and wm.created_at > ev.at
    group by wm.work_id
  )
  select ev.work_id, ev.at, (coalesce(r.cnt, 0) + coalesce(m.cnt, 0))::int
  from ev
  left join r on r.work_id = ev.work_id
  left join m on m.work_id = ev.work_id
$$;
-- Só a service role (o app) chama; a API pública não a expõe como RPC (régua da 231).
revoke all on function public.work_review_growth_levels(uuid[]) from public, anon, authenticated;
grant execute on function public.work_review_growth_levels(uuid[]) to service_role;

commit;
