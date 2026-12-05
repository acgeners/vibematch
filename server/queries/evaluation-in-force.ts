import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { DEFAULT_LOW_CONFIDENCE_THRESHOLD, evaluationSignals } from "@/lib/ai-evaluation/eval-signals"
import type { EvaluationSignal } from "@/lib/ai-evaluation/eval-signals"

/**
 * A avaliação de IA EM VIGOR na obra (a concluída mais recente), a anterior, e os sinais dela.
 *
 * Serve o bloco da avaliação na página da obra: "Desfazer esta avaliação" desfaz esta e volta à
 * anterior (migration 231; sem anterior, a obra fica sem notas da IA), e os sinais dizem quando
 * vale olhar (PR 3b, `lib/ai-evaluation/eval-signals.ts`).
 */
export interface EvaluationInForce {
  evaluationId: string
  evaluatedAt: string
  previous: { evaluatedAt: string; modelName: string | null; promptVersion: string | null } | null
  signals: EvaluationSignal[]
}

export async function getEvaluationInForce(workId: string): Promise<EvaluationInForce | null> {
  const supabase = createAdminClient()
  const [evals, config] = await Promise.all([
    supabase
      .from("ai_evaluations")
      .select("id, created_at, model_name, prompt_version, confidence, useful_reviews_read")
      .eq("work_id", workId)
      .eq("status", "completed")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(2),
    supabase.from("formula_config").select("low_confidence_threshold").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
  ])
  if (evals.error) throw new Error(`Falha lendo as avaliações da obra: ${evals.error.message}`)
  if (config.error) throw new Error(`Falha lendo o limiar de confiança: ${config.error.message}`)
  const [current, previous] = evals.data ?? []
  if (!current) return null
  const num = (v: unknown) => (v == null ? null : Number(v))
  return {
    evaluationId: current.id as string,
    evaluatedAt: current.created_at as string,
    previous: previous
      ? {
          evaluatedAt: previous.created_at as string,
          modelName: (previous.model_name as string | null) ?? null,
          promptVersion: (previous.prompt_version as string | null) ?? null,
        }
      : null,
    signals: evaluationSignals({
      usefulRead: num(current.useful_reviews_read),
      previousUsefulRead: num(previous?.useful_reviews_read),
      confidence: num(current.confidence),
      lowConfidenceThreshold: Number(config.data?.low_confidence_threshold ?? DEFAULT_LOW_CONFIDENCE_THRESHOLD),
    }),
  }
}
