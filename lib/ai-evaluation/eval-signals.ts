import { MIN_USEFUL_REVIEWS_FOR_EVAL } from "@/lib/ai-evaluation/eval-evidence"

/**
 * Os sinais da avaliação EM VIGOR — dono único da régua (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md,
 * PR 3b). PURO: a página da obra e a fila de `/curation/works` leem daqui.
 *
 * Desde a migration 231 a avaliação entra inteira; nada mais a segura para revisão. Estes sinais
 * dizem QUANDO vale olhar (e talvez desfazer), sem bloquear nada — a decisão da curadora foi
 * "sinal vira informação, não bloqueio".
 *
 * Medido na nuvem em 05/12/2026, sobre as 1.100 avaliações em vigor:
 *
 * | sinal | obras |
 * |---|---|
 * | leu menos de 4 reviews úteis | 105 de 1.050 com contexto gravado (10%); 24 leram nenhuma |
 * | confiança abaixo do limiar (70%, `formula_config`) | 94 (8,5%) |
 * | leu menos da metade da anterior (anterior com 8+) | 1 |
 *
 * Os três são raros, que é a régua para virar sinal (alarme que sempre toca não é lido).
 *
 * ⚠️ Confiança mede quanta evidência o modelo teve, não se a nota está certa, e não é comparável
 * entre modelos (`confidence-ruler.ts`). O limiar é o MESMO do filtro "Confiança baixa" da fila.
 */

export type EvaluationSignalKey = "few-reviews" | "low-confidence" | "fewer-than-previous"

export interface EvaluationSignal {
  key: EvaluationSignalKey
  label: string
  detail: string
}

/** Sem `formula_config.low_confidence_threshold` (linha ausente). É o padrão histórico da fila. */
export const DEFAULT_LOW_CONFIDENCE_THRESHOLD = 0.8

/** Abaixo disto a anterior já era fraca: comparar com ela não diz nada. */
export const FEWER_THAN_PREVIOUS_MIN_PREVIOUS = 8

export interface EvaluationSignalInput {
  /** Reviews úteis que a avaliação em vigor leu (`ai_evaluations.useful_reviews_read`). `null` = não sabemos. */
  usefulRead: number | null
  /** As mesmas, da avaliação concluída anterior. `null` = não há anterior, ou não sabemos. */
  previousUsefulRead: number | null
  confidence: number | null
  /** `formula_config.low_confidence_threshold`, 0–1. */
  lowConfidenceThreshold: number
}

export function hasFewReviews(usefulRead: number | null): boolean {
  return usefulRead != null && usefulRead < MIN_USEFUL_REVIEWS_FOR_EVAL
}

export function readFewerThanPrevious(usefulRead: number | null, previousUsefulRead: number | null): boolean {
  return (
    usefulRead != null &&
    previousUsefulRead != null &&
    previousUsefulRead >= FEWER_THAN_PREVIOUS_MIN_PREVIOUS &&
    usefulRead * 2 < previousUsefulRead
  )
}

export function hasLowConfidence(confidence: number | null, threshold: number): boolean {
  return confidence != null && confidence < threshold
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const reviews = (n: number) => `${n} ${n === 1 ? "review útil" : "reviews úteis"}`

export function evaluationSignals(input: EvaluationSignalInput): EvaluationSignal[] {
  const out: EvaluationSignal[] = []
  if (hasFewReviews(input.usefulRead)) {
    out.push({
      key: "few-reviews",
      label: "Leu poucas reviews",
      detail:
        `A avaliação leu ${reviews(input.usefulRead!)}. Abaixo de ${MIN_USEFUL_REVIEWS_FOR_EVAL}, ` +
        "ela muda ~2,5× mais quando a obra ganha reviews.",
    })
  }
  if (readFewerThanPrevious(input.usefulRead, input.previousUsefulRead)) {
    out.push({
      key: "fewer-than-previous",
      label: "Leu bem menos que a anterior",
      detail:
        `Leu ${reviews(input.usefulRead!)}; a avaliação anterior leu ${input.previousUsefulRead}. ` +
        "Uma fonte pode ter ficado fora do ar.",
    })
  }
  if (hasLowConfidence(input.confidence, input.lowConfidenceThreshold)) {
    out.push({
      key: "low-confidence",
      label: "Confiança baixa",
      detail:
        `A IA declarou ${pct(input.confidence!)}, abaixo de ${pct(input.lowConfidenceThreshold)}. ` +
        "Mede quanta evidência ela teve, não se a nota está certa.",
    })
  }
  return out
}
