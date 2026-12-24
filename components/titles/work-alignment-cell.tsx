"use client"

import { AlignmentScoreCell } from "@/components/ranking/ranking-cells"
import type { CalculatedScore } from "@/types/domain"

type AlignmentFields = Pick<CalculatedScore, "alignment_score" | "alignment_justification" | "alignment_payload" | "alignment_stale">

/**
 * O Veredito IA de UMA obra nas tabelas de obras (`/catalog`, `/favorites`, mapa de calor) — dono da
 * leitura da linha de notas para a pílula.
 *
 * 🔴 Existe porque as duas tabelas montavam a pílula à mão e esqueciam o `alignment_stale`: no
 * `/favorites` uma obra com o Veredito desatualizado (marcado no banco e acusado na página da obra)
 * aparecia como em dia — sem esmaecer e sem o ⟳ —, enquanto a coluna Prioridade da MESMA tabela já
 * dava meio peso a ele. Hoje a marca vem daqui, e `AlignmentScoreCell` a exige (`stale` obrigatório).
 *
 * `action` liga o "Rankear"/⟳ clicável (re-rank só desta obra): só onde há `workId` na linha e a tela
 * sabe se a conta pode pagar (`isPaid`). Sem ela, o ⟳ fica como indicador estático.
 */
export function WorkAlignmentScoreCell({
  work,
  action,
}: {
  work: { id: string; calculated_scores: Partial<AlignmentFields> | null }
  action?: { isPaid: boolean }
}) {
  const cs = work.calculated_scores
  return (
    <AlignmentScoreCell
      score={cs?.alignment_score ?? null}
      justification={cs?.alignment_justification ?? null}
      payload={cs?.alignment_payload ?? null}
      stale={Boolean(cs?.alignment_stale)}
      workId={action ? work.id : undefined}
      isPaid={action?.isPaid ?? false}
    />
  )
}
