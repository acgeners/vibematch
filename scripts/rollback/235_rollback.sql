-- Rollback da 235: remove a foto da Nota Prevista anterior. Só apague depois de o app deixar de lê-la
-- (sem a tabela, o Ranking trata como vazia: as pendentes ficam sem número e vão para o fim).
begin;
drop table if exists public.pre_levels_expected;
commit;
