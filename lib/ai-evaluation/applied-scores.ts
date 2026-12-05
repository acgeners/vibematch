/**
 * O que uma avaliação de IA deixou valendo em cada critério — dono da régua que a tela de resultado
 * usa (`AiEvaluationResult`).
 *
 * Desde a migration 231 a avaliação concluída entra INTEIRA (gatilho no banco), mas duas notas não
 * mudam: a corrigida pela curadoria (`curator_corrected`, migration 230) e a `manual`. A tela tem de
 * dizer isso, senão mostraria a sugestão da IA como se fosse a nota da obra.
 */
import type { ScoreSource } from "@/types/domain"

export interface AppliedScore {
  score: number
  source: ScoreSource | string
}

/** Critério → nota em `category_scores` logo depois de a avaliação entrar. */
export type AppliedScores = Record<string, AppliedScore>

export type KeptBy = "curadoria" | "manual" | null

export interface ResultRow {
  /** A nota que vale agora. `null` quando o critério não tem nota (não deveria, mas não inventa). */
  now: number | null
  /** A nota de antes da avaliação. `null` = o critério não tinha nota. */
  before: number | null
  /** A nota que a IA sugeriu nesta avaliação. */
  suggested: number | null
  /** Quem manteve a nota no lugar da sugestão. `null` = a sugestão entrou. */
  keptBy: KeptBy
  changed: boolean
}

export function describeResultRow(args: {
  suggested: number | null
  before?: number | null
  applied?: AppliedScore | null
}): ResultRow {
  const before = args.before ?? null
  const applied = args.applied ?? null
  const keptBy: KeptBy =
    applied?.source === "curator_corrected" ? "curadoria" : applied?.source === "manual" ? "manual" : null
  // Sem a leitura de volta (falhou), a sugestão é o melhor que há: é ela que o gatilho grava.
  const now = applied ? applied.score : args.suggested
  return { now, before, suggested: args.suggested, keptBy, changed: before !== now }
}
