import type { RankingMeta } from "@/server/queries/ranking"

/**
 * O que a lista precisa dizer sobre as obras com avaliação PENDENTE (alternativa B, 30/12/2026):
 *   · filtro por nível ativo ⇒ quantas pendentes ficaram de fora (elas não têm nível para comparar);
 *   · na lista ⇒ quantas estão sem Nota Prevista e sem Chance (e por isso vão para o fim de quem ordena por elas);
 *     com a Nota Prevista ANTERIOR (Ranking, Catálogo e Favoritos), quantas aparecem com ela, marcada na célula.
 * Discreto: uma linha de texto, sem cor de estado. Some quando não há o que dizer.
 */
export function PendingLevelsNote({ meta, ordersByPrediction }: { meta: RankingMeta; ordersByPrediction: boolean }) {
  const fora = meta.pendingExcludedByLevel ?? 0
  const naLista = meta.pendingInList ?? 0
  const comAnterior = meta.pendingWithPreLevels ?? 0
  if (!fora && !naLista) return null
  const partes: string[] = []
  if (fora) partes.push(`${fora} ${fora === 1 ? "obra com avaliação pendente ficou" : "obras com avaliação pendente ficaram"} de fora do filtro por atributo (ainda não têm os níveis).`)
  if (naLista && comAnterior)
    // Com a Prevista ANTERIOR (Ranking, Catálogo, Favoritos): a das pendentes é a foto de 31/12, marcada na célula.
    partes.push(
      `${naLista} ${naLista === 1 ? "obra da lista está" : "obras da lista estão"} com a avaliação dos atributos pendente: ${
        comAnterior === naLista ? "a N. Prevista delas" : `em ${comAnterior}, a N. Prevista`
      } é a anterior (de 31/12, com borda tracejada), e a Chance fica vazia.`,
    )
  else if (naLista)
    partes.push(
      `${naLista} ${naLista === 1 ? "obra da lista está" : "obras da lista estão"} com a avaliação dos atributos pendente: sem Nota Prevista e sem Chance${ordersByPrediction ? ", por isso aparecem no fim" : ""}.`,
    )
  return <p className="text-xs text-muted-foreground">{partes.join(" ")}</p>
}
