import { predictionForEdition } from "@/lib/editions/mixed-edition"
import type { MixedEdition } from "@/lib/editions/mixed-edition"

/**
 * A Nota Prevista ANTERIOR no /ranking (decisão da curadora, 31/12/2026) — dono único da regra.
 *
 * A obra só usa a foto de 31/12 (`pre_levels_expected`) quando AS DUAS coisas valem: ela não tem avaliação
 * em níveis usável, e a linha viva não tem Nota Prevista. Obra avaliada nunca mostra a foto, nem se a
 * linha viva estiver vazia por falta de recálculo — aí o certo é "aguarda recálculo", não a nota velha.
 * Em obra mixed, a previsão da EDIÇÃO de contexto, pela mesma régua das colunas vivas.
 */
export interface PreLevelsPhoto {
  expected_score: number
  expected_edition?: string | null
  expected_by_edition?: unknown
  scoring_contract?: string | null
}

export function resolvePreLevelsExpected(input: {
  hasLevels: boolean
  ownExpected: number | null
  photo: PreLevelsPhoto | undefined
  isMixed: boolean
  edition: MixedEdition | null
}): { expected: number | null; preLevels: boolean } {
  const { hasLevels, ownExpected, photo, isMixed, edition } = input
  if (hasLevels || ownExpected != null || !photo) return { expected: ownExpected, preLevels: false }
  const fromPhoto = predictionForEdition(photo, isMixed, edition).row?.expected_score ?? null
  const value = fromPhoto == null ? null : Number(fromPhoto)
  return value == null || Number.isNaN(value) ? { expected: null, preLevels: false } : { expected: value, preLevels: true }
}

/**
 * Ordenação pela coluna "Atrib.": as avaliadas pela data da avaliação; as pendentes como a menor de
 * todas (no fim em "desc", no começo em "asc"). Devolve o comparador já na direção pedida.
 */
export function compareLevelsStatus(
  a: { levelsEvaluatedAt: string | null },
  b: { levelsEvaluatedAt: string | null },
  dir: "asc" | "desc",
): number {
  const t = (e: { levelsEvaluatedAt: string | null }) => (e.levelsEvaluatedAt ? Date.parse(e.levelsEvaluatedAt) : -Infinity)
  const ta = t(a)
  const tb = t(b)
  if (ta === tb) return 0
  return (dir === "asc" ? 1 : -1) * (ta < tb ? -1 : 1)
}
