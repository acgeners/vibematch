"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { ensureAdmin, getSessionUserId } from "@/server/queries/current-user"
import { loadAdultContentBounds } from "@/server/queries/adult-content-bounds"
import { markWorkAlignmentStale } from "@/server/queries/alignment"
import { scoreToRestore } from "@/lib/criteria/correction"
import { UNDO_REASON_MAX } from "@/lib/ai-evaluation/undo"
import { pgSafeText } from "@/lib/text/pg-safe-text"
import { markRecalcPending } from "@/server/recalc/queue"

/**
 * "Desfazer esta avaliação" (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 3).
 *
 * A avaliação de IA entra inteira (migration 231); esta é a trava contra avaliação quebrada (fonte
 * fora do ar, reviews de outra obra). Quem desfaz é o banco (`undo_ai_evaluation`): volta às notas
 * da avaliação anterior, inteiras, ou deixa a obra sem notas da IA se não houver anterior. Correção
 * da curadoria e nota manual ficam.
 *
 * O app só calcula o `adult_content` da anterior com o limite de HOJE: a sugestão gravada tem o
 * limite da época, e uma tag reclassificada depois mudaria a nota (mesma régua de `scoreToRestore`
 * da correção).
 *
 * 🔴 Endpoint HTTP público (arquivo "use server"): o gate é o de curadoria, e a avaliação pedida
 * tem de ser a que está em vigor — uma página aberta há tempo não desfaz uma avaliação mais nova.
 */

export type UndoResult = { ok: true; restored: boolean } | { ok: false; error: string }

export async function undoAiEvaluation(input: {
  workId: string
  evaluationId: string
  reason?: string | null
}): Promise<UndoResult> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }

  const reason = (input.reason ?? "").trim()
  if (reason.length > UNDO_REASON_MAX) {
    return { ok: false, error: `O motivo passou de ${UNDO_REASON_MAX} caracteres.` }
  }

  const supabase = createAdminClient()
  const { data: evals, error } = await supabase
    .from("ai_evaluations")
    .select("id, ai_evaluation_scores(criterion_slug, suggested_score)")
    .eq("work_id", input.workId)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(2)
  if (error) return { ok: false, error: `Falha lendo as avaliações: ${error.message}` }

  const [current, previous] = evals ?? []
  if (!current || current.id !== input.evaluationId) {
    return {
      ok: false,
      error: "A avaliação em vigor mudou desde que a página abriu. Recarregue antes de desfazer.",
    }
  }

  let adultContent: number | null = null
  const prevAdult = (previous?.ai_evaluation_scores ?? []).find((s) => s.criterion_slug === "adult_content")
  if (prevAdult?.suggested_score != null) {
    try {
      const bounds = await loadAdultContentBounds(supabase, input.workId)
      adultContent = scoreToRestore({
        slug: "adult_content",
        aiSuggested: Number(prevAdult.suggested_score),
        bounds,
      })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Falha lendo os limites de Conteúdo Adulto." }
    }
  }

  const userId = await getSessionUserId()
  const { error: undoError } = await supabase.rpc("undo_ai_evaluation", {
    p_eval: input.evaluationId,
    p_by: userId,
    p_reason: reason ? pgSafeText(reason) : null,
    p_adult_content: adultContent,
  })
  if (undoError) return { ok: false, error: undoError.message }

  await markWorkAlignmentStale(input.workId)
  await markRecalcPending("undoAiEvaluation", { changed: ["category_scores"] })

  revalidatePath(`/catalog/${input.workId}`)
  revalidatePath("/curation/works")
  revalidatePath("/ranking")
  revalidateTag("ai-eval-tab-counts", "max")
  return { ok: true, restored: previous != null }
}
