"use server"

import { revalidatePath } from "next/cache"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/admin"
import { ensureAdmin, getSessionUserId } from "@/server/queries/current-user"
import { loadAdultContentBounds } from "@/server/queries/adult-content-bounds"
import { CORRECTION_REASON_MAX, correctionError, scoreToRestore } from "@/lib/criteria/correction"
import { isMixedEditionState } from "@/lib/editions/mixed-edition"
import { pgSafeText } from "@/lib/text/pg-safe-text"
import { markRecalcPending } from "@/server/recalc/queue"

/**
 * Correção de nota da IA pela curadoria (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 2).
 *
 * As duas actions só escrevem em `criterion_corrections`. Quem leva o valor até a nota é o banco
 * (migration 230): criar grava a nota; retirar devolve `retired_to_score`. Nunca escrevem
 * `category_scores` direto — o gatilho recusaria `curator_corrected` sem correção ativa.
 *
 * 🔴 São endpoints HTTP públicos (arquivo "use server"): a régua de `correctionError` roda de novo
 * aqui, e o gate é o de curadoria, mesmo que a tela só mostre o botão para quem o tem.
 */

export type CorrectionResult = { ok: true } | { ok: false; error: string }

interface Contexto {
  existe: boolean
  isMixedWork: boolean
  avaliacaoId: string | null
  aiSuggested: number | null
  ativaId: string | null
}

/**
 * A avaliação de referência é a MESMA da página da obra (`latestAiEval`): a concluída mais recente
 * (a desfeita, migration 231, não conta). É dela que sai o "a IA sugeria X" da tela; usar outra faria a correção registrar uma
 * sugestão diferente da que a curadora viu ao corrigir.
 */
async function lerContexto(supabase: SupabaseClient, workId: string, slug: string): Promise<Contexto> {
  const [obra, avaliacao, ativa] = await Promise.all([
    supabase.from("works").select("id, edition_state").eq("id", workId).maybeSingle(),
    supabase
      .from("ai_evaluations")
      .select("id, ai_evaluation_scores(criterion_slug, suggested_score)")
      .eq("work_id", workId)
      // A avaliação em vigor: a desfeita (231) e a em andamento não têm a nota que a obra exibe.
      .eq("status", "completed")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("criterion_corrections")
      .select("id")
      .eq("work_id", workId)
      .eq("criterion_slug", slug)
      .is("retired_at", null)
      .maybeSingle(),
  ])
  if (obra.error) throw new Error(`falha ao ler a obra: ${obra.error.message}`)
  if (avaliacao.error) throw new Error(`falha ao ler a avaliação: ${avaliacao.error.message}`)
  if (ativa.error) throw new Error(`falha ao ler a correção: ${ativa.error.message}`)

  const notas = (avaliacao.data?.ai_evaluation_scores ?? []) as Array<{
    criterion_slug: string
    suggested_score: number | string | null
  }>
  const sugerida = notas.find((n) => n.criterion_slug === slug)?.suggested_score
  return {
    existe: obra.data != null,
    isMixedWork: isMixedEditionState(obra.data?.edition_state),
    avaliacaoId: (avaliacao.data?.id as string | undefined) ?? null,
    aiSuggested: sugerida == null ? null : Number(sugerida),
    ativaId: (ativa.data?.id as string | undefined) ?? null,
  }
}

function falha(error: unknown): CorrectionResult {
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

export async function correctCriterionScore(input: {
  workId: string
  slug: string
  score: number
  reason: string
}): Promise<CorrectionResult> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  const userId = await getSessionUserId()
  const supabase = createAdminClient()

  try {
    const ctx = await lerContexto(supabase, input.workId, input.slug)
    if (!ctx.existe) return { ok: false, error: "Obra não encontrada." }
    if (ctx.ativaId) {
      return { ok: false, error: "Este critério já tem correção. Retire-a antes de corrigir de novo." }
    }
    const bounds = input.slug === "adult_content" ? await loadAdultContentBounds(supabase, input.workId) : null
    const erro = correctionError({
      slug: input.slug,
      score: input.score,
      reason: input.reason,
      aiSuggested: ctx.aiSuggested,
      isMixedWork: ctx.isMixedWork,
      bounds,
    })
    if (erro) return { ok: false, error: erro }

    const { error } = await supabase.from("criterion_corrections").insert({
      work_id: input.workId,
      criterion_slug: input.slug,
      score: input.score,
      reason: pgSafeText(input.reason.trim()),
      origin: "curadoria",
      ai_evaluation_id: ctx.avaliacaoId,
      ai_suggested_score: ctx.aiSuggested,
      created_by: userId,
    })
    if (error) return { ok: false, error: `Não consegui gravar a correção: ${error.message}` }
  } catch (e) {
    return falha(e)
  }

  await markRecalcPending("correctCriterionScore", { changed: ["category_scores"] })
  revalidatePath(`/catalog/${input.workId}`)
  return { ok: true }
}

export async function retireCriterionCorrection(input: {
  workId: string
  slug: string
  reason?: string
}): Promise<CorrectionResult> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  const userId = await getSessionUserId()
  const supabase = createAdminClient()

  const motivo = input.reason?.trim() ? pgSafeText(input.reason.trim()) : null
  if (motivo && motivo.length > CORRECTION_REASON_MAX) {
    return { ok: false, error: `O motivo passa de ${CORRECTION_REASON_MAX} caracteres.` }
  }

  try {
    const ctx = await lerContexto(supabase, input.workId, input.slug)
    if (!ctx.ativaId) return { ok: false, error: "Não há correção ativa neste critério." }
    if (ctx.aiSuggested == null) {
      return { ok: false, error: "Não há nota da IA para voltar. Reavalie a obra antes de retirar a correção." }
    }
    const bounds = input.slug === "adult_content" ? await loadAdultContentBounds(supabase, input.workId) : null
    const volta = scoreToRestore({ slug: input.slug, aiSuggested: ctx.aiSuggested, bounds })

    const { data, error } = await supabase
      .from("criterion_corrections")
      .update({
        retired_at: new Date().toISOString(),
        retired_by: userId,
        retired_reason: motivo,
        retired_to_score: volta,
      })
      .eq("id", ctx.ativaId)
      .is("retired_at", null)
      .select("id")
    if (error) return { ok: false, error: `Não consegui retirar a correção: ${error.message}` }
    if ((data ?? []).length !== 1) return { ok: false, error: "A correção já tinha sido retirada." }
  } catch (e) {
    return falha(e)
  }

  await markRecalcPending("retireCriterionCorrection", { changed: ["category_scores"] })
  revalidatePath(`/catalog/${input.workId}`)
  return { ok: true }
}
