-- ============================================================
-- 229 - work_cover_archive: quem arquivou a capa
--
-- A verificação semanal de capas (scripts/capas-semanal.ts) passa a arquivar sozinha a capa cujo
-- link morreu (404/410 em duas rodadas). Ela precisa separar o que ARQUIVOU do que a curadoria
-- arquivou, por dois motivos:
--
--   1. a capa arquivada automaticamente VOLTA sozinha se o link voltar a carregar; a arquivada pela
--      curadoria nunca volta sem a curadoria (foi uma escolha, não um link quebrado);
--   2. a tela "Arquivadas" do formulário da obra diz qual das duas é qual.
--
-- `default 'curadoria'`: toda linha que já existe foi arquivada à mão (até aqui não havia outro
-- caminho), e o formulário continua gravando sem informar a coluna.
--
-- Idempotente (IF NOT EXISTS + DO block): reaplicar não falha. Tabela pequena; o lock do ALTER é
-- instantâneo.
--
-- Rollback: scripts/rollback/229_rollback.sql (perde só a marca; as linhas ficam como curadoria).
-- ============================================================

ALTER TABLE work_cover_archive
  ADD COLUMN IF NOT EXISTS archived_by TEXT NOT NULL DEFAULT 'curadoria',
  ADD COLUMN IF NOT EXISTS reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'work_cover_archive_archived_by_valido'
  ) THEN
    ALTER TABLE work_cover_archive
      ADD CONSTRAINT work_cover_archive_archived_by_valido
      CHECK (archived_by IN ('curadoria', 'automatico'));
  END IF;
END $$;

COMMENT ON COLUMN work_cover_archive.archived_by IS
  'Quem arquivou: curadoria (formulário da obra) ou automatico (verificação semanal: 404/410 em duas rodadas). Só automatico volta sozinha quando o link volta a carregar.';
COMMENT ON COLUMN work_cover_archive.reason IS
  'Motivo do arquivamento automático (texto livre, para a tela e o relatório). Nulo nas da curadoria.';
