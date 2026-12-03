-- Rollback da migration 229 (work_cover_archive.archived_by / reason).
-- Perde só a marca de quem arquivou: as linhas ficam, e passam a valer como arquivadas pela
-- curadoria (nenhuma volta sozinha). Antes de rodar, pare o agente semanal de capas
-- (launchctl bootout gui/$UID/com.geners.animedb-capas), senão ele morre na checagem da coluna.
BEGIN;
ALTER TABLE work_cover_archive DROP CONSTRAINT IF EXISTS work_cover_archive_archived_by_valido;
ALTER TABLE work_cover_archive DROP COLUMN IF EXISTS reason;
ALTER TABLE work_cover_archive DROP COLUMN IF EXISTS archived_by;
COMMIT;
