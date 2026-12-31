import { isV32EvaluationBlocked } from "@/lib/attributes/v32-retired"
import { estimateStepUsd } from "@/lib/orchestration/cost"
import type { ActionName } from "@/lib/orchestration/contracts"

/**
 * Custo estimado do "Gerar tudo" — DONO ÚNICO. A confirmação da cascata
 * (`generateAllWorkData`) e o cartão do botão na página da obra mostram este número;
 * calculado em dois lugares, os dois divergiriam na primeira mudança de passo.
 */

// Passos PAGOS da cascata. Embedding é free (OpenAI ~$0). `enrich_tags` é proxy de custo
// da inferência de tags (Haiku).
const CASCADE_PAID_ACTIONS: ActionName[] = [
  "consolidate_synopsis",
  "enrich_tags",
  "generate_review_summary",
  "generate_review_digest",
  "run_ai_evaluation",
  "predict_interest_potential",
  "run_alignment",
]

export function estimateCascadeUsd(): number {
  // Modo dos níveis: o passo da v32 é pulado (`generate-all.ts`), então não entra na estimativa.
  return CASCADE_PAID_ACTIONS.filter((a) => !(a === "run_ai_evaluation" && isV32EvaluationBlocked())).reduce(
    (sum, a) => sum + estimateStepUsd(a, 1),
    0,
  )
}
