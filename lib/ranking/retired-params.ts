/**
 * Parâmetros de URL de filtros APOSENTADOS — dono único.
 *
 * `art` era o filtro da estimativa de arte das listas (`?art=forte|sem_fraca`), aposentada em
 * 06/12/2026. Nenhuma página o lê mais, mas ele sobrevive em links antigos e nos presets salvos
 * (`ranking_filter_presets` guarda a query CRUA). Sem limpar, o painel de filtros o copiava para
 * o rascunho, contava a URL como "com filtro" e o reenviava a cada "Aplicar" — um filtro que não
 * filtra nada, perpetuado por quem só mexeu em outra coisa.
 *
 * Os painéis (`RankingFilters`, `TitleFilters`) passam a URL aplicada e todo preset por aqui
 * antes de usá-los. Filtro aposentado novo entra nesta lista.
 */
export const RETIRED_FILTER_PARAMS: readonly string[] = ["art"]

/**
 * A query sem os parâmetros aposentados. Sem nenhum deles, devolve a MESMA string — reserializar
 * mudaria a codificação (`,` vira `%2C`) e o painel acusaria diferença onde não há.
 */
export function dropRetiredFilterParams(query: string): string {
  const params = new URLSearchParams(query)
  if (!RETIRED_FILTER_PARAMS.some((k) => params.has(k))) return query
  for (const k of RETIRED_FILTER_PARAMS) params.delete(k)
  return params.toString()
}
