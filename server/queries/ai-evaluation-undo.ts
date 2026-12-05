import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"

/**
 * O que "Desfazer esta avaliação" desfaz e para onde volta (migration 231).
 *
 * Só a avaliação EM VIGOR (a concluída mais recente) se desfaz — a mesma que a página mostra. A
 * anterior é a concluída logo antes dela; sem anterior, a obra fica sem notas da IA.
 */
export interface UndoTarget {
  evaluationId: string
  evaluatedAt: string
  previous: { evaluatedAt: string; modelName: string | null; promptVersion: string | null } | null
}

export async function getUndoTarget(workId: string): Promise<UndoTarget | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from("ai_evaluations")
    .select("id, created_at, model_name, prompt_version")
    .eq("work_id", workId)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(2)
  if (error) throw new Error(`Falha lendo as avaliações da obra: ${error.message}`)
  const [current, previous] = data ?? []
  if (!current) return null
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
  }
}
