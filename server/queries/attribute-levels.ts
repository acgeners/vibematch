import "server-only"

import { cache } from "react"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"
import { groupWorkLevels } from "@/lib/attributes/levels"
import type { LevelEvaluationRow, LevelRow, WorkLevels } from "@/lib/attributes/levels"

type Admin = ReturnType<typeof createAdminClient>

/**
 * Os níveis da avaliação EM VIGOR de cada obra (migration 233) — dono único da leitura.
 *
 * Obra sem linha aqui é PENDENTE: o app mostra o aviso discreto e não calcula Nota Prevista nem Chance
 * para ela. Nunca preencha com a v32 (`category_scores`) nem com nível inventado.
 *
 * `withText` traz as justificativas (só a ficha precisa delas): nas listas, os ~5 mil níveis sem texto
 * cabem em poucas centenas de KB; com o texto, passam de 3 MB.
 */
const EVAL_SELECT = "id, work_id, evaluated_at, evidence_as_of, evidence_source, evidence_flags, prompt_version, config_id, two_versions, summary"
const LEVEL_SELECT_LITE = "work_id, attribute, edition, level, level_index, ordered, low_confidence, origin"
const LEVEL_SELECT_TEXT = `${LEVEL_SELECT_LITE}, justification`
const CHUNK = 100

export async function loadCurrentLevels(
  supabase: Admin,
  opts: { workIds?: readonly string[]; withText?: boolean } = {},
): Promise<Map<string, WorkLevels>> {
  const select = opts.withText ? LEVEL_SELECT_TEXT : LEVEL_SELECT_LITE
  if (opts.workIds && opts.workIds.length === 0) return new Map()
  if (!opts.workIds) {
    const [evals, rows] = await Promise.all([
      fetchAllRows<LevelEvaluationRow>(() => supabase.from("attribute_level_evaluations").select(EVAL_SELECT).eq("is_current", true), {
        orderBy: ["id"],
        label: "attribute_level_evaluations",
      }),
      fetchAllRows<LevelRow>(() => supabase.from("current_attribute_levels").select(select), {
        orderBy: ["work_id", "attribute", "edition"],
        label: "current_attribute_levels",
      }),
    ])
    return groupWorkLevels(evals, rows)
  }
  const ids = [...new Set(opts.workIds)]
  const evals: LevelEvaluationRow[] = []
  const rows: LevelRow[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    const [e, r] = await Promise.all([
      fetchAllRows<LevelEvaluationRow>(
        () => supabase.from("attribute_level_evaluations").select(EVAL_SELECT).eq("is_current", true).in("work_id", chunk),
        { orderBy: ["id"], label: "attribute_level_evaluations" },
      ),
      fetchAllRows<LevelRow>(() => supabase.from("current_attribute_levels").select(select).in("work_id", chunk), {
        orderBy: ["work_id", "attribute", "edition"],
        label: "current_attribute_levels",
      }),
    ])
    evals.push(...e)
    rows.push(...r)
  }
  return groupWorkLevels(evals, rows)
}

/** As listas (ranking, catálogo, favoritos) leem os níveis SEM texto, uma vez por requisição. */
export const getCurrentLevelsLite = cache(async (): Promise<Map<string, WorkLevels>> => {
  return loadCurrentLevels(createAdminClient())
})

/** A ficha de UMA obra, com as justificativas. `null` = avaliação pendente. */
export async function getWorkLevels(workId: string): Promise<WorkLevels | null> {
  const m = await loadCurrentLevels(createAdminClient(), { workIds: [workId], withText: true })
  return m.get(workId) ?? null
}

/**
 * "+N reviews úteis desde a evidência" da avaliação em vigor (`work_review_growth_levels`, mig 233) — a
 * mesma régua de review útil do 💬. `null` = a obra não tem avaliação em níveis em vigor.
 */
export async function getLevelsReviewGrowth(workId: string): Promise<{ evidenceAsOf: string; newUseful: number } | null> {
  const { data, error } = await createAdminClient().rpc("work_review_growth_levels", { work_ids: [workId] })
  if (error) throw new Error(`work_review_growth_levels: ${error.message}`)
  const row = (data ?? [])[0] as { evidence_as_of: string; new_useful: number } | undefined
  return row ? { evidenceAsOf: row.evidence_as_of, newUseful: Number(row.new_useful) } : null
}
