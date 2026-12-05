import { clampAdultContentScore } from "@/lib/ai-evaluation/adult-content-rules"
import type { AdultContentBounds } from "@/lib/ai-evaluation/adult-content-rules"
import { VISIBLE_CRITERION_SLUGS } from "@/lib/criteria/visible"

/**
 * Regras da correção de nota pela curadoria (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 2).
 *
 * Puras, para a TELA e a ACTION decidirem pela mesma régua: o formulário avisa antes de enviar,
 * a action recusa de novo (é endpoint público) e o banco é a última barreira (migration 230).
 */

/** O mínimo do motivo. É o CHECK `criterion_corrections_motivo_e_frase` da migration 230. */
export const CORRECTION_REASON_MIN = 10
/** Teto do motivo. Passar dele é recusado, nunca cortado (cortar parte emoji ao meio). */
export const CORRECTION_REASON_MAX = 1000

/** As notas da escala, de meio em meio ponto: é a grade das notas da IA e do CHECK do banco. */
export const CORRECTION_SCORES: readonly number[] = Array.from({ length: 21 }, (_, i) => i / 2)

/** Por que esta nota não pode ser corrigida pela tela, ou null quando pode. */
export function correctionBlockedReason(args: {
  slug: string
  isMixedWork: boolean
  aiSuggested: number | null
}): string | null {
  if (!(VISIBLE_CRITERION_SLUGS as readonly string[]).includes(args.slug)) {
    return "Este critério não aparece na ficha e não se corrige por aqui."
  }
  if (args.isMixedWork && args.slug === "adult_content") {
    return "Nesta obra há duas versões, e a nota de Conteúdo Adulto é de cada versão: corrija pela curadoria de versões."
  }
  if (args.aiSuggested == null) {
    return "A IA não deu nota a este critério nesta obra; não há o que corrigir."
  }
  return null
}

/**
 * O que está errado no pedido de correção, ou null quando ele pode ser gravado.
 *
 * ⚠️ Conteúdo Adulto passa pelos MESMOS limites da avaliação: se uma tag obriga piso ou teto, a
 * correção não fura. O conserto, nesse caso, é na origem do limite (a tag), e a mensagem diz qual.
 */
export function correctionError(args: {
  slug: string
  score: number
  reason: string
  aiSuggested: number | null
  isMixedWork: boolean
  bounds: AdultContentBounds | null
}): string | null {
  const blocked = correctionBlockedReason(args)
  if (blocked) return blocked

  if (!Number.isFinite(args.score) || args.score < 0 || args.score > 10 || args.score * 2 !== Math.round(args.score * 2)) {
    return "A nota vai de 0 a 10, de meio em meio ponto."
  }
  if (args.score === args.aiSuggested) {
    return "A nota é igual à da IA: não há o que corrigir."
  }

  const reason = args.reason.trim()
  if (reason.length < CORRECTION_REASON_MIN) {
    return "Escreva o motivo: o que a IA leu errado na obra."
  }
  if (reason.length > CORRECTION_REASON_MAX) {
    return `O motivo passa de ${CORRECTION_REASON_MAX} caracteres.`
  }

  if (args.slug === "adult_content" && args.bounds) {
    const limitada = clampAdultContentScore(args.score, args.bounds)
    if (limitada !== args.score) {
      const faixa = `${(args.bounds.floor ?? 0).toFixed(1)} a ${(args.bounds.ceiling ?? 10).toFixed(1)}`
      const porque = args.bounds.reasons.length > 0 ? ` (${args.bounds.reasons.join("; ")})` : ""
      return `O limite obrigatório de Conteúdo Adulto nesta obra vai de ${faixa}${porque}. Para outra nota, corrija a origem do limite.`
    }
  }
  return null
}

/**
 * A nota que volta a valer quando a correção é retirada: a sugestão da IA, com o limite de
 * Conteúdo Adulto de HOJE (as tags podem ter mudado desde a avaliação).
 */
export function scoreToRestore(args: {
  slug: string
  aiSuggested: number
  bounds: AdultContentBounds | null
}): number {
  if (args.slug === "adult_content" && args.bounds) return clampAdultContentScore(args.aiSuggested, args.bounds)
  return args.aiSuggested
}
