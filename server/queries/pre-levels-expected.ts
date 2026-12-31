import "server-only"

import { cache } from "react"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"

/**
 * A Nota Prevista ANTERIOR à troca para os níveis (migration 235), de UMA pessoa — dono único da leitura.
 *
 * É uma foto do backup de 31/12/2026 (o último cálculo do modelo antigo). O Ranking a usa só para obra
 * SEM avaliação em níveis, e marca o número como anterior (`expectedPreLevels`). Nunca a use para obra
 * avaliada, nem para treinar ou recalcular nada: ela não acompanha notas dadas depois da foto.
 *
 * Sem sessão não há linha (a Prevista é pessoal) — quem chama passa `null` e recebe o mapa vazio.
 */
export interface PreLevelsExpectedRow {
  work_id: string
  expected_score: number
  expected_edition: string | null
  expected_by_edition: unknown
  scoring_contract: string | null
  captured_at: string
}

const SELECT = "work_id, expected_score, expected_edition, expected_by_edition, scoring_contract, captured_at"

/**
 * Tabela ainda não criada (o código chegou antes da migration): o Ranking segue sem a nota anterior, em
 * vez de quebrar. Qualquer OUTRO erro lança — engolir faria as pendentes sumirem do topo sem explicação.
 */
export function isMissingPreLevelsTable(message: string): boolean {
  return /pre_levels_expected/.test(message) && /(schema cache|does not exist|42P01|PGRST205)/i.test(message)
}

export const getPreLevelsExpected = cache(async (userId: string | null): Promise<Map<string, PreLevelsExpectedRow>> => {
  if (!userId) return new Map()
  const supabase = createAdminClient()
  try {
    const rows = await fetchAllRows<PreLevelsExpectedRow>(
      () => supabase.from("pre_levels_expected").select(SELECT).eq("user_id", userId),
      { orderBy: ["user_id", "work_id"], label: "pre_levels_expected" },
    )
    return new Map(rows.map((r) => [r.work_id, { ...r, expected_score: Number(r.expected_score) }]))
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (isMissingPreLevelsTable(message)) {
      console.warn("[pre-levels-expected] tabela ausente (migration 235 não aplicada): Ranking sem a Nota Prevista anterior")
      return new Map()
    }
    throw e
  }
})
