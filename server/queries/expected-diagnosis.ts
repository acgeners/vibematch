import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadStructuralFacts } from "@/server/editions/structural-inference-sync"
import {
  describeExpectedDiagnosis,
  diagnoseExpected,
  hasBlockedTarget,
  needsStructuralFacts,
} from "@/lib/calculations/expected-diagnosis"
import type { EditionMark, ExpectedDiagnosisInput, ExpectedDiagnosisView } from "@/lib/calculations/expected-diagnosis"
import type { MixedEdition } from "@/lib/editions/mixed-edition"
import type { StructuralFacts } from "@/lib/editions/structural-inference"

/**
 * O painel "o que impede a Nota Prevista" da página da obra — SÓ para a curadoria (quem chama gateia
 * por `ensureAdmin`). A régua é pura (`lib/calculations/expected-diagnosis.ts`); aqui só se lê o que
 * ela precisa além do que a página já carregou.
 *
 * Custo: zero consulta quando a obra tem nota (o caso de ~98% do catálogo). Só quando uma versão de
 * obra mixed para no Conteúdo Adulto é que se leem os fatos da política (`loadStructuralFacts`, os
 * mesmos do recálculo) e quem marcou "não avaliado".
 *
 * ⚠️ A leitura extra FALHA BAIXO, de propósito: o diagnóstico é auxiliar, e derrubar a página da obra
 * por ele seria pior. Mas a falha não vira silêncio plausível — a versão mostra "Não consegui conferir
 * o preenchimento automático" (`structuralFacts: null`).
 */
export async function getExpectedDiagnosisView(
  workId: string,
  input: Omit<ExpectedDiagnosisInput, "structuralFacts" | "editionMarks">,
): Promise<ExpectedDiagnosisView | null> {
  const base = diagnoseExpected(input)
  if (!hasBlockedTarget(base)) return null
  if (!input.isMixed || !needsStructuralFacts(base)) return describeExpectedDiagnosis(base)

  const sb = createAdminClient()
  let structuralFacts: StructuralFacts | null = null
  let editionMarks: Partial<Record<MixedEdition, EditionMark>> | undefined
  try {
    const [facts, marks] = await Promise.all([loadStructuralFacts(sb, { workIds: [workId] }), loadEditionMarks(sb, workId)])
    structuralFacts = facts[0]?.facts ?? null
    editionMarks = marks
  } catch (err) {
    console.error(`[expected-diagnosis] leitura da obra ${workId} falhou:`, err instanceof Error ? err.message : err)
  }
  return describeExpectedDiagnosis(diagnoseExpected({ ...input, structuralFacts, editionMarks }))
}

/** Quem marcou cada versão e quando (fora do select compartilhado, que não traz `decided_by`). */
async function loadEditionMarks(
  sb: ReturnType<typeof createAdminClient>,
  workId: string,
): Promise<Partial<Record<MixedEdition, EditionMark>>> {
  const { data, error } = await sb
    .from("work_edition_scores")
    .select("edition, decided_by, updated_at")
    .eq("work_id", workId)
    .eq("criterion_slug", "adult_content")
  if (error) throw new Error(`work_edition_scores (marcas): ${error.message}`)
  const out: Partial<Record<MixedEdition, EditionMark>> = {}
  for (const r of (data ?? []) as Array<{ edition: MixedEdition; decided_by: string | null; updated_at: string | null }>)
    out[r.edition] = { decidedBy: r.decided_by, updatedAt: r.updated_at }
  return out
}
