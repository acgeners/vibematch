"use client"

import { ScoreBadge } from "@/components/ui/score-badge"
import type { ScoreColorThresholds } from "@/components/ui/score-badge"
import { PreLevelsExpectedFrame } from "@/components/ranking/levels-status-cell"
import { displayedExpected } from "@/lib/ranking/pre-levels-expected"
import type { WorkWithRelations } from "@/types/domain"

/**
 * A Nota Prevista de uma obra na tabela do Catálogo e dos Favoritos (célula da Lista, cards e celular).
 *
 * Obra PENDENTE (sem a avaliação em níveis) mostra a Prevista ANTERIOR, na mesma moldura tracejada do
 * Ranking (decisão da curadora, 01/01/2027). Quem escolhe o número é `displayedExpected`; aqui só se desenha.
 */
export function WorkExpectedBadge({
  work,
  thresholds,
}: {
  work: Pick<WorkWithRelations, "calculated_scores" | "expected_pre_levels">
  thresholds: ScoreColorThresholds | null | undefined
}) {
  const { score, preLevels } = displayedExpected(work)
  const badge = (
    <ScoreBadge
      score={score}
      size="sm"
      // A nota anterior não é o "stub" do modelo de hoje: é uma nota de verdade, só antiga.
      showStub={preLevels ? false : (work.calculated_scores?.expected_is_stub ?? false)}
      thresholds={thresholds}
    />
  )
  return preLevels ? <PreLevelsExpectedFrame>{badge}</PreLevelsExpectedFrame> : badge
}
