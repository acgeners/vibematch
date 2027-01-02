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
 * Catálogo e Favoritos (decisão da curadora, 01/01/2027): as linhas da tabela vêm de `getWorksByIds`, e a
 * Nota Prevista ANTERIOR vem da entry do `getRanking` — o MESMO número que ordenou a lista. Grava-o em
 * `expected_pre_levels` só nas obras que a regra acima marcou; as demais ficam como estão.
 */
export function withPreLevelsExpected<W extends { id: string }>(
  works: W[],
  entries: ReadonlyArray<{ workId: string; expectedScore: number | null; expectedPreLevels: boolean }>,
): Array<W & { expected_pre_levels?: number | null }> {
  const pre = new Map<string, number>()
  for (const e of entries) if (e.expectedPreLevels && e.expectedScore != null) pre.set(e.workId, e.expectedScore)
  if (pre.size === 0) return works
  return works.map((w) => (pre.has(w.id) ? { ...w, expected_pre_levels: pre.get(w.id)! } : w))
}

/**
 * O número da coluna N. Prevista na tabela do Catálogo e dos Favoritos (célula, cards, celular e heatmap).
 * Com `expected_pre_levels` preenchido é a ANTERIOR, marcada — a regra de cima já garantiu que a obra não
 * tem avaliação em níveis nem Prevista viva. Sem ele, a Prevista viva (ou nada).
 */
export function displayedExpected(work: {
  calculated_scores?: { expected_score?: number | null } | null
  expected_pre_levels?: number | null
}): { score: number | null; preLevels: boolean } {
  if (work.expected_pre_levels != null) return { score: work.expected_pre_levels, preLevels: true }
  const live = work.calculated_scores?.expected_score
  return { score: live == null ? null : Number(live), preLevels: false }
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
