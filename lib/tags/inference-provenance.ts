/**
 * O que o selo da inferência de tags imprime (rodapé do card de Tags, página da obra).
 *
 * A data do selo vem de `works.tags_inferred_at` e o modelo vem do log (`ai_api_calls`), então
 * são duas fontes para a mesma inferência. O modelo só é mostrado quando a chamada registrada
 * é a que gravou aquela data: o log é escrito ao fim da chamada e a data logo depois (medido
 * na nuvem: de 0,1 s a 1,7 s). Chamada de outra execução, por exemplo uma que falhou depois,
 * vira "sem registro" em vez de pôr o modelo dela ao lado da data de outra.
 */

/** Quanto a chamada pode vir ANTES da data gravada. */
const CALL_BEFORE_STAMP_MS = 2 * 60_000
/** Folga para relógio: a data é gravada depois da chamada, nunca bem antes. */
const CALL_AFTER_STAMP_MS = 60_000

export function tagInferenceModel(
  call: { model: string | null; at: string } | undefined,
  inferredAt: string | null,
): string | null {
  if (!call?.model || !inferredAt) return null
  const callMs = Date.parse(call.at)
  const stampMs = Date.parse(inferredAt)
  if (!Number.isFinite(callMs) || !Number.isFinite(stampMs)) return null
  const delta = stampMs - callMs
  return delta <= CALL_BEFORE_STAMP_MS && delta >= -CALL_AFTER_STAMP_MS ? call.model : null
}

/**
 * Quantas tags da obra vieram da inferência. Zero é um fato ("nenhuma"), não falta de
 * registro: impresso como "sem registro", parecia que a informação tinha se perdido.
 */
export function inferredTagsLabel(count: number): string {
  if (count <= 0) return "nenhuma"
  return count === 1 ? "1 tag" : `${count} tags`
}
