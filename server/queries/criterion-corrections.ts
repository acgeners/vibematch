import "server-only"

import { createAdminClient } from "@/lib/supabase/admin"

export interface ActiveCorrection {
  score: number
  reason: string
  origin: "curadoria" | "revisao_antiga"
  createdAt: string
}

/**
 * As correções ATIVAS de uma obra, por critério (migration 230). Catálogo: service role, como
 * `category_scores`. O motivo é texto da curadoria sobre a obra e aparece para qualquer visitante,
 * no lugar da justificativa da IA.
 *
 * 🔴 Lança no erro do PostgREST: devolver vazio faria a página mostrar a nota corrigida com a
 * justificativa da IA, que argumenta por outro número.
 */
export async function getActiveCriterionCorrections(workId: string): Promise<Map<string, ActiveCorrection>> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from("criterion_corrections")
    .select("criterion_slug, score, reason, origin, created_at")
    .eq("work_id", workId)
    .is("retired_at", null)
  if (error) throw new Error(`correções da obra: ${error.message}`)
  return new Map(
    (data ?? []).map((c) => [
      c.criterion_slug as string,
      {
        score: Number(c.score),
        reason: c.reason as string,
        origin: c.origin as ActiveCorrection["origin"],
        createdAt: c.created_at as string,
      },
    ]),
  )
}
