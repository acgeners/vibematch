import { PUBLICATION_STATUSES_BY_ID } from "@/lib/constants/criteria"
import { getPublicationStatusIdByName } from "@/lib/constants/status-lookups"
import { TERMINAL_PUBLICATION_STATUSES } from "@/lib/external/publication-status-sync"

/**
 * Quais obras o lote "Capítulos e status" (`/curation/settings?g=fontes`) percorre, escolhido por
 * status de publicação. O servidor manda TODAS as obras ativas (`listCatalogSyncTargets`) e o painel
 * recorta aqui. Contagens, "N primeiras" e última checagem saem da MESMA lista recortada que o
 * botão percorre.
 */

/** Obra sem status de publicação (`publication_status_id` nulo). */
export const NO_PUBLICATION_STATUS = "none" as const
export type CatalogSyncStatusKey = number | typeof NO_PUBLICATION_STATUS

export interface CatalogSyncTarget {
  id: string
  title: string
  /** Última checagem de capítulos (`works.chapters_checked_at`); `null` = nunca. */
  checkedAt: string | null
  /** `works.publication_status_id`; ausente ou `null` = sem status. */
  statusId?: number | null
  /** Checada há mais de N dias. Calculado no servidor: o painel não lê o relógio no render. */
  checkedLongAgo?: boolean
}

/**
 * Status marcados ao abrir o painel (mais "sem status"): os que ainda mudam. Concluídas e canceladas
 * ficam disponíveis, desmarcadas: a fonte pode ter errado, e o MangaUpdates as corrige.
 */
export const CATALOG_SYNC_DEFAULT_STATUSES = ["Ongoing", "Hiatus", "Unknown"] as const

export function defaultCatalogSyncSelection(): CatalogSyncStatusKey[] {
  const ids = CATALOG_SYNC_DEFAULT_STATUSES.map((s) => getPublicationStatusIdByName(s))
  if (ids.some((id) => id == null)) {
    // Status renomeado no banco: falhar alto em vez de abrir o painel com um padrão menor calado.
    throw new Error(`defaultCatalogSyncSelection: status sem id (${CATALOG_SYNC_DEFAULT_STATUSES.join(", ")})`)
  }
  return [...(ids as number[]), NO_PUBLICATION_STATUS]
}

export function statusKeyOf(target: Pick<CatalogSyncTarget, "statusId">): CatalogSyncStatusKey {
  return target.statusId ?? NO_PUBLICATION_STATUS
}

export interface CatalogSyncStatusOption {
  key: CatalogSyncStatusKey
  label: string
  symbol: string
  count: number
  /** Só o MangaUpdates tira uma obra deste status (`decidePublicationStatus`). */
  terminal: boolean
}

/**
 * Uma opção por status da tabela `publication_status` (status novo entra sozinho) + "Sem status".
 * Os terminais vão por último. Um id que a tabela gerada ainda não conhece vira opção própria:
 * sem isso as obras dele ficariam fora de toda seleção, caladas.
 */
export function catalogSyncStatusOptions(targets: readonly CatalogSyncTarget[]): CatalogSyncStatusOption[] {
  const counts = new Map<CatalogSyncStatusKey, number>()
  for (const t of targets) {
    const key = statusKeyOf(t)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const known = Object.values(PUBLICATION_STATUSES_BY_ID)
    .sort((a, b) => a.id - b.id)
    .map((info) => ({
      key: info.id as CatalogSyncStatusKey,
      label: info.status,
      symbol: info.symbol,
      count: counts.get(info.id) ?? 0,
      terminal: TERMINAL_PUBLICATION_STATUSES.has(info.status),
    }))
  const unknownIds = [...counts.keys()].filter(
    (k): k is number => typeof k === "number" && PUBLICATION_STATUSES_BY_ID[k] == null,
  )
  const extra = unknownIds.sort((a, b) => a - b).map((id) => ({
    key: id as CatalogSyncStatusKey,
    label: `Status ${id}`,
    symbol: "",
    count: counts.get(id) ?? 0,
    terminal: false,
  }))
  const none: CatalogSyncStatusOption = {
    key: NO_PUBLICATION_STATUS,
    label: "Sem status",
    symbol: "",
    count: counts.get(NO_PUBLICATION_STATUS) ?? 0,
    terminal: false,
  }
  return [
    ...known.filter((o) => !o.terminal),
    ...extra,
    none,
    ...known.filter((o) => o.terminal),
  ]
}

export interface CatalogSyncScope {
  /** As obras dos status escolhidos, na ordem do servidor (checadas há mais tempo primeiro). */
  targets: CatalogSyncTarget[]
  neverChecked: number
  checkedLongAgo: number
}

export function scopeCatalogSync(
  targets: readonly CatalogSyncTarget[],
  selected: ReadonlySet<CatalogSyncStatusKey>,
): CatalogSyncScope {
  const scoped = targets.filter((t) => selected.has(statusKeyOf(t)))
  return {
    targets: scoped,
    neverChecked: scoped.filter((t) => t.checkedAt == null).length,
    checkedLongAgo: scoped.filter((t) => t.checkedAt != null && t.checkedLongAgo === true).length,
  }
}
