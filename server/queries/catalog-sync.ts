import "server-only"

import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"
import type { CatalogSyncTarget } from "@/lib/catalog/catalog-sync-scope"

/** A partir de quantos dias uma checagem conta como antiga no painel. */
export const CATALOG_SYNC_STALE_DAYS = 7

export interface CatalogSyncOverview {
  /**
   * TODAS as obras ativas, com o status de publicação de cada uma. Quem escolhe quais entram no
   * lote é o painel (`scopeCatalogSync`, padrão `CATALOG_SYNC_DEFAULT_STATUSES`).
   */
  targets: CatalogSyncTarget[]
}

export async function getCatalogSyncOverview(): Promise<CatalogSyncOverview> {
  return { targets: await listCatalogSyncTargets() }
}

/**
 * As obras ativas, das checadas há mais tempo para as mais recentes (as nunca checadas primeiro).
 * Assim um lote interrompido recomeça de onde parou na próxima vez, em qualquer recorte de status.
 */
export async function listCatalogSyncTargets(): Promise<CatalogSyncTarget[]> {
  const supabase = createAdminClient()
  const rows = await fetchAllRows<{
    id: string
    title: string
    chapters_checked_at: string | null
    publication_status_id: number | null
  }>(
    () =>
      supabase
        .from("works")
        .select("id, title, chapters_checked_at, publication_status_id")
        .eq("is_archived", false),
    { orderBy: ["id"], label: "listCatalogSyncTargets" },
  )
  const cutoff = Date.now() - CATALOG_SYNC_STALE_DAYS * 86_400_000
  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      checkedAt: r.chapters_checked_at,
      statusId: r.publication_status_id,
      checkedLongAgo: r.chapters_checked_at != null && new Date(r.chapters_checked_at).getTime() < cutoff,
    }))
    .sort((a, b) => {
      if (a.checkedAt === b.checkedAt) return a.title.localeCompare(b.title)
      if (a.checkedAt == null) return -1
      if (b.checkedAt == null) return 1
      return a.checkedAt < b.checkedAt ? -1 : 1
    })
}
